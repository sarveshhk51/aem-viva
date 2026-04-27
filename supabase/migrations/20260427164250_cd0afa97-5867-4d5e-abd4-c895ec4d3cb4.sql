-- 1) Drop column + table
ALTER TABLE public.questions DROP COLUMN IF EXISTS source_document_id;
DROP TABLE IF EXISTS public.source_documents CASCADE;

-- 2) Drop cleanup function + doc_status enum
DROP FUNCTION IF EXISTS public.cleanup_old_source_documents();
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'doc_status') THEN
    DROP TYPE public.doc_status;
  END IF;
END $$;

-- =====================================================================
-- start_requests: faculty must approve each student start
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'start_request_status') THEN
    CREATE TYPE public.start_request_status AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'expired');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.start_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status public.start_request_status NOT NULL DEFAULT 'pending',
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  attempt_id uuid
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_start_requests_pending
  ON public.start_requests (test_id, student_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_start_requests_test_status
  ON public.start_requests (test_id, status);
CREATE INDEX IF NOT EXISTS idx_start_requests_student
  ON public.start_requests (student_id);

ALTER TABLE public.start_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sr_student_select ON public.start_requests;
CREATE POLICY sr_student_select ON public.start_requests
  FOR SELECT TO authenticated USING (student_id = auth.uid());

DROP POLICY IF EXISTS sr_faculty_select ON public.start_requests;
CREATE POLICY sr_faculty_select ON public.start_requests
  FOR SELECT TO authenticated USING (public.is_test_faculty(test_id, auth.uid()));

-- =====================================================================
-- RPCs
-- =====================================================================

CREATE OR REPLACE FUNCTION public.request_test_start(_test_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_student uuid := auth.uid();
  v_test record;
  v_existing_attempt record;
  v_req_id uuid;
BEGIN
  IF v_student IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_test FROM public.tests WHERE id = _test_id;
  IF v_test IS NULL THEN RAISE EXCEPTION 'Test not found'; END IF;
  IF v_test.status <> 'published' THEN RAISE EXCEPTION 'Test not published'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments
    WHERE classroom_id = v_test.classroom_id AND student_id = v_student
  ) THEN RAISE EXCEPTION 'Not enrolled'; END IF;

  SELECT * INTO v_existing_attempt FROM public.attempts
    WHERE test_id = _test_id AND student_id = v_student
    ORDER BY started_at DESC LIMIT 1;
  IF v_existing_attempt.id IS NOT NULL AND v_existing_attempt.status = 'submitted' THEN
    RAISE EXCEPTION 'You have already submitted this test';
  END IF;

  SELECT id INTO v_req_id FROM public.start_requests
    WHERE test_id = _test_id AND student_id = v_student AND status = 'pending'
    LIMIT 1;
  IF v_req_id IS NOT NULL THEN RETURN v_req_id; END IF;

  INSERT INTO public.start_requests (test_id, student_id, status)
    VALUES (_test_id, v_student, 'pending')
    RETURNING id INTO v_req_id;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT c.faculty_id,
         'start_request',
         coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) || ' wants to start ' || v_test.title,
         'Approve or reject from the Live View.',
         '/faculty/live',
         jsonb_build_object('request_id', v_req_id, 'test_id', _test_id, 'student_id', v_student)
  FROM public.classrooms c
  JOIN public.profiles p ON p.id = v_student
  WHERE c.id = v_test.classroom_id;

  RETURN v_req_id;
END $$;

REVOKE ALL ON FUNCTION public.request_test_start(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_test_start(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_start_request(_request_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.start_requests
    SET status = 'cancelled', reviewed_at = now()
    WHERE id = _request_id AND student_id = v_user AND status = 'pending';
END $$;

REVOKE ALL ON FUNCTION public.cancel_start_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_start_request(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_start_request(_request_id uuid, _approve boolean)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_req record;
  v_test record;
  v_pool uuid[];
  v_picked uuid[];
  v_attempt_id uuid;
  v_qid uuid;
  v_idx int := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_req FROM public.start_requests WHERE id = _request_id;
  IF v_req IS NULL THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Request already handled'; END IF;
  SELECT * INTO v_test FROM public.tests WHERE id = v_req.test_id;
  IF NOT public.is_test_faculty(v_req.test_id, v_user) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF NOT _approve THEN
    UPDATE public.start_requests
      SET status = 'rejected', reviewed_at = now(), reviewed_by = v_user
      WHERE id = _request_id;
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
      VALUES (v_req.student_id, 'start_rejected',
              'Start request rejected for ' || v_test.title,
              'Your faculty did not approve your start request.',
              '/student/tests',
              jsonb_build_object('test_id', v_req.test_id));
    RETURN NULL;
  END IF;

  v_pool := v_test.pool_question_ids;
  IF v_pool IS NULL OR array_length(v_pool, 1) IS NULL THEN
    RAISE EXCEPTION 'No questions in this test pool';
  END IF;
  v_picked := public._pick_random_ids(v_pool, v_test.questions_per_student);

  INSERT INTO public.attempts (test_id, student_id, ends_at, total_questions, status)
  VALUES (
    v_req.test_id, v_req.student_id,
    now() + make_interval(mins => v_test.duration_minutes),
    coalesce(array_length(v_picked, 1), 0),
    'in_progress'
  )
  RETURNING id INTO v_attempt_id;

  FOREACH v_qid IN ARRAY v_picked LOOP
    INSERT INTO public.attempt_questions (attempt_id, question_id, order_index)
      VALUES (v_attempt_id, v_qid, v_idx);
    v_idx := v_idx + 1;
  END LOOP;

  UPDATE public.start_requests
    SET status = 'approved', reviewed_at = now(), reviewed_by = v_user, attempt_id = v_attempt_id
    WHERE id = _request_id;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_req.student_id, 'start_approved',
            'Approved — ' || v_test.title,
            'Your viva is starting now.',
            '/student/tests',
            jsonb_build_object('test_id', v_req.test_id, 'attempt_id', v_attempt_id));

  RETURN v_attempt_id;
END $$;

REVOKE ALL ON FUNCTION public.review_start_request(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_start_request(uuid, boolean) TO authenticated;

-- Drop legacy queue
DROP FUNCTION IF EXISTS public.join_test_queue(uuid);
DROP FUNCTION IF EXISTS public.claim_active_slot(uuid);
DROP FUNCTION IF EXISTS public.release_active_slot(uuid);
DROP TABLE IF EXISTS public.test_queue CASCADE;
