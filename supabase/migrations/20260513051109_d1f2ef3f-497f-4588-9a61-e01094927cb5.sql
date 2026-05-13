
-- 1) Restrict student access to attempt_questions: only show full row after submission.
--    During an active attempt, students must use the safe RPC below (no answer leaks).
DROP POLICY IF EXISTS aq_student_select ON public.attempt_questions;

CREATE POLICY aq_student_select_submitted ON public.attempt_questions
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = attempt_questions.attempt_id
      AND a.student_id = auth.uid()
      AND a.status = 'submitted'::attempt_status
  )
);

CREATE OR REPLACE FUNCTION public.get_active_attempt_questions(_attempt_id uuid)
RETURNS TABLE(
  id uuid,
  order_index integer,
  question_id uuid,
  prompt_snapshot text,
  topic_snapshot text,
  difficulty_snapshot text,
  max_marks_snapshot numeric,
  transcript text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT aq.id, aq.order_index, aq.question_id,
         aq.prompt_snapshot, aq.topic_snapshot,
         aq.difficulty_snapshot, aq.max_marks_snapshot,
         aq.transcript
  FROM public.attempt_questions aq
  JOIN public.attempts a ON a.id = aq.attempt_id
  WHERE aq.attempt_id = _attempt_id
    AND a.student_id = auth.uid()
  ORDER BY aq.order_index;
$$;

REVOKE EXECUTE ON FUNCTION public.get_active_attempt_questions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_attempt_questions(uuid) TO authenticated;

-- 2) Block self-enrollment via direct INSERT — force the join_classroom_by_code RPC,
--    which validates the code server-side.
DROP POLICY IF EXISTS enroll_self_insert ON public.enrollments;

-- 3) Allow admins to revoke other users' active sessions.
CREATE POLICY active_sessions_admin_delete ON public.active_sessions
FOR DELETE TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));

-- 4) Lock down SECURITY DEFINER functions so anonymous (unauthenticated) clients
--    cannot execute them. Authenticated users keep access.
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, app_role) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.join_classroom_by_code(text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.submit_attempt(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_classmate_basic(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.clear_approval_audit(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_student_enrolled(uuid, uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cancel_start_request(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.users_share_classroom(uuid, uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_test_faculty(uuid, uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.request_resume(uuid, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.clear_test_logs(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.force_zero_attempt(uuid, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.set_attempt_remark(uuid, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.release_active_session(text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.notify_classroom_students(uuid, text, text, text, text, jsonb) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.faculty_control_attempt(uuid, text, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.claim_active_session(text, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_session_active(text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_classroom_faculty(uuid, uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_attempt_faculty(uuid, uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.save_attempt_question_score(uuid, numeric, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.publish_test_results(uuid, boolean) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.review_resume(uuid, boolean) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bump_proctor_strike(uuid, text) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.request_test_start(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.review_start_request(uuid, boolean) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.start_attempt(uuid) FROM anon, PUBLIC;

GRANT EXECUTE ON FUNCTION public.has_role(uuid, app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_classroom_by_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_classmate_basic(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_approval_audit(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_student_enrolled(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_start_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.users_share_classroom(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_test_faculty(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_resume(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_test_logs(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.force_zero_attempt(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_attempt_remark(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_active_session(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notify_classroom_students(uuid, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.faculty_control_attempt(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_active_session(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_session_active(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_classroom_faculty(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_attempt_faculty(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_attempt_question_score(uuid, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_test_results(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_resume(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bump_proctor_strike(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_test_start(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_start_request(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_attempt(uuid) TO authenticated;
