-- ============================================================
-- Approval audit log + hardened RPCs + single-active enforcement
-- ============================================================

-- 1) Audit log table
CREATE TABLE IF NOT EXISTS public.approval_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid,
  test_id uuid NOT NULL,
  student_id uuid NOT NULL,
  actor_id uuid,
  action text NOT NULL,         -- 'approved' | 'rejected' | 'completed' | 'auto_released'
  from_status text,
  to_status text,
  attempt_id uuid,
  reason text
);

CREATE INDEX IF NOT EXISTS approval_audit_test_idx ON public.approval_audit(test_id, created_at DESC);
CREATE INDEX IF NOT EXISTS approval_audit_student_idx ON public.approval_audit(student_id, created_at DESC);

ALTER TABLE public.approval_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS aa_faculty_select ON public.approval_audit;
CREATE POLICY aa_faculty_select ON public.approval_audit
  FOR SELECT TO authenticated
  USING (public.is_test_faculty(test_id, auth.uid()));

DROP POLICY IF EXISTS aa_student_select ON public.approval_audit;
CREATE POLICY aa_student_select ON public.approval_audit
  FOR SELECT TO authenticated
  USING (student_id = auth.uid());

-- 2) Cleanup stale approved requests whose attempts are already submitted/locked.
-- Move them out of 'approved' so the partial unique index can be created.
-- We use 'expired' (already in the enum) as the "released" terminal state for
-- legacy rows; new completions will be tracked in approval_audit.
UPDATE public.start_requests sr
SET status = 'expired', reviewed_at = coalesce(sr.reviewed_at, now())
WHERE sr.status = 'approved'
  AND EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = sr.attempt_id
      AND a.status IN ('submitted', 'locked')
  );

-- For any remaining duplicates per test (orphan approveds with no attempt or
-- multiple in-progress for same test), keep only the most recent approval.
WITH ranked AS (
  SELECT id, test_id,
         row_number() OVER (PARTITION BY test_id ORDER BY reviewed_at DESC NULLS LAST, requested_at DESC) AS rn
  FROM public.start_requests
  WHERE status = 'approved'
)
UPDATE public.start_requests sr
SET status = 'expired', reviewed_at = coalesce(sr.reviewed_at, now())
FROM ranked
WHERE sr.id = ranked.id AND ranked.rn > 1;

-- 3) Single-active partial unique index.
CREATE UNIQUE INDEX IF NOT EXISTS start_requests_one_active_per_test
  ON public.start_requests(test_id)
  WHERE status = 'approved';

