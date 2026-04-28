
-- Single-device active session tracking
CREATE TABLE IF NOT EXISTS public.active_sessions (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  session_token text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.active_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users read own active session"
  ON public.active_sessions FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "users delete own active session"
  ON public.active_sessions FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- Claim (or replace) the active session for the current user.
CREATE OR REPLACE FUNCTION public.claim_active_session(_token text, _user_agent text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _token IS NULL OR length(_token) < 8 THEN RAISE EXCEPTION 'Invalid token'; END IF;
  INSERT INTO public.active_sessions(user_id, session_token, user_agent, created_at, last_seen_at)
  VALUES (v_user, _token, _user_agent, now(), now())
  ON CONFLICT (user_id) DO UPDATE
    SET session_token = excluded.session_token,
        user_agent = excluded.user_agent,
        created_at = now(),
        last_seen_at = now();
END $$;

-- Returns true if the supplied token still owns this user's active session.
CREATE OR REPLACE FUNCTION public.is_session_active(_token text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid(); v_current text;
BEGIN
  IF v_user IS NULL THEN RETURN false; END IF;
  SELECT session_token INTO v_current FROM public.active_sessions WHERE user_id = v_user;
  IF v_current IS NULL THEN RETURN false; END IF;
  RETURN v_current = _token;
END $$;

-- Release the active session (called on logout / tab close).
CREATE OR REPLACE FUNCTION public.release_active_session(_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RETURN; END IF;
  DELETE FROM public.active_sessions
   WHERE user_id = v_user AND session_token = _token;
END $$;
