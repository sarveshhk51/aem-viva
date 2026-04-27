-- 1. Question ordering
ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS display_order integer NOT NULL DEFAULT 0;

-- Backfill display_order based on created_at within each (classroom, source_document)
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY classroom_id, source_document_id
           ORDER BY created_at ASC, id ASC
         ) AS rn
  FROM public.questions
)
UPDATE public.questions q
SET display_order = r.rn
FROM ranked r
WHERE q.id = r.id AND q.display_order = 0;

CREATE INDEX IF NOT EXISTS questions_order_idx
  ON public.questions (classroom_id, source_document_id, display_order);

-- 2. Notifications
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  metadata jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_user_idx
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx
  ON public.notifications (user_id) WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY notif_owner_select ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY notif_owner_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY notif_owner_delete ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY notif_self_insert ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

-- 3. Helper RPC: notify all enrolled students of a classroom
CREATE OR REPLACE FUNCTION public.notify_classroom_students(
  _classroom_id uuid,
  _kind text,
  _title text,
  _body text,
  _link text,
  _metadata jsonb DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_count integer := 0;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.classrooms WHERE id = _classroom_id AND faculty_id = v_caller
  ) THEN
    RAISE EXCEPTION 'Not authorized for this classroom';
  END IF;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT e.student_id, _kind, _title, _body, _link, _metadata
  FROM public.enrollments e
  WHERE e.classroom_id = _classroom_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- 4. Trigger: when a test is published, notify all enrolled students
CREATE OR REPLACE FUNCTION public.tg_notify_test_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    SELECT e.student_id, 'test_published',
           'New viva: ' || NEW.title,
           coalesce(NEW.description, 'A new viva is available in your classroom.'),
           '/student/tests',
           jsonb_build_object('test_id', NEW.id, 'classroom_id', NEW.classroom_id)
    FROM public.enrollments e
    WHERE e.classroom_id = NEW.classroom_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS test_published_notify ON public.tests;
CREATE TRIGGER test_published_notify
AFTER INSERT OR UPDATE OF status ON public.tests
FOR EACH ROW EXECUTE FUNCTION public.tg_notify_test_published();

-- 5. Trigger: when a student joins a classroom, notify the faculty
CREATE OR REPLACE FUNCTION public.tg_notify_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_faculty uuid;
  v_classroom_name text;
  v_student_name text;
BEGIN
  SELECT faculty_id, name INTO v_faculty, v_classroom_name
    FROM public.classrooms WHERE id = NEW.classroom_id;
  IF v_faculty IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1))
    INTO v_student_name
    FROM public.profiles WHERE id = NEW.student_id;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  VALUES (
    v_faculty, 'student_joined',
    coalesce(v_student_name, 'A student') || ' joined ' || v_classroom_name,
    NULL, '/faculty',
    jsonb_build_object('classroom_id', NEW.classroom_id, 'student_id', NEW.student_id)
  );
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS enrollment_notify ON public.enrollments;
CREATE TRIGGER enrollment_notify
AFTER INSERT ON public.enrollments
FOR EACH ROW EXECUTE FUNCTION public.tg_notify_enrollment();

-- 6. Trigger: when an attempt is submitted, notify the faculty
CREATE OR REPLACE FUNCTION public.tg_notify_attempt_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_faculty uuid;
  v_test_title text;
  v_student_name text;
BEGIN
  IF NEW.status <> 'submitted' OR (OLD.status IS NOT DISTINCT FROM 'submitted') THEN
    RETURN NEW;
  END IF;
  SELECT c.faculty_id, t.title
    INTO v_faculty, v_test_title
    FROM public.tests t
    JOIN public.classrooms c ON c.id = t.classroom_id
    WHERE t.id = NEW.test_id;
  IF v_faculty IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1))
    INTO v_student_name
    FROM public.profiles WHERE id = NEW.student_id;

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  VALUES (
    v_faculty,
    CASE WHEN NEW.auto_submitted THEN 'attempt_auto_submitted' ELSE 'attempt_submitted' END,
    coalesce(v_student_name, 'A student') || ' finished ' || coalesce(v_test_title, 'a viva'),
    CASE WHEN NEW.auto_submitted
         THEN 'Auto-submitted: ' || coalesce(NEW.auto_submit_reason, 'unknown')
         ELSE 'Score: ' || coalesce(round(NEW.score_pct, 1)::text, '0') || '%'
    END,
    '/faculty/results',
    jsonb_build_object('attempt_id', NEW.id, 'test_id', NEW.test_id)
  );
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS attempt_submitted_notify ON public.attempts;
CREATE TRIGGER attempt_submitted_notify
AFTER UPDATE OF status ON public.attempts
FOR EACH ROW EXECUTE FUNCTION public.tg_notify_attempt_submitted();