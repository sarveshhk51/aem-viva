-- =====================================================================
-- VIVA PIVOT MIGRATION
-- Replaces MCQ flow with descriptive voice-based viva.
-- =====================================================================

-- 1) Force all questions to descriptive going forward.
--    We keep existing MCQ rows intact (no destructive deletes) but new
--    AI generation will only produce descriptive questions.

-- 2) Extend attempt_questions to store the student's spoken answer
--    (transcript) and the AI evaluation score / feedback.
alter table public.attempt_questions
  add column if not exists transcript text,
  add column if not exists ai_score numeric,                 -- 0-100
  add column if not exists ai_feedback text,
  add column if not exists faculty_score numeric,            -- override (0-100)
  add column if not exists faculty_remark text,
  add column if not exists answered_at timestamptz;

-- 3) Snapshot table for webcam frames captured during an attempt.
create table if not exists public.attempt_snapshots (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  storage_path text not null,
  ai_verdict text,           -- "ok" | "no_face" | "multiple_faces" | "looking_away" | "other"
  ai_notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_snapshots_attempt on public.attempt_snapshots(attempt_id, created_at desc);

alter table public.attempt_snapshots enable row level security;

create policy "snap_student_insert"
  on public.attempt_snapshots for insert to authenticated
  with check (exists (
    select 1 from public.attempts a
    where a.id = attempt_id and a.student_id = auth.uid()
  ));

create policy "snap_student_select"
  on public.attempt_snapshots for select to authenticated
  using (exists (
    select 1 from public.attempts a
    where a.id = attempt_id and a.student_id = auth.uid()
  ));

create policy "snap_faculty_select"
  on public.attempt_snapshots for select to authenticated
  using (exists (
    select 1 from public.attempts a
    join public.tests t on t.id = a.test_id
    join public.classrooms c on c.id = t.classroom_id
    where a.id = attempt_id and c.faculty_id = auth.uid()
  ));

-- 4) Storage bucket for webcam snapshots (private).
insert into storage.buckets (id, name, public)
values ('viva-snapshots', 'viva-snapshots', false)
on conflict (id) do nothing;

create policy "snapshots_student_write"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'viva-snapshots'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "snapshots_student_read_own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'viva-snapshots'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "snapshots_faculty_read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'viva-snapshots'
    and exists (
      select 1 from public.attempt_snapshots s
      join public.attempts a on a.id = s.attempt_id
      join public.tests t on t.id = a.test_id
      join public.classrooms c on c.id = t.classroom_id
      where s.storage_path = name and c.faculty_id = auth.uid()
    )
  );

-- 5) Queue table: strict 1-at-a-time per test.
create table if not exists public.test_queue (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.tests(id) on delete cascade,
  student_id uuid not null,
  position int not null,
  status text not null default 'waiting',   -- waiting | active | done
  joined_at timestamptz not null default now(),
  unique (test_id, student_id)
);
create index if not exists idx_queue_test_pos on public.test_queue(test_id, position);

alter table public.test_queue enable row level security;

create policy "queue_student_self"
  on public.test_queue for select to authenticated
  using (
    student_id = auth.uid()
    or exists (
      select 1 from public.tests t
      join public.classrooms c on c.id = t.classroom_id
      where t.id = test_id and c.faculty_id = auth.uid()
    )
  );

