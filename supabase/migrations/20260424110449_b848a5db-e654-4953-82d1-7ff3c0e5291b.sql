-- Fix infinite recursion between classrooms <-> enrollments RLS policies
-- by routing checks through SECURITY DEFINER functions that bypass RLS.

create or replace function public.is_classroom_faculty(_classroom_id uuid, _user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.classrooms
    where id = _classroom_id and faculty_id = _user_id
  )
$$;

create or replace function public.is_student_enrolled(_classroom_id uuid, _user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.enrollments
    where classroom_id = _classroom_id and student_id = _user_id
  )
$$;

-- Replace the recursive policies on classrooms
drop policy if exists classrooms_enrolled_select on public.classrooms;
create policy classrooms_enrolled_select on public.classrooms
  for select to authenticated
  using (public.is_student_enrolled(id, auth.uid()));

-- Replace the recursive policies on enrollments
drop policy if exists enroll_faculty_select on public.enrollments;
create policy enroll_faculty_select on public.enrollments
  for select to authenticated
  using (public.is_classroom_faculty(classroom_id, auth.uid()));

drop policy if exists enroll_faculty_delete on public.enrollments;
create policy enroll_faculty_delete on public.enrollments
  for delete to authenticated
  using (public.is_classroom_faculty(classroom_id, auth.uid()));
