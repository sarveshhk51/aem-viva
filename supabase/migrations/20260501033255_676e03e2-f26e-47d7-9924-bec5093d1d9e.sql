-- Enable realtime delivery for the approval queue.
-- Without this, faculty approvals never reach the student UI in real time.
ALTER TABLE public.start_requests REPLICA IDENTITY FULL;
ALTER TABLE public.attempt_questions REPLICA IDENTITY FULL;
ALTER TABLE public.proctor_events REPLICA IDENTITY FULL;
ALTER TABLE public.attempt_snapshots REPLICA IDENTITY FULL;

-- Add start_requests to the realtime publication (others are already in it).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'start_requests'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.start_requests';
  END IF;
END $$;