
-- ============ source_documents ============
drop policy if exists src_docs_faculty_all on public.source_documents;
create policy src_docs_faculty_all on public.source_documents
  for all to authenticated
  using (public.is_classroom_faculty(classroom_id, auth.uid()))
  with check (public.is_classroom_faculty(classroom_id, auth.uid()));

-- ============ questions ============
drop policy if exists questions_faculty_all on public.questions;
create policy questions_faculty_all on public.questions
  for all to authenticated
  using (public.is_classroom_faculty(classroom_id, auth.uid()))
  with check (public.is_classroom_faculty(classroom_id, auth.uid()));

-- ============ tests ============
drop policy if exists tests_faculty_all on public.tests;
create policy tests_faculty_all on public.tests
  for all to authenticated
  using (public.is_classroom_faculty(classroom_id, auth.uid()))
  with check (public.is_classroom_faculty(classroom_id, auth.uid()));

drop policy if exists tests_student_select on public.tests;
create policy tests_student_select on public.tests
  for select to authenticated
  using (
    status = 'published'::test_status
    and public.is_student_enrolled(classroom_id, auth.uid())
  );

-- ============ helper: is attempt's classroom faculty ============
create or replace function public.is_attempt_faculty(_attempt_id uuid, _user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.attempts a
    join public.tests t on t.id = a.test_id
    join public.classrooms c on c.id = t.classroom_id
    where a.id = _attempt_id
      and c.faculty_id = _user_id
  )
$$;

create or replace function public.is_test_faculty(_test_id uuid, _user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tests t
    join public.classrooms c on c.id = t.classroom_id
    where t.id = _test_id
      and c.faculty_id = _user_id
  )
$$;

-- ============ attempts ============
drop policy if exists attempts_faculty_select on public.attempts;
create policy attempts_faculty_select on public.attempts
  for select to authenticated
  using (public.is_test_faculty(test_id, auth.uid()));

drop policy if exists attempts_faculty_update on public.attempts;
create policy attempts_faculty_update on public.attempts
  for update to authenticated
  using (public.is_test_faculty(test_id, auth.uid()));

-- ============ attempt_questions ============
drop policy if exists aq_faculty_select on public.attempt_questions;
create policy aq_faculty_select on public.attempt_questions
  for select to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()));

drop policy if exists aq_faculty_update on public.attempt_questions;
create policy aq_faculty_update on public.attempt_questions
  for update to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()))
  with check (public.is_attempt_faculty(attempt_id, auth.uid()));

-- ============ attempt_snapshots ============
drop policy if exists snap_faculty_select on public.attempt_snapshots;
create policy snap_faculty_select on public.attempt_snapshots
  for select to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()));

-- ============ resume_requests ============
drop policy if exists rr_faculty_select on public.resume_requests;
create policy rr_faculty_select on public.resume_requests
  for select to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()));

drop policy if exists rr_faculty_update on public.resume_requests;
create policy rr_faculty_update on public.resume_requests
  for update to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()));

-- ============ violations ============
drop policy if exists viol_faculty_select on public.violations;
create policy viol_faculty_select on public.violations
  for select to authenticated
  using (public.is_attempt_faculty(attempt_id, auth.uid()));