-- 4) Hardened review_start_request
CREATE OR REPLACE FUNCTION public.review_start_request(_request_id uuid, _approve boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_req record;
  v_test record;
  v_pool uuid[];
  v_picked uuid[];
  v_attempt_id uuid;
  v_qid uuid;
  v_idx int := 0;
  v_q record;
  v_blocking_count int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT * INTO v_req FROM public.start_requests WHERE id = _request_id FOR UPDATE;
  IF v_req IS NULL THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Request already handled (status=%)', v_req.status;
  END IF;

  SELECT * INTO v_test FROM public.tests WHERE id = v_req.test_id;
  IF v_test IS NULL THEN RAISE EXCEPTION 'Test not found'; END IF;
  IF v_test.status <> 'published' THEN RAISE EXCEPTION 'Test not published'; END IF;

  IF NOT public.is_test_faculty(v_req.test_id, v_user) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments
    WHERE classroom_id = v_test.classroom_id AND student_id = v_req.student_id
  ) THEN
    RAISE EXCEPTION 'Student is no longer enrolled';
  END IF;

  -- Reject path
  IF NOT _approve THEN
    UPDATE public.start_requests
      SET status = 'rejected', reviewed_at = now(), reviewed_by = v_user
      WHERE id = _request_id;

    INSERT INTO public.approval_audit
      (request_id, test_id, student_id, actor_id, action, from_status, to_status)
      VALUES (_request_id, v_req.test_id, v_req.student_id, v_user, 'rejected', 'pending', 'rejected');

    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
      VALUES (v_req.student_id, 'start_rejected',
              'Start request rejected for ' || v_test.title,
              'Your faculty did not approve your start request.',
              '/student/tests',
              jsonb_build_object('test_id', v_req.test_id));
    RETURN NULL;
  END IF;

  -- Approve path: enforce single-active.
  SELECT count(*) INTO v_blocking_count
  FROM public.start_requests sr
  JOIN public.attempts a ON a.id = sr.attempt_id
  WHERE sr.test_id = v_req.test_id
    AND sr.status = 'approved'
    AND a.status IN ('in_progress', 'paused');

  IF v_blocking_count > 0 THEN
    RAISE EXCEPTION 'Another student is currently active for this test. Wait until they submit.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attempts
    WHERE test_id = v_req.test_id AND student_id = v_req.student_id AND status = 'submitted'
  ) THEN
    RAISE EXCEPTION 'Student has already submitted this test';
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
    SELECT prompt, model_answer, topic, max_marks, difficulty::text as difficulty
      INTO v_q FROM public.questions WHERE id = v_qid;
    INSERT INTO public.attempt_questions (
      attempt_id, question_id, order_index,
      prompt_snapshot, model_answer_snapshot, topic_snapshot, max_marks_snapshot, difficulty_snapshot
    ) VALUES (
      v_attempt_id, v_qid, v_idx,
      coalesce(v_q.prompt, ''),
      v_q.model_answer,
      v_q.topic,
      coalesce(v_q.max_marks, 10),
      v_q.difficulty
    );
    v_idx := v_idx + 1;
  END LOOP;

  UPDATE public.start_requests
    SET status = 'approved', reviewed_at = now(), reviewed_by = v_user, attempt_id = v_attempt_id
    WHERE id = _request_id;

  INSERT INTO public.approval_audit
    (request_id, test_id, student_id, actor_id, action, from_status, to_status, attempt_id)
    VALUES (_request_id, v_req.test_id, v_req.student_id, v_user, 'approved', 'pending', 'approved', v_attempt_id);

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_req.student_id, 'start_approved',
            'Approved — ' || v_test.title,
            'Your viva is starting now.',
            '/student/tests',
            jsonb_build_object('test_id', v_req.test_id, 'attempt_id', v_attempt_id));

  RETURN v_attempt_id;
END $function$;

-- 5) Hardened submit_attempt: validates ownership, status, frees the slot, audits.
CREATE OR REPLACE FUNCTION public.submit_attempt(_attempt_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_avg numeric;
  v_correct_like int;
  v_request_id uuid;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id for update;
  if v_attempt.id is null then raise exception 'Attempt not found'; end if;
  if v_attempt.student_id <> v_student then raise exception 'Forbidden'; end if;
  if v_attempt.status = 'submitted' then return v_attempt.score_pct; end if;
  if v_attempt.status NOT IN ('in_progress', 'paused') then
    raise exception 'Attempt cannot be submitted (status=%)', v_attempt.status;
  end if;

  UPDATE public.attempt_questions
  SET marks_awarded = CASE
    WHEN coalesce(faculty_score, ai_score) IS NULL THEN 0
    WHEN coalesce(faculty_score, ai_score) >= 75 THEN coalesce(max_marks_snapshot, 10)
    WHEN coalesce(faculty_score, ai_score) >= 60 THEN coalesce(max_marks_snapshot, 10) / 2
    ELSE 0
  END
  WHERE attempt_id = _attempt_id;

  select coalesce(round(avg(coalesce(faculty_score, ai_score, 0))::numeric, 2), 0),
         count(*) filter (where coalesce(faculty_score, ai_score, 0) >= 60)
  into v_avg, v_correct_like
  from public.attempt_questions where attempt_id = _attempt_id;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        correct_count = v_correct_like,
        score_pct = v_avg
    where id = _attempt_id;

  -- Free the active slot by marking the linked approved request as 'expired'
  -- (terminal state already in the enum). Audit it as 'completed' for clarity.
  UPDATE public.start_requests
    SET status = 'expired'
    WHERE attempt_id = _attempt_id AND status = 'approved'
    RETURNING id INTO v_request_id;

  IF v_request_id IS NOT NULL THEN
    INSERT INTO public.approval_audit
      (request_id, test_id, student_id, actor_id, action, from_status, to_status, attempt_id)
      VALUES (v_request_id, v_attempt.test_id, v_attempt.student_id, v_student,
              'completed', 'approved', 'expired', _attempt_id);
  END IF;

  return v_avg;
end; $function$;

-- 6) Add approval_audit to realtime publication so faculty UI updates instantly.
ALTER TABLE public.approval_audit REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'approval_audit'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.approval_audit;
  END IF;
END $$;
