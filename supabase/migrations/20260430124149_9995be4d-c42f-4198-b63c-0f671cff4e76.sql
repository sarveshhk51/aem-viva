
-- 1) Snapshot columns on attempt_questions
ALTER TABLE public.attempt_questions
  ADD COLUMN IF NOT EXISTS prompt_snapshot text,
  ADD COLUMN IF NOT EXISTS model_answer_snapshot text,
  ADD COLUMN IF NOT EXISTS topic_snapshot text,
  ADD COLUMN IF NOT EXISTS max_marks_snapshot numeric NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS difficulty_snapshot text,
  ADD COLUMN IF NOT EXISTS marks_awarded numeric;

-- Backfill snapshots for any existing rows so older attempts still render
UPDATE public.attempt_questions aq
SET prompt_snapshot       = COALESCE(aq.prompt_snapshot, q.prompt),
    model_answer_snapshot = COALESCE(aq.model_answer_snapshot, q.model_answer),
    topic_snapshot        = COALESCE(aq.topic_snapshot, q.topic),
    max_marks_snapshot    = COALESCE(aq.max_marks_snapshot, q.max_marks, 10),
    difficulty_snapshot   = COALESCE(aq.difficulty_snapshot, q.difficulty::text)
FROM public.questions q
WHERE q.id = aq.question_id
  AND (aq.prompt_snapshot IS NULL OR aq.model_answer_snapshot IS NULL);

-- 2) start_attempt: copy question content into attempt_questions on creation
CREATE OR REPLACE FUNCTION public.start_attempt(_test_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_student uuid := auth.uid();
  v_test record;
  v_attempt_id uuid;
  v_existing record;
  v_pool uuid[];
  v_picked uuid[];
  v_qid uuid;
  v_idx int := 0;
  v_q record;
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
    where test_id = _test_id and student_id = v_student limit 1;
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
    select prompt, model_answer, topic, max_marks, difficulty::text as difficulty
      into v_q from public.questions where id = v_qid;
    insert into public.attempt_questions (
      attempt_id, question_id, order_index,
      prompt_snapshot, model_answer_snapshot, topic_snapshot, max_marks_snapshot, difficulty_snapshot
    ) values (
      v_attempt_id, v_qid, v_idx,
      coalesce(v_q.prompt, ''),
      v_q.model_answer,
      v_q.topic,
      coalesce(v_q.max_marks, 10),
      v_q.difficulty
    );
    v_idx := v_idx + 1;
  end loop;

  return v_attempt_id;
end; $function$;

-- 3) review_start_request: same snapshot logic on faculty approval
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

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_req.student_id, 'start_approved',
            'Approved — ' || v_test.title,
            'Your viva is starting now.',
            '/student/tests',
            jsonb_build_object('test_id', v_req.test_id, 'attempt_id', v_attempt_id));

  RETURN v_attempt_id;
END $function$;

-- 4) submit_attempt: compute marks_awarded with tiered rule
CREATE OR REPLACE FUNCTION public.submit_attempt(_attempt_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_student uuid := auth.uid();
  v_attempt record;
  v_total int;
  v_avg numeric;
  v_correct_like int;
begin
  if v_student is null then raise exception 'Not authenticated'; end if;
  select * into v_attempt from public.attempts where id = _attempt_id;
  if v_attempt.id is null or v_attempt.student_id <> v_student then
    raise exception 'Attempt not found';
  end if;
  if v_attempt.status = 'submitted' then return v_attempt.score_pct; end if;

  -- Compute marks_awarded from current ai_score / faculty_score using tiered rule.
  UPDATE public.attempt_questions
  SET marks_awarded = CASE
    WHEN coalesce(faculty_score, ai_score) IS NULL THEN 0
    WHEN coalesce(faculty_score, ai_score) >= 75 THEN coalesce(max_marks_snapshot, 10)
    WHEN coalesce(faculty_score, ai_score) >= 60 THEN coalesce(max_marks_snapshot, 10) / 2
    ELSE 0
  END
  WHERE attempt_id = _attempt_id;

  select count(*),
         coalesce(round(avg(coalesce(faculty_score, ai_score, 0))::numeric, 2), 0),
         count(*) filter (where coalesce(faculty_score, ai_score, 0) >= 60)
  into v_total, v_avg, v_correct_like
  from public.attempt_questions where attempt_id = _attempt_id;

  update public.attempts
    set status = 'submitted',
        submitted_at = now(),
        correct_count = v_correct_like,
        score_pct = v_avg
    where id = _attempt_id;

  return v_avg;
end; $function$;
