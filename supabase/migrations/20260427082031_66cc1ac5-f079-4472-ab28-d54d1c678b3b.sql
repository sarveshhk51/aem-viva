
-- =========================================================
-- 1. PROFILES — restrict reads
-- =========================================================
DROP POLICY IF EXISTS profiles_select ON public.profiles;

-- Self can read own profile fully
CREATE POLICY profiles_select_self
ON public.profiles
FOR SELECT
TO authenticated
USING (id = auth.uid());

-- Helper: are these two users in a shared classroom (either side)?
CREATE OR REPLACE FUNCTION public.users_share_classroom(_a uuid, _b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    -- both enrolled in same classroom
    SELECT 1 FROM public.enrollments e1
    JOIN public.enrollments e2 ON e1.classroom_id = e2.classroom_id
    WHERE e1.student_id = _a AND e2.student_id = _b
  ) OR EXISTS (
    -- a is faculty, b is enrolled in a's classroom
    SELECT 1 FROM public.classrooms c
    JOIN public.enrollments e ON e.classroom_id = c.id
    WHERE c.faculty_id = _a AND e.student_id = _b
  ) OR EXISTS (
    -- b is faculty, a is enrolled in b's classroom
    SELECT 1 FROM public.classrooms c
    JOIN public.enrollments e ON e.classroom_id = c.id
    WHERE c.faculty_id = _b AND e.student_id = _a
  );
$$;
REVOKE EXECUTE ON FUNCTION public.users_share_classroom(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.users_share_classroom(uuid, uuid) TO authenticated;

-- Peers in same classroom can read profiles, but app code must only select id/full_name/avatar_url.
-- Email is never shown via UI for non-self profiles.
CREATE POLICY profiles_select_classmates
ON public.profiles
FOR SELECT
TO authenticated
USING (public.users_share_classroom(auth.uid(), id));

-- =========================================================
-- 2. NOTIFICATIONS — drop self-insert
-- =========================================================
DROP POLICY IF EXISTS notif_self_insert ON public.notifications;
-- No INSERT policy => only server (service role) or SECURITY DEFINER triggers can write.

-- =========================================================
-- 3. SECURITY DEFINER functions — restrict EXECUTE to authenticated
-- =========================================================
DO $$
DECLARE
  fn_signature text;
  signatures text[] := ARRAY[
    'public.has_role(uuid, public.app_role)',
    'public.is_classroom_faculty(uuid, uuid)',
    'public.is_test_faculty(uuid, uuid)',
    'public.is_attempt_faculty(uuid, uuid)',
    'public.is_student_enrolled(uuid, uuid)',
    'public.start_attempt(uuid)',
    'public.submit_attempt(uuid)',
    'public.join_classroom_by_code(text)',
    'public.join_test_queue(uuid)',
    'public.claim_active_slot(uuid)',
    'public.release_active_slot(uuid)',
    'public.request_resume(uuid, text)',
    'public.review_resume(uuid, boolean)',
    'public.force_zero_attempt(uuid, text)',
    'public.bump_proctor_strike(uuid, text)',
    'public.notify_classroom_students(uuid, text, text, text, text, jsonb)',
    'public.cleanup_old_source_documents()',
    'public.tg_notify_attempt_submitted()',
    'public.tg_notify_enrollment()',
    'public.tg_notify_test_published()',
    'public.handle_new_user()',
    'public._pick_random_ids(uuid[], integer)',
    'public.users_share_classroom(uuid, uuid)'
  ];
BEGIN
  FOREACH fn_signature IN ARRAY signatures LOOP
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', fn_signature);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', fn_signature);
    EXCEPTION WHEN undefined_function THEN
      -- skip if function doesn't exist
      NULL;
    END;
  END LOOP;
END $$;

-- Trigger functions never need authenticated EXECUTE either; keep them only for the trigger owner.
DO $$
DECLARE
  fn text;
  trigger_only text[] := ARRAY[
    'public.tg_notify_attempt_submitted()',
    'public.tg_notify_enrollment()',
    'public.tg_notify_test_published()',
    'public.handle_new_user()',
    'public.update_updated_at_column()',
    'public._pick_random_ids(uuid[], integer)',
    'public.cleanup_old_source_documents()'
  ];
BEGIN
  FOREACH fn IN ARRAY trigger_only LOOP
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXCEPTION WHEN undefined_function THEN NULL;
    END;
  END LOOP;
END $$;

-- =========================================================
-- 4. REALTIME AUTHORIZATION
-- =========================================================
-- Enable RLS on realtime.messages and define topic-scoped policies.
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;

-- Topic naming convention enforced by app:
--   "attempt:<uuid>"            -> only the student who owns the attempt OR its faculty
--   "classroom:<uuid>"          -> only enrolled students OR the faculty
--   "faculty:<uuid>"            -> only that faculty user
--   "user:<uuid>"               -> only that user
--   "test:<uuid>"               -> faculty of the test OR enrolled students
-- Database CDC (postgres_changes) is gated by table RLS, not realtime.messages.

DROP POLICY IF EXISTS realtime_authenticated_select ON realtime.messages;
DROP POLICY IF EXISTS realtime_authenticated_insert ON realtime.messages;

CREATE POLICY realtime_authenticated_select
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  CASE
    WHEN topic LIKE 'attempt:%' THEN EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id::text = substring(topic from 9)
        AND (a.student_id = auth.uid() OR public.is_test_faculty(a.test_id, auth.uid()))
    )
    WHEN topic LIKE 'classroom:%' THEN
      public.is_classroom_faculty(substring(topic from 11)::uuid, auth.uid())
      OR public.is_student_enrolled(substring(topic from 11)::uuid, auth.uid())
    WHEN topic LIKE 'test:%' THEN EXISTS (
      SELECT 1 FROM public.tests t
      WHERE t.id::text = substring(topic from 6)
        AND (
          public.is_classroom_faculty(t.classroom_id, auth.uid())
          OR public.is_student_enrolled(t.classroom_id, auth.uid())
        )
    )
    WHEN topic LIKE 'faculty:%' THEN substring(topic from 9)::uuid = auth.uid()
    WHEN topic LIKE 'user:%' THEN substring(topic from 6)::uuid = auth.uid()
    ELSE false
  END
);

CREATE POLICY realtime_authenticated_insert
ON realtime.messages
FOR INSERT
TO authenticated
WITH CHECK (
  CASE
    WHEN topic LIKE 'attempt:%' THEN EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id::text = substring(topic from 9)
        AND (a.student_id = auth.uid() OR public.is_test_faculty(a.test_id, auth.uid()))
    )
    WHEN topic LIKE 'classroom:%' THEN
      public.is_classroom_faculty(substring(topic from 11)::uuid, auth.uid())
    WHEN topic LIKE 'faculty:%' THEN substring(topic from 9)::uuid = auth.uid()
    WHEN topic LIKE 'user:%' THEN substring(topic from 6)::uuid = auth.uid()
    ELSE false
  END
);

-- =========================================================
-- 5. STORAGE — explicit no-op UPDATE policy on source-docs
-- =========================================================
-- Documents are processed in memory and never persisted to storage; deny updates.
DROP POLICY IF EXISTS "source_docs_no_update" ON storage.objects;
CREATE POLICY "source_docs_no_update"
ON storage.objects
FOR UPDATE
TO authenticated
USING (false);

-- Also deny client INSERTs to source-docs (server only; uses service role).
DROP POLICY IF EXISTS "source_docs_no_client_insert" ON storage.objects;
CREATE POLICY "source_docs_no_client_insert"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (bucket_id <> 'source-docs');