-- 6) RPC: enqueue student into the test (idempotent).
create or replace function public.join_test_queue(_test_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_test record;
  v_pos int;
  v_existing record;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_test from public.tests where id = _test_id;
  if v_test is null then raise exception 'Test not found'; end if;
  if v_test.status <> 'published' then raise exception 'Test not published'; end if;
  if not exists (
    select 1 from public.enrollments
    where classroom_id = v_test.classroom_id and student_id = v_student
  ) then raise exception 'Not enrolled'; end if;

  select * into v_existing from public.test_queue
    where test_id = _test_id and student_id = v_student;
  if v_existing.id is not null then return v_existing.position; end if;

  select coalesce(max(position), 0) + 1 into v_pos from public.test_queue where test_id = _test_id;
  insert into public.test_queue (test_id, student_id, position, status)
    values (_test_id, v_student, v_pos, 'waiting');
  return v_pos;
end; $$;

-- 7) RPC: try to claim the active slot (only the front of the queue can).
create or replace function public.claim_active_slot(_test_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_front record;
  v_active record;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;

  -- if there's already an active student that is NOT me, refuse
  select * into v_active from public.test_queue
    where test_id = _test_id and status = 'active' limit 1;
  if v_active.id is not null and v_active.student_id <> v_student then
    return false;
  end if;

  -- if I'm already active, allow
  if v_active.id is not null and v_active.student_id = v_student then
    return true;
  end if;

  -- otherwise check I'm at the front (lowest waiting position)
  select * into v_front from public.test_queue
    where test_id = _test_id and status = 'waiting'
    order by position asc limit 1;
  if v_front.id is null or v_front.student_id <> v_student then
    return false;
  end if;

  update public.test_queue set status = 'active'
    where id = v_front.id;
  return true;
end; $$;

-- 8) Mark queue entry done when an attempt is submitted (called by submit fn).
create or replace function public.release_active_slot(_test_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_student uuid := auth.uid();
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  update public.test_queue set status = 'done'
    where test_id = _test_id and student_id = v_student;
end; $$;

-- 9) Replace start_attempt: descriptive only, no MCQ shuffling needed.
create or replace function public.start_attempt(_test_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_test record;
  v_attempt_id uuid;
  v_existing record;
  v_pool uuid[];
  v_picked uuid[];
  v_qid uuid;
  v_idx int := 0;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_test from public.tests where id = _test_id;
  if v_test is null then raise exception 'Test not found'; end if;
  if v_test.status <> 'published' then raise exception 'Test is not published yet'; end if;
  if not exists (
    select 1 from public.enrollments
    where classroom_id = v_test.classroom_id and student_id = v_student
  ) then raise exception 'You are not enrolled in this classroom'; end if;

  select * into v_existing from public.attempts
    where test_id = _test_id and student_id = v_student limit 1;
  if v_existing.id is not null then return v_existing.id; end if;

  v_pool := v_test.pool_question_ids;
  if v_pool is null or array_length(v_pool, 1) is null then
    raise exception 'No questions in this test pool';
  end if;
  v_picked := public._pick_random_ids(v_pool, v_test.questions_per_student);

  insert into public.attempts (test_id, student_id, ends_at, total_questions, status)
  values (
    _test_id, v_student,
    now() + make_interval(mins => v_test.duration_minutes),
    coalesce(array_length(v_picked, 1), 0),
    'in_progress'
  )
  returning id into v_attempt_id;

  foreach v_qid in array v_picked loop
    insert into public.attempt_questions (attempt_id, question_id, order_index)
    values (v_attempt_id, v_qid, v_idx);
    v_idx := v_idx + 1;
  end loop;

  return v_attempt_id;
end; $$;

-- 10) Submit attempt: average of (faculty_score if set else ai_score).
create or replace function public.submit_attempt(_attempt_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_total int;
  v_avg numeric;
  v_correct_like int;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  if v_attempt.status = 'submitted' then return v_attempt.score_pct; end if;

  select count(*),
         coalesce(round(avg(coalesce(faculty_score, ai_score, 0))::numeric, 2), 0),
         count(*) filter (where coalesce(faculty_score, ai_score, 0) >= 60)
  into v_total, v_avg, v_correct_like
  from public.attempt_questions where attempt_id = _attempt_id;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        correct_count = v_correct_like,
        score_pct = v_avg
    where id = _attempt_id;

  -- release queue slot for the next student
  update public.test_queue set status = 'done'
    where test_id = v_attempt.test_id and student_id = v_student;

  return v_avg;
end; $$;

-- 11) Allow students to update their own answer transcripts during the attempt.
drop policy if exists "aq_student_update" on public.attempt_questions;
create policy "aq_student_update"
  on public.attempt_questions for update to authenticated
  using (exists (
    select 1 from public.attempts a
    where a.id = attempt_questions.attempt_id
      and a.student_id = auth.uid()
      and a.status in ('in_progress','paused')
  ))
  with check (exists (
    select 1 from public.attempts a
    where a.id = attempt_questions.attempt_id
      and a.student_id = auth.uid()
  ));

-- 12) Faculty can override scores/remarks.
create policy "aq_faculty_update"
  on public.attempt_questions for update to authenticated
  using (exists (
    select 1 from public.attempts a
    join public.tests t on t.id = a.test_id
    join public.classrooms c on c.id = t.classroom_id
    where a.id = attempt_questions.attempt_id and c.faculty_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.attempts a
    join public.tests t on t.id = a.test_id
    join public.classrooms c on c.id = t.classroom_id
    where a.id = attempt_questions.attempt_id and c.faculty_id = auth.uid()
  ));

-- 13) Realtime for queue + snapshots + answers.
alter publication supabase_realtime add table public.test_queue;
alter publication supabase_realtime add table public.attempt_snapshots;
alter publication supabase_realtime add table public.attempt_questions;