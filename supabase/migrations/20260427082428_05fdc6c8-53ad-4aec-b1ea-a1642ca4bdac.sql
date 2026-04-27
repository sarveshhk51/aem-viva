
-- Fix aq_student_update WITH CHECK to mirror USING
DROP POLICY IF EXISTS aq_student_update ON public.attempt_questions;
CREATE POLICY aq_student_update
ON public.attempt_questions
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = attempt_questions.attempt_id
      AND a.student_id = auth.uid()
      AND a.status = ANY (ARRAY['in_progress'::attempt_status, 'paused'::attempt_status])
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = attempt_questions.attempt_id
      AND a.student_id = auth.uid()
      AND a.status = ANY (ARRAY['in_progress'::attempt_status, 'paused'::attempt_status])
  )
);

-- Storage: tighten source-docs policies to require faculty role
DROP POLICY IF EXISTS src_docs_faculty_select ON storage.objects;
DROP POLICY IF EXISTS src_docs_faculty_insert ON storage.objects;
DROP POLICY IF EXISTS src_docs_faculty_delete ON storage.objects;

CREATE POLICY src_docs_faculty_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'source-docs'
  AND public.has_role(auth.uid(), 'faculty'::public.app_role)
  AND auth.uid()::text = (storage.foldername(name))[1]
);

-- INSERT/DELETE remain server-only (no policy = denied for clients).
