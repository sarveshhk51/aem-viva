
-- Fisher–Yates shuffle helper
create or replace function public._pick_random_ids(_pool uuid[], _n int)
returns uuid[]
language plpgsql
volatile
set search_path = public
as $$
declare
  arr uuid[] := _pool;
  n int := coalesce(array_length(arr, 1), 0);
  i int;
  j int;
  tmp uuid;
begin
  if n = 0 then return array[]::uuid[]; end if;
  i := n;
  while i > 1 loop
    j := 1 + floor(random() * i)::int;
    tmp := arr[i];
    arr[i] := arr[j];
    arr[j] := tmp;
    i := i - 1;
  end loop;
  return arr[1:least(_n, n)];
end; $$;

-- Start (or resume) an attempt for the current student.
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
  v_q record;
  v_idx int := 0;
  v_opts jsonb;
  v_correct int;
  v_indices int[];
  k int;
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
  where test_id = _test_id and student_id = v_student
  limit 1;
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
    select * into v_q from public.questions where id = v_qid;
    if v_q.id is null then continue; end if;

    v_opts := null;
    v_correct := null;

    if v_q.type = 'mcq' and jsonb_typeof(v_q.options) = 'array' then
      with idx as (
        select generate_series(0, jsonb_array_length(v_q.options) - 1) as i
      ),
      shuffled as (
        select i, row_number() over (order by random()) as rn from idx
      )
      select array_agg(i order by rn) into v_indices from shuffled;

      v_opts := (
        select jsonb_agg(v_q.options -> v_indices[gs])
        from generate_subscripts(v_indices, 1) as gs
      );

      if v_q.correct_option_index is not null then
        for k in 1..array_length(v_indices, 1) loop
          if v_indices[k] = v_q.correct_option_index then
            v_correct := k - 1;
            exit;
          end if;
        end loop;
      end if;
    end if;

    insert into public.attempt_questions
      (attempt_id, question_id, order_index, shuffled_options, shuffled_correct_index)
    values (v_attempt_id, v_q.id, v_idx, v_opts, v_correct);

    v_idx := v_idx + 1;
  end loop;

  return v_attempt_id;
end; $$;

-- Submit & auto-grade
create or replace function public.submit_attempt(_attempt_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_correct int;
  v_total int;
  v_pct numeric;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  if v_attempt.status = 'submitted' then return v_attempt.score_pct; end if;

  update public.attempt_questions
    set is_correct = (selected_index is not null
                      and shuffled_correct_index is not null
                      and selected_index = shuffled_correct_index)
    where attempt_id = _attempt_id;

  select count(*) filter (where is_correct), count(*)
    into v_correct, v_total
    from public.attempt_questions where attempt_id = _attempt_id;

  v_pct := case when v_total = 0 then 0 else round((v_correct::numeric / v_total) * 100, 2) end;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        correct_count = v_correct,
        score_pct = v_pct
    where id = _attempt_id;

  return v_pct;
end; $$;

-- Student requests resume (also pauses)
create or replace function public.request_resume(_attempt_id uuid, _reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_req_id uuid;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  update public.attempts set status = 'paused' where id = _attempt_id and status = 'in_progress';
  insert into public.resume_requests (attempt_id, reason, status)
  values (_attempt_id, _reason, 'pending')
  returning id into v_req_id;
  return v_req_id;
end; $$;

-- Faculty approves/denies a resume request
create or replace function public.review_resume(_request_id uuid, _approve boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_req record;
  v_attempt record;
  v_test record;
  v_classroom record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into v_req from public.resume_requests where id = _request_id;
  if v_req.id is null then raise exception 'Request not found'; end if;
  select * into v_attempt from public.attempts where id = v_req.attempt_id;
  select * into v_test from public.tests where id = v_attempt.test_id;
  select * into v_classroom from public.classrooms where id = v_test.classroom_id;
  if v_classroom.faculty_id <> v_user then raise exception 'Not authorized'; end if;

  update public.resume_requests
    set status = case when _approve then 'approved'::resume_status else 'denied'::resume_status end,
        reviewed_at = now(),
        reviewed_by = v_user
    where id = _request_id;

  if _approve then
    update public.attempts set status = 'in_progress'
      where id = v_req.attempt_id and status = 'paused';
  else
    update public.attempts set status = 'locked'
      where id = v_req.attempt_id and status in ('paused', 'in_progress');
  end if;
end; $$;

-- Realtime for tests table
do $$ begin
  alter publication supabase_realtime add table public.tests;
exception when duplicate_object then null; end $$;

-- Storage policies for source-docs (faculty-only, scoped by classroom_id folder)
drop policy if exists "src_docs_select_own" on storage.objects;
drop policy if exists "src_docs_upload_own_folder" on storage.objects;
drop policy if exists "src_docs_delete_own" on storage.objects;

create policy "src_docs_faculty_select"
  on storage.objects for select to authenticated
  using (bucket_id = 'source-docs' and exists (
    select 1 from public.classrooms c
    where c.id::text = (storage.foldername(name))[1] and c.faculty_id = auth.uid()
  ));

create policy "src_docs_faculty_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'source-docs' and exists (
    select 1 from public.classrooms c
    where c.id::text = (storage.foldername(name))[1] and c.faculty_id = auth.uid()
  ));

create policy "src_docs_faculty_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'source-docs' and exists (
    select 1 from public.classrooms c
    where c.id::text = (storage.foldername(name))[1] and c.faculty_id = auth.uid()
  ));
