
-- Drop the broken source-docs policies (they referenced classrooms.name as a path)
drop policy if exists src_docs_faculty_select on storage.objects;
drop policy if exists src_docs_faculty_insert on storage.objects;
drop policy if exists src_docs_faculty_delete on storage.objects;

-- New policies: paths are `<faculty user id>/<classroom id>/<file>`
create policy src_docs_faculty_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'source-docs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy src_docs_faculty_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'source-docs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy src_docs_faculty_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'source-docs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Fix viva-snapshots faculty read (was joining on c.name, totally wrong)
drop policy if exists snapshots_faculty_read on storage.objects;
create policy snapshots_faculty_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'viva-snapshots'
    and exists (
      select 1
      from public.attempt_snapshots s
      join public.attempts a on a.id = s.attempt_id
      join public.tests t on t.id = a.test_id
      join public.classrooms c on c.id = t.classroom_id
      where s.storage_path = storage.objects.name
        and c.faculty_id = auth.uid()
    )
  );

-- ============================================================
-- Per-question marks weighting (Stage 2)
-- ============================================================
alter table public.questions
  add column if not exists max_marks numeric not null default 10;

alter table public.tests
  add column if not exists total_marks numeric;

-- ============================================================
-- Proctoring violation counters on attempts (Stage 3)
-- ============================================================
alter table public.attempts
  add column if not exists phone_strikes integer not null default 0,
  add column if not exists multi_person_strikes integer not null default 0,
  add column if not exists auto_submitted boolean not null default false,
  add column if not exists auto_submit_reason text;

-- ============================================================
-- Force-zero auto-submit RPC (called when proctor thresholds breached)
-- ============================================================
create or replace function public.force_zero_attempt(_attempt_id uuid, _reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_attempt record;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  if v_attempt.status = 'submitted' then return; end if;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        score_pct = 0,
        correct_count = 0,
        auto_submitted = true,
        auto_submit_reason = _reason
    where id = _attempt_id;

  -- zero every answer slot
  update public.attempt_questions
    set ai_score = 0, faculty_score = 0
    where attempt_id = _attempt_id;

  -- release queue slot
  update public.test_queue set status = 'done'
    where test_id = v_attempt.test_id and student_id = v_student;
end; $$;

-- ============================================================
-- Atomic strike increment (avoids race conditions)
-- ============================================================
create or replace function public.bump_proctor_strike(_attempt_id uuid, _kind text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_count integer;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  if _kind = 'phone' then
    update public.attempts
      set phone_strikes = phone_strikes + 1
      where id = _attempt_id
      returning phone_strikes into v_count;
  elsif _kind = 'multi_person' then
    update public.attempts
      set multi_person_strikes = multi_person_strikes + 1
      where id = _attempt_id
      returning multi_person_strikes into v_count;
  else
    raise exception 'Invalid kind';
  end if;
  return v_count;
end; $$;

-- ============================================================
-- 7-day retention: cleanup source documents (Stage 2)
-- ============================================================
create or replace function public.cleanup_old_source_documents()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  with deleted as (
    delete from public.source_documents
    where created_at < now() - interval '7 days'
    returning storage_path
  )
  select count(*) into v_count from deleted;
  return v_count;
end; $$;

-- Note: storage objects under source-docs older than 7 days should be
-- cleaned via a scheduled Cloud function or manual sweep.
