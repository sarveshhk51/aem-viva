-- ENUMS
create type public.app_role as enum ('admin', 'faculty', 'student');
create type public.question_type as enum ('mcq', 'descriptive');
create type public.question_difficulty as enum ('easy', 'medium', 'hard');
create type public.test_status as enum ('draft', 'published', 'closed');
create type public.attempt_status as enum ('in_progress', 'paused', 'submitted', 'locked');
create type public.violation_type as enum ('tab_switch', 'blur', 'fullscreen_exit', 'other');
create type public.resume_status as enum ('pending', 'approved', 'denied');
create type public.doc_status as enum ('uploaded', 'parsing', 'parsed', 'failed');

-- UTILS
create or replace function public.update_updated_at_column()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end; $$;

-- PROFILES
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles_select" on public.profiles for select to authenticated using (true);
create policy "profiles_update_own" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);
create trigger trg_profiles_updated before update on public.profiles for each row execute function public.update_updated_at_column();

-- ROLES
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

create policy "roles_select_own_or_admin" on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
create policy "roles_insert_admin" on public.user_roles for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'));
create policy "roles_delete_admin" on public.user_roles for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- FACULTY WHITELIST
create table public.faculty_whitelist (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  created_at timestamptz not null default now()
);
alter table public.faculty_whitelist enable row level security;
create policy "whitelist_check_own" on public.faculty_whitelist for select to authenticated
  using (lower(email) = lower((auth.jwt() ->> 'email')::text) or public.has_role(auth.uid(), 'admin'));
create policy "whitelist_admin_all" on public.faculty_whitelist for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

-- AUTO PROFILE + ROLE ON SIGNUP
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role app_role := 'student';
  v_requested text := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  v_email text := new.email;
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, v_email, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  if v_requested = 'faculty' and exists (select 1 from public.faculty_whitelist where lower(email) = lower(v_email)) then
    v_role := 'faculty';
  end if;
  insert into public.user_roles (user_id, role) values (new.id, v_role);
  return new;
end; $$;

create trigger on_auth_user_created
after insert on auth.users for each row execute function public.handle_new_user();

