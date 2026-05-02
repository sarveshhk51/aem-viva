-- 1. Heal existing orphaned approved rows (attempt missing or already finished)
UPDATE public.start_requests sr
SET status = 'expired'
WHERE sr.status = 'approved'
  AND (
    sr.attempt_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id = sr.attempt_id
        AND a.status IN ('in_progress','paused')
    )
  );

-- 2. Replace review_start_request with a self-healing version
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

  -- Self-heal: release any stale approved rows for this test that have no live attempt.
  UPDATE public.start_requests sr
    SET status = 'expired'
    WHERE sr.test_id = v_req.test_id
      AND sr.status = 'approved'
      AND (
        sr.attempt_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.attempts a
          WHERE a.id = sr.attempt_id
            AND a.status IN ('in_progress','paused')
        )
      );

  -- Now check live blockers using LEFT JOIN-aware logic.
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