
ALTER TABLE public.attempts ADD COLUMN IF NOT EXISTS faculty_remark text;

-- Save a single question's faculty score + remark, recompute marks & attempt totals
CREATE OR REPLACE FUNCTION public.save_attempt_question_score(
  _aq_id uuid,
  _faculty_score numeric,
  _faculty_remark text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_aq record;
  v_attempt record;
  v_marks numeric;
  v_effective numeric;
  v_avg numeric;
  v_correct int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_aq FROM public.attempt_questions WHERE id = _aq_id FOR UPDATE;
  IF v_aq.id IS NULL THEN RAISE EXCEPTION 'Answer not found'; END IF;
  IF NOT public.is_attempt_faculty(v_aq.attempt_id, v_user) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _faculty_score IS NOT NULL AND (_faculty_score < 0 OR _faculty_score > 100) THEN
    RAISE EXCEPTION 'Score must be between 0 and 100';
  END IF;

  v_effective := coalesce(_faculty_score, v_aq.ai_score, 0);
  v_marks := CASE
    WHEN v_effective >= 75 THEN coalesce(v_aq.max_marks_snapshot, 10)
    WHEN v_effective >= 60 THEN coalesce(v_aq.max_marks_snapshot, 10) / 2
    ELSE 0
  END;

  UPDATE public.attempt_questions
    SET faculty_score = _faculty_score,
        faculty_remark = nullif(trim(coalesce(_faculty_remark, '')), ''),
        marks_awarded = v_marks
    WHERE id = _aq_id;

  -- Recompute attempt-level totals
  SELECT coalesce(round(avg(coalesce(faculty_score, ai_score, 0))::numeric, 2), 0),
         count(*) FILTER (WHERE coalesce(faculty_score, ai_score, 0) >= 60)
    INTO v_avg, v_correct
    FROM public.attempt_questions WHERE attempt_id = v_aq.attempt_id;

  UPDATE public.attempts
    SET score_pct = v_avg, correct_count = v_correct
    WHERE id = v_aq.attempt_id;

  RETURN jsonb_build_object(
    'aq_id', _aq_id,
    'faculty_score', _faculty_score,
    'faculty_remark', nullif(trim(coalesce(_faculty_remark, '')), ''),
    'marks_awarded', v_marks,
    'attempt_id', v_aq.attempt_id,
    'score_pct', v_avg,
    'correct_count', v_correct
  );
END $$;

REVOKE EXECUTE ON FUNCTION public.save_attempt_question_score(uuid, numeric, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_attempt_question_score(uuid, numeric, text) TO authenticated;

-- Set the overall faculty remark on an attempt
CREATE OR REPLACE FUNCTION public.set_attempt_remark(
  _attempt_id uuid,
  _remark text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.is_attempt_faculty(_attempt_id, v_user) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  UPDATE public.attempts
    SET faculty_remark = nullif(trim(coalesce(_remark, '')), '')
    WHERE id = _attempt_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.set_attempt_remark(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_attempt_remark(uuid, text) TO authenticated;

-- Harden publish_test_results: require remark on every submitted attempt
CREATE OR REPLACE FUNCTION public.publish_test_results(_test_id uuid, _publish boolean)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_ts timestamptz;
  v_missing int;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.is_test_faculty(_test_id, v_user) AND NOT public.has_role(v_user, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF _publish THEN
    SELECT count(*) INTO v_missing
      FROM public.attempts
      WHERE test_id = _test_id
        AND status = 'submitted'
        AND (faculty_remark IS NULL OR trim(faculty_remark) = '');
    IF v_missing > 0 THEN
      RAISE EXCEPTION 'Add an overall remark for every submitted student before publishing (% missing).', v_missing;
    END IF;

    v_ts := now();
    UPDATE public.tests SET results_published_at = v_ts WHERE id = _test_id;
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    SELECT a.student_id, 'results_published',
           'Results published',
           'Your viva results are now available.',
           '/student/results',
           jsonb_build_object('test_id', _test_id)
      FROM public.attempts a
      WHERE a.test_id = _test_id AND a.status = 'submitted';
  ELSE
    UPDATE public.tests SET results_published_at = NULL WHERE id = _test_id;
  END IF;
  RETURN v_ts;
END;
$function$;