-- CLASSROOMS (policies added after enrollments table exists)
create table public.classrooms (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text,
  code text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index classrooms_faculty_idx on public.classrooms(faculty_id);
alter table public.classrooms enable row level security;
create trigger trg_classrooms_updated before update on public.classrooms for each row execute function public.update_updated_at_column();

-- ENROLLMENTS
create table public.enrollments (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  unique (classroom_id, student_id)
);
create index enrollments_classroom_idx on public.enrollments(classroom_id);
create index enrollments_student_idx on public.enrollments(student_id);
alter table public.enrollments enable row level security;

-- Now classroom policies (can reference enrollments)
create policy "classrooms_faculty_all" on public.classrooms for all to authenticated
  using (faculty_id = auth.uid())
  with check (faculty_id = auth.uid() and public.has_role(auth.uid(), 'faculty'));
create policy "classrooms_enrolled_select" on public.classrooms for select to authenticated
  using (exists (select 1 from public.enrollments e where e.classroom_id = classrooms.id and e.student_id = auth.uid()));

create policy "enroll_self_insert" on public.enrollments for insert to authenticated
  with check (student_id = auth.uid());
create policy "enroll_self_select" on public.enrollments for select to authenticated
  using (student_id = auth.uid());
create policy "enroll_faculty_select" on public.enrollments for select to authenticated
  using (exists (select 1 from public.classrooms c where c.id = enrollments.classroom_id and c.faculty_id = auth.uid()));
create policy "enroll_faculty_delete" on public.enrollments for delete to authenticated
  using (exists (select 1 from public.classrooms c where c.id = enrollments.classroom_id and c.faculty_id = auth.uid()));

alter publication supabase_realtime add table public.enrollments;
alter table public.enrollments replica identity full;

-- JOIN BY CODE
create or replace function public.join_classroom_by_code(_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_classroom_id uuid;
begin
  select id into v_classroom_id from public.classrooms
  where upper(code) = upper(_code) and is_active = true;
  if v_classroom_id is null then raise exception 'Invalid or inactive classroom code'; end if;
  insert into public.enrollments (classroom_id, student_id)
  values (v_classroom_id, auth.uid()) on conflict do nothing;
  return v_classroom_id;
end; $$;

-- SOURCE DOCUMENTS
create table public.source_documents (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  uploader_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  mime_type text,
  status doc_status not null default 'uploaded',
  parsed_text text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index source_documents_classroom_idx on public.source_documents(classroom_id);
alter table public.source_documents enable row level security;
create trigger trg_source_documents_updated before update on public.source_documents for each row execute function public.update_updated_at_column();
create policy "src_docs_faculty_all" on public.source_documents for all to authenticated
  using (exists (select 1 from public.classrooms c where c.id = source_documents.classroom_id and c.faculty_id = auth.uid()))
  with check (exists (select 1 from public.classrooms c where c.id = source_documents.classroom_id and c.faculty_id = auth.uid()));

-- QUESTIONS
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  source_document_id uuid references public.source_documents(id) on delete set null,
  topic text,
  difficulty question_difficulty not null default 'medium',
  type question_type not null default 'mcq',
  prompt text not null,
  options jsonb,
  correct_option_index int,
  model_answer text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index questions_classroom_idx on public.questions(classroom_id);
alter table public.questions enable row level security;
create trigger trg_questions_updated before update on public.questions for each row execute function public.update_updated_at_column();
create policy "questions_faculty_all" on public.questions for all to authenticated
  using (exists (select 1 from public.classrooms c where c.id = questions.classroom_id and c.faculty_id = auth.uid()))
  with check (exists (select 1 from public.classrooms c where c.id = questions.classroom_id and c.faculty_id = auth.uid()));

-- TESTS
create table public.tests (
  id uuid primary key default gen_random_uuid(),
  classroom_id uuid not null references public.classrooms(id) on delete cascade,
  title text not null,
  description text,
  pool_question_ids uuid[] not null default '{}',
  questions_per_student int not null default 10 check (questions_per_student > 0),
  duration_minutes int not null default 15 check (duration_minutes > 0),
  status test_status not null default 'draft',
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tests_classroom_idx on public.tests(classroom_id);
alter table public.tests enable row level security;
create trigger trg_tests_updated before update on public.tests for each row execute function public.update_updated_at_column();
create policy "tests_faculty_all" on public.tests for all to authenticated
  using (exists (select 1 from public.classrooms c where c.id = tests.classroom_id and c.faculty_id = auth.uid()))
  with check (exists (select 1 from public.classrooms c where c.id = tests.classroom_id and c.faculty_id = auth.uid()));
create policy "tests_student_select" on public.tests for select to authenticated
  using (status = 'published' and exists (select 1 from public.enrollments e where e.classroom_id = tests.classroom_id and e.student_id = auth.uid()));

-- ATTEMPTS
create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.tests(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  status attempt_status not null default 'in_progress',
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  submitted_at timestamptz,
  score_pct numeric(5,2),
  total_questions int not null,
  correct_count int,
  unique (test_id, student_id)
);
create index attempts_test_idx on public.attempts(test_id);
create index attempts_student_idx on public.attempts(student_id);
alter table public.attempts enable row level security;
alter publication supabase_realtime add table public.attempts;
alter table public.attempts replica identity full;
create policy "attempts_student_select" on public.attempts for select to authenticated using (student_id = auth.uid());
create policy "attempts_faculty_select" on public.attempts for select to authenticated
  using (exists (select 1 from public.tests t join public.classrooms c on c.id=t.classroom_id where t.id=attempts.test_id and c.faculty_id=auth.uid()));
create policy "attempts_faculty_update" on public.attempts for update to authenticated
  using (exists (select 1 from public.tests t join public.classrooms c on c.id=t.classroom_id where t.id=attempts.test_id and c.faculty_id=auth.uid()));

-- ATTEMPT QUESTIONS
create table public.attempt_questions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  order_index int not null,
  shuffled_options jsonb,
  shuffled_correct_index int,
  selected_index int,
  is_correct boolean,
  unique (attempt_id, order_index)
);
create index aq_attempt_idx on public.attempt_questions(attempt_id);
alter table public.attempt_questions enable row level security;
create policy "aq_student_select" on public.attempt_questions for select to authenticated
  using (exists (select 1 from public.attempts a where a.id = attempt_questions.attempt_id and a.student_id = auth.uid()));
create policy "aq_student_update" on public.attempt_questions for update to authenticated
  using (exists (select 1 from public.attempts a where a.id = attempt_questions.attempt_id and a.student_id = auth.uid() and a.status in ('in_progress','paused')))
  with check (exists (select 1 from public.attempts a where a.id = attempt_questions.attempt_id and a.student_id = auth.uid()));
create policy "aq_faculty_select" on public.attempt_questions for select to authenticated
  using (exists (select 1 from public.attempts a join public.tests t on t.id=a.test_id join public.classrooms c on c.id=t.classroom_id where a.id=attempt_questions.attempt_id and c.faculty_id=auth.uid()));

-- VIOLATIONS
create table public.violations (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  type violation_type not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index violations_attempt_idx on public.violations(attempt_id);
alter table public.violations enable row level security;
alter publication supabase_realtime add table public.violations;
alter table public.violations replica identity full;
create policy "viol_student_insert" on public.violations for insert to authenticated
  with check (exists (select 1 from public.attempts a where a.id = violations.attempt_id and a.student_id = auth.uid()));
create policy "viol_student_select" on public.violations for select to authenticated
  using (exists (select 1 from public.attempts a where a.id = violations.attempt_id and a.student_id = auth.uid()));
create policy "viol_faculty_select" on public.violations for select to authenticated
  using (exists (select 1 from public.attempts a join public.tests t on t.id=a.test_id join public.classrooms c on c.id=t.classroom_id where a.id=violations.attempt_id and c.faculty_id=auth.uid()));

-- RESUME REQUESTS
create table public.resume_requests (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  status resume_status not null default 'pending',
  reason text,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index resume_requests_attempt_idx on public.resume_requests(attempt_id);
alter table public.resume_requests enable row level security;
alter publication supabase_realtime add table public.resume_requests;
alter table public.resume_requests replica identity full;
create policy "rr_student_insert" on public.resume_requests for insert to authenticated
  with check (exists (select 1 from public.attempts a where a.id = resume_requests.attempt_id and a.student_id = auth.uid()));
create policy "rr_student_select" on public.resume_requests for select to authenticated
  using (exists (select 1 from public.attempts a where a.id = resume_requests.attempt_id and a.student_id = auth.uid()));
create policy "rr_faculty_select" on public.resume_requests for select to authenticated
  using (exists (select 1 from public.attempts a join public.tests t on t.id=a.test_id join public.classrooms c on c.id=t.classroom_id where a.id=resume_requests.attempt_id and c.faculty_id=auth.uid()));
create policy "rr_faculty_update" on public.resume_requests for update to authenticated
  using (exists (select 1 from public.attempts a join public.tests t on t.id=a.test_id join public.classrooms c on c.id=t.classroom_id where a.id=resume_requests.attempt_id and c.faculty_id=auth.uid()));

-- STORAGE BUCKET
insert into storage.buckets (id, name, public) values ('source-docs', 'source-docs', false)
on conflict (id) do nothing;

create policy "src_docs_upload_own_folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'source-docs' and public.has_role(auth.uid(), 'faculty') and (storage.foldername(name))[1] = auth.uid()::text);
create policy "src_docs_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'source-docs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "src_docs_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'source-docs' and (storage.foldername(name))[1] = auth.uid()::text);