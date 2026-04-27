-- 1) Tighten review_resume to require faculty role explicitly
CREATE OR REPLACE FUNCTION public.review_resume(_request_id uuid, _approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_req record;
  v_attempt record;
  v_test record;
  v_classroom record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if not public.has_role(v_user, 'faculty'::app_role)
     and not public.has_role(v_user, 'admin'::app_role) then
    raise exception 'Not authorized';
  end if;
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
end; $function$;

-- 2) Drop classmate-wide email exposure on profiles.
-- Replace with: faculty can read profiles of students enrolled in their classrooms;
-- classmates can still be looked up via a separate function (without email).
DROP POLICY IF EXISTS profiles_select_classmates ON public.profiles;

CREATE POLICY profiles_select_faculty_of_students
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.classrooms c
      JOIN public.enrollments e ON e.classroom_id = c.id
      WHERE c.faculty_id = auth.uid()
        AND e.student_id = profiles.id
    )
  );

-- Allow students to see their own faculty's profile (without email field)
-- via the existing self/faculty policies + a function below for peer lookups.

-- Function so students can fetch a classmate's display info without leaking email.
CREATE OR REPLACE FUNCTION public.get_classmate_basic(_user_id uuid)
RETURNS TABLE(id uuid, full_name text, avatar_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.full_name, p.avatar_url
  FROM public.profiles p
  WHERE p.id = _user_id
    AND public.users_share_classroom(auth.uid(), _user_id);
$$;

REVOKE EXECUTE ON FUNCTION public.get_classmate_basic(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_classmate_basic(uuid) TO authenticated;

-- 3) Lock down sensitive answer-key columns on attempt_questions.
-- Students must not be able to read the correct index or correctness flag from
-- the row, even via direct queries. Faculty UI does not need these columns
-- (it reads ai_score / faculty_score), so a column-level REVOKE for the
-- authenticated role is safe.
REVOKE SELECT (shuffled_correct_index, is_correct, shuffled_options)
  ON public.attempt_questions FROM authenticated;

-- Re-grant the columns students legitimately need to render and answer.
GRANT SELECT (
  id, attempt_id, question_id, order_index,
  selected_index, transcript,
  ai_score, ai_feedback, faculty_score, faculty_remark, answered_at
) ON public.attempt_questions TO authenticated;

-- Students still need to UPDATE selected_index / transcript on their own rows.
GRANT UPDATE (selected_index, transcript)
  ON public.attempt_questions TO authenticated;

-- Faculty reads happen through the existing aq_faculty_select policy and only
-- touch ai_*/faculty_* columns — the column REVOKE above does not affect them.
-- For server-side scoring (start_attempt etc.) we rely on SECURITY DEFINER
-- functions that run as the function owner, bypassing the column grants.

-- 4) bump_proctor_strike already verifies student_id = auth.uid().
-- Tighten the failure mode so silent no-ops are impossible: ensure the row
-- exists AND belongs to the caller before any update.
CREATE OR REPLACE FUNCTION public.bump_proctor_strike(_attempt_id uuid, _kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_count integer;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts
    where id = _attempt_id and student_id = v_student;
  if v_attempt.id is null then
    raise exception 'Attempt not found or not owned by caller';
  end if;
  if v_attempt.status not in ('in_progress','paused') then
    raise exception 'Attempt is not active';
  end if;
  if _kind = 'phone' then
    update public.attempts
      set phone_strikes = phone_strikes + 1
      where id = _attempt_id and student_id = v_student
      returning phone_strikes into v_count;
  elsif _kind = 'multi_person' then
    update public.attempts
      set multi_person_strikes = multi_person_strikes + 1
      where id = _attempt_id and student_id = v_student
      returning multi_person_strikes into v_count;
  else
    raise exception 'Invalid kind';
  end if;
  return v_count;
end; $function$;

-- 5) force_zero_attempt: same hardening — confirm ownership in WHERE clauses.
CREATE OR REPLACE FUNCTION public.force_zero_attempt(_attempt_id uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_student uuid := auth.uid();
  v_attempt record;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts
    where id = _attempt_id and student_id = v_student;
  if v_attempt.id is null then
    raise exception 'Attempt not found or not owned by caller';
  end if;
  if v_attempt.status = 'submitted' then return; end if;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        score_pct = 0,
        correct_count = 0,
        auto_submitted = true,
        auto_submit_reason = _reason
    where id = _attempt_id and student_id = v_student;

  update public.attempt_questions
    set ai_score = 0, faculty_score = 0
    where attempt_id = _attempt_id;

  update public.test_queue set status = 'done'
    where test_id = v_attempt.test_id and student_id = v_student;
end; $function$;
