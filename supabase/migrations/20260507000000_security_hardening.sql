
-- Add security hardening columns to active_sessions
ALTER TABLE public.active_sessions 
ADD COLUMN IF NOT EXISTS fingerprint text,
ADD COLUMN IF NOT EXISTS ip_address text;

-- Security Audit Logging Table
CREATE TABLE IF NOT EXISTS public.security_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  ip_address text,
  user_agent text,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS for security_audit
ALTER TABLE public.security_audit ENABLE ROW LEVEL SECURITY;

-- Only admins can read all logs, users can't read logs (to prevent info leakage)
CREATE POLICY "Admins can read all audit logs"
  ON public.security_audit FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_roles 
      WHERE user_id = auth.uid() AND role IN ('admin', 'faculty')
    )
  );

-- Function to log a security event
CREATE OR REPLACE FUNCTION public.log_security_event(_event_type text, _metadata jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.security_audit (user_id, event_type, metadata, user_agent)
  VALUES (auth.uid(), _event_type, _metadata, NULL); -- User agent will be filled if possible or left to app layer
END $$;

-- Update claim_active_session to include fingerprint and IP
CREATE OR REPLACE FUNCTION public.claim_active_session(
  _token text, 
  _user_agent text DEFAULT NULL,
  _fingerprint text DEFAULT NULL,
  _ip_address text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _token IS NULL OR length(_token) < 8 THEN RAISE EXCEPTION 'Invalid token'; END IF;
  
  INSERT INTO public.active_sessions(user_id, session_token, user_agent, fingerprint, ip_address, created_at, last_seen_at)
  VALUES (v_user, _token, _user_agent, _fingerprint, _ip_address, now(), now())
  ON CONFLICT (user_id) DO UPDATE
    SET session_token = excluded.session_token,
        user_agent = excluded.user_agent,
        fingerprint = excluded.fingerprint,
        ip_address = excluded.ip_address,
        created_at = now(),
        last_seen_at = now();

  -- Log the session claim
  PERFORM public.log_security_event('session_claimed', jsonb_build_object('token', left(_token, 8) || '...'));
END $$;

-- Update is_session_active to (optionally) verify fingerprint
CREATE OR REPLACE FUNCTION public.is_session_active(_token text, _fingerprint text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_user uuid := auth.uid(); v_current record;
BEGIN
  IF v_user IS NULL THEN RETURN false; END IF;
  SELECT * INTO v_current FROM public.active_sessions WHERE user_id = v_user;
  IF v_current IS NULL THEN RETURN false; END IF;
  
  -- Check token
  IF v_current.session_token != _token THEN RETURN false; END IF;
  
  -- Check fingerprint if provided
  IF _fingerprint IS NOT NULL AND v_current.fingerprint IS NOT NULL AND v_current.fingerprint != _fingerprint THEN
    RETURN false;
  END IF;

  RETURN true;
END $$;
