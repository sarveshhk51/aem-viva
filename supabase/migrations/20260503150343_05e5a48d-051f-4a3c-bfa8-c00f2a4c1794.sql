
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS results_published_at timestamptz;

CREATE OR REPLACE FUNCTION public.publish_test_results(_test_id uuid, _publish boolean)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ts timestamptz;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.is_test_faculty(_test_id, v_user) AND NOT public.has_role(v_user, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF _publish THEN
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
$$;

REVOKE ALL ON FUNCTION public.publish_test_results(uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.publish_test_results(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_test_logs(_test_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_v int := 0;
  v_p int := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.is_test_faculty(_test_id, v_user) AND NOT public.has_role(v_user, 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  WITH d AS (
    DELETE FROM public.violations v
    USING public.attempts a
    WHERE v.attempt_id = a.id AND a.test_id = _test_id
    RETURNING 1
  ) SELECT count(*) INTO v_v FROM d;

  WITH d AS (
    DELETE FROM public.proctor_events pe
    USING public.attempts a
    WHERE pe.attempt_id = a.id AND a.test_id = _test_id
    RETURNING 1
  ) SELECT count(*) INTO v_p FROM d;

  RETURN jsonb_build_object('violations', v_v, 'proctor_events', v_p);
END;
$$;

REVOKE ALL ON FUNCTION public.clear_test_logs(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.clear_test_logs(uuid) TO authenticated;
