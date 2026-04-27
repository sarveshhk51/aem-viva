ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS proctor_fps numeric NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS proctor_resize integer NOT NULL DEFAULT 416,
  ADD COLUMN IF NOT EXISTS proctor_confidence numeric NOT NULL DEFAULT 0.5;

CREATE TABLE IF NOT EXISTS public.proctor_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('phone', 'multi_person', 'no_person', 'heartbeat', 'reconnect')),
  confidence numeric,
  person_count integer,
  phone_count integer,
  snapshot_path text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS proctor_events_attempt_idx
  ON public.proctor_events (attempt_id, created_at DESC);
CREATE INDEX IF NOT EXISTS proctor_events_kind_idx
  ON public.proctor_events (kind, created_at DESC);

ALTER TABLE public.proctor_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pe_student_insert" ON public.proctor_events;
CREATE POLICY "pe_student_insert"
  ON public.proctor_events FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = proctor_events.attempt_id AND a.student_id = auth.uid()
  ));

DROP POLICY IF EXISTS "pe_student_select" ON public.proctor_events;
CREATE POLICY "pe_student_select"
  ON public.proctor_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = proctor_events.attempt_id AND a.student_id = auth.uid()
  ));

DROP POLICY IF EXISTS "pe_faculty_select" ON public.proctor_events;
CREATE POLICY "pe_faculty_select"
  ON public.proctor_events FOR SELECT TO authenticated
  USING (public.is_attempt_faculty(attempt_id, auth.uid()));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'proctor_events'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.proctor_events';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'attempts'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.attempts';
  END IF;
END $$;