CREATE OR REPLACE FUNCTION public._ensure_attempt_questions(_attempt_id uuid, _picked uuid[] DEFAULT NULL::uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_attempt record;
  v_test record;
  v_existing_count int;
  v_pool uuid[];
  v_picked uuid[];
  v_qid uuid;
  v_idx int := 0;
  v_q record;
BEGIN
  SELECT * INTO v_attempt FROM public.attempts WHERE id = _attempt_id;
  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found';
  END IF;

  SELECT * INTO v_test FROM public.tests WHERE id = v_attempt.test_id;
  IF v_test.id IS NULL THEN
    RAISE EXCEPTION 'Test not found';
  END IF;

  SELECT count(*) INTO v_existing_count
  FROM public.attempt_questions
  WHERE attempt_id = _attempt_id;

  IF v_existing_count = 0 THEN
    v_pool := v_test.pool_question_ids;
    IF _picked IS NOT NULL AND array_length(_picked, 1) IS NOT NULL THEN
      v_picked := _picked;
    ELSE
      IF v_pool IS NULL OR array_length(v_pool, 1) IS NULL THEN
        RAISE EXCEPTION 'No questions in this test pool';
      END IF;
      v_picked := public._pick_random_ids(v_pool, v_test.questions_per_student);
    END IF;

    FOREACH v_qid IN ARRAY v_picked LOOP
      SELECT prompt, model_answer, topic, max_marks, difficulty::text AS difficulty
        INTO v_q
      FROM public.questions
      WHERE id = v_qid;

      IF v_q.prompt IS NULL THEN
        CONTINUE;
      END IF;

      INSERT INTO public.attempt_questions (
        attempt_id, question_id, order_index,
        prompt_snapshot, model_answer_snapshot, topic_snapshot, max_marks_snapshot, difficulty_snapshot
      ) VALUES (
        _attempt_id, v_qid, v_idx,
        coalesce(v_q.prompt, ''),
        v_q.model_answer,
        v_q.topic,
        coalesce(v_q.max_marks, 10),
        v_q.difficulty
      );
      v_idx := v_idx + 1;
    END LOOP;

    UPDATE public.attempts
      SET total_questions = v_idx
      WHERE id = _attempt_id;
  ELSE
    UPDATE public.attempt_questions aq
      SET prompt_snapshot = coalesce(nullif(aq.prompt_snapshot, ''), q.prompt),
          model_answer_snapshot = coalesce(aq.model_answer_snapshot, q.model_answer),
          topic_snapshot = coalesce(aq.topic_snapshot, q.topic),
          max_marks_snapshot = coalesce(aq.max_marks_snapshot, q.max_marks, 10),
          difficulty_snapshot = coalesce(aq.difficulty_snapshot, q.difficulty::text)
    FROM public.questions q
    WHERE aq.question_id = q.id
      AND aq.attempt_id = _attempt_id
      AND (aq.prompt_snapshot IS NULL OR aq.prompt_snapshot = '' OR aq.model_answer_snapshot IS NULL);
  END IF;
END;
$function$;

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
  v_existing_attempt record;
  v_blocking_count int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT * INTO v_req FROM public.start_requests WHERE id = _request_id FOR UPDATE;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Request already handled (status=%)', v_req.status;
  END IF;

  SELECT * INTO v_test FROM public.tests WHERE id = v_req.test_id FOR UPDATE;
  IF v_test.id IS NULL THEN RAISE EXCEPTION 'Test not found'; END IF;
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

  SELECT count(*) INTO v_blocking_count
  FROM public.start_requests sr
  JOIN public.attempts a ON a.id = sr.attempt_id
  WHERE sr.test_id = v_req.test_id
    AND sr.status = 'approved'
    AND a.status IN ('in_progress', 'paused')
    AND sr.id <> _request_id;

  IF v_blocking_count > 0 THEN
    RAISE EXCEPTION 'Another student is currently active for this test. Wait until they submit or use emergency controls.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attempts
    WHERE test_id = v_req.test_id AND student_id = v_req.student_id AND status = 'submitted'
  ) THEN
    RAISE EXCEPTION 'Student has already submitted this test';
  END IF;

  SELECT * INTO v_existing_attempt
  FROM public.attempts
  WHERE test_id = v_req.test_id
    AND student_id = v_req.student_id
    AND status IN ('in_progress', 'paused', 'locked')
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_attempt.id IS NOT NULL THEN
    v_attempt_id := v_existing_attempt.id;
    UPDATE public.attempts
      SET status = 'in_progress',
          ends_at = now() + make_interval(mins => v_test.duration_minutes),
          auto_submitted = false,
          auto_submit_reason = NULL
      WHERE id = v_attempt_id;

    PERFORM public._ensure_attempt_questions(v_attempt_id);
  ELSE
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

    PERFORM public._ensure_attempt_questions(v_attempt_id, v_picked);
  END IF;

  UPDATE public.start_requests
    SET status = 'approved', reviewed_at = now(), reviewed_by = v_user, attempt_id = v_attempt_id
    WHERE id = _request_id;

  INSERT INTO public.approval_audit
    (request_id, test_id, student_id, actor_id, action, from_status, to_status, attempt_id)
    VALUES (_request_id, v_req.test_id, v_req.student_id, v_user, 'approved', 'pending', 'approved', v_attempt_id);

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_req.student_id, 'start_approved',
            'Approved — ' || v_test.title,
            'Your viva is ready to start.',
            '/student/tests',
            jsonb_build_object('test_id', v_req.test_id, 'attempt_id', v_attempt_id));

  RETURN v_attempt_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.start_attempt(_test_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_student uuid := auth.uid();
  v_req record;
BEGIN
  IF v_student IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT * INTO v_req
  FROM public.start_requests
  WHERE test_id = _test_id
    AND student_id = v_student
    AND status = 'approved'
    AND attempt_id IS NOT NULL
  ORDER BY reviewed_at DESC NULLS LAST, requested_at DESC
  LIMIT 1;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Faculty approval is required before starting this test';
  END IF;

  PERFORM public._ensure_attempt_questions(v_req.attempt_id);
  RETURN v_req.attempt_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.force_zero_attempt(_attempt_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_student uuid := auth.uid();
  v_attempt record;
  v_request_id uuid;
BEGIN
  IF v_student IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_attempt FROM public.attempts
    WHERE id = _attempt_id AND student_id = v_student
    FOR UPDATE;
  IF v_attempt.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found or not owned by caller';
  END IF;
  IF v_attempt.status = 'submitted' THEN RETURN; END IF;

  UPDATE public.attempts
    SET status = 'submitted',
        submitted_at = now(),
        score_pct = 0,
        correct_count = 0,
        auto_submitted = true,
        auto_submit_reason = _reason
    WHERE id = _attempt_id AND student_id = v_student;

  UPDATE public.attempt_questions
    SET ai_score = 0, faculty_score = 0, marks_awarded = 0
    WHERE attempt_id = _attempt_id;

  UPDATE public.start_requests
    SET status = 'expired', reviewed_at = coalesce(reviewed_at, now())
    WHERE attempt_id = _attempt_id AND status = 'approved'
    RETURNING id INTO v_request_id;

  IF v_request_id IS NOT NULL THEN
    INSERT INTO public.approval_audit
      (request_id, test_id, student_id, actor_id, action, from_status, to_status, reason, attempt_id)
      VALUES (v_request_id, v_attempt.test_id, v_attempt.student_id, v_student,
              'auto_zero', 'approved', 'expired', _reason, _attempt_id);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.faculty_control_attempt(_attempt_id uuid, _action text, _reason text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_attempt record;
  v_request record;
  v_to_request_status public.start_request_status;
  v_to_attempt_status public.attempt_status;
  v_audit_action text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT * INTO v_attempt FROM public.attempts WHERE id = _attempt_id FOR UPDATE;
  IF v_attempt.id IS NULL THEN RAISE EXCEPTION 'Attempt not found'; END IF;
  IF NOT public.is_test_faculty(v_attempt.test_id, v_user) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF v_attempt.status NOT IN ('in_progress', 'paused') THEN
    RAISE EXCEPTION 'Attempt is not active (status=%)', v_attempt.status;
  END IF;

  IF _action = 'pause' THEN
    v_to_attempt_status := 'paused';
    v_to_request_status := 'expired';
    v_audit_action := 'emergency_paused';
  ELSIF _action = 'cancel' THEN
    v_to_attempt_status := 'locked';
    v_to_request_status := 'cancelled';
    v_audit_action := 'emergency_cancelled';
  ELSE
    RAISE EXCEPTION 'Invalid emergency action';
  END IF;

  SELECT * INTO v_request
  FROM public.start_requests
  WHERE attempt_id = _attempt_id
  ORDER BY reviewed_at DESC NULLS LAST, requested_at DESC
  LIMIT 1
  FOR UPDATE;

  UPDATE public.attempts
    SET status = v_to_attempt_status,
        auto_submit_reason = CASE WHEN _action = 'cancel' THEN coalesce(_reason, 'Cancelled by faculty') ELSE auto_submit_reason END
    WHERE id = _attempt_id;

  IF v_request.id IS NOT NULL THEN
    UPDATE public.start_requests
      SET status = v_to_request_status,
          reviewed_at = now(),
          reviewed_by = v_user
      WHERE id = v_request.id;

    INSERT INTO public.approval_audit
      (request_id, test_id, student_id, actor_id, action, from_status, to_status, reason, attempt_id)
      VALUES (v_request.id, v_attempt.test_id, v_attempt.student_id, v_user,
              v_audit_action, v_request.status::text, v_to_request_status::text,
              coalesce(_reason, 'Emergency faculty action'), _attempt_id);
  ELSE
    INSERT INTO public.approval_audit
      (request_id, test_id, student_id, actor_id, action, from_status, to_status, reason, attempt_id)
      VALUES (NULL, v_attempt.test_id, v_attempt.student_id, v_user,
              v_audit_action, NULL, v_to_request_status::text,
              coalesce(_reason, 'Emergency faculty action'), _attempt_id);
  END IF;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (
      v_attempt.student_id,
      CASE WHEN _action = 'cancel' THEN 'attempt_cancelled' ELSE 'attempt_paused' END,
      CASE WHEN _action = 'cancel' THEN 'Viva cancelled by faculty' ELSE 'Viva paused by faculty' END,
      coalesce(_reason, 'Please contact your faculty for next steps.'),
      '/student/tests',
      jsonb_build_object('test_id', v_attempt.test_id, 'attempt_id', _attempt_id, 'action', _action)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.clear_approval_audit(_test_id uuid DEFAULT NULL::uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_count int := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.has_role(v_user, 'faculty'::app_role) AND NOT public.has_role(v_user, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF _test_id IS NOT NULL AND NOT public.is_test_faculty(_test_id, v_user) AND NOT public.has_role(v_user, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized for this test';
  END IF;

  DELETE FROM public.approval_audit aa
  WHERE (_test_id IS NULL OR aa.test_id = _test_id)
    AND (
      public.has_role(v_user, 'admin'::app_role)
      OR public.is_test_faculty(aa.test_id, v_user)
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;