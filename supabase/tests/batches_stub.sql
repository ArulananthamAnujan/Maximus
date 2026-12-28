-- Stand-in tables for testing migration 061 on a plain Postgres (see supabase/tests/batches_test.sql).
-- Stand-ins for the parts of the real schema the batches migration touches
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE profiles (id uuid PRIMARY KEY, role text NOT NULL, is_active boolean DEFAULT true, full_name text, email text);
CREATE TABLE org_members (org_id uuid, user_id uuid, role text);
CREATE TABLE courses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text, teacher_id uuid, org_id uuid, start_date date,
  is_published boolean DEFAULT true, is_archived boolean DEFAULT false);
CREATE TABLE sections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid REFERENCES courses(id) ON DELETE CASCADE,
  title text, order_index integer DEFAULT 0, release_at timestamptz);
CREATE TABLE lessons (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), section_id uuid REFERENCES sections(id) ON DELETE CASCADE,
  course_id uuid REFERENCES courses(id) ON DELETE CASCADE, title text DEFAULT '', type text DEFAULT 'video', lesson_type text DEFAULT 'video',
  content text DEFAULT '', url text DEFAULT '', video_url text DEFAULT '', duration_minutes integer DEFAULT 0, order_index integer DEFAULT 0,
  is_preview boolean DEFAULT false, is_required boolean DEFAULT true, created_at timestamptz DEFAULT now());
CREATE TABLE lesson_documents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lesson_id uuid REFERENCES lessons(id) ON DELETE CASCADE, course_id uuid, content_html text);
CREATE TABLE lesson_boards (lesson_id uuid PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE, course_id uuid, board jsonb);
CREATE TABLE lesson_activities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lesson_id uuid REFERENCES lessons(id) ON DELETE CASCADE, course_id uuid, title text);
CREATE TABLE lesson_teacher_guides (lesson_id uuid PRIMARY KEY, course_id uuid);
CREATE TABLE assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid REFERENCES courses(id) ON DELETE CASCADE,
  section_id uuid, title text, is_published boolean DEFAULT true, due_date timestamptz);
CREATE TABLE assignment_private (assignment_id uuid PRIMARY KEY, course_id uuid);
CREATE TABLE assignment_submissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), assignment_id uuid REFERENCES assignments(id) ON DELETE CASCADE,
  student_id uuid, content text DEFAULT '', file_url text DEFAULT '', grade integer, feedback text DEFAULT '', status text DEFAULT 'submitted',
  submitted_at timestamptz DEFAULT now(), graded_at timestamptz, rubric_scores jsonb DEFAULT '{}');
CREATE TABLE course_enrollments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, course_id uuid, payment_status text,
  enrollment_type text DEFAULT 'free', enrolled_at timestamptz DEFAULT now(), progress_percent integer DEFAULT 0, UNIQUE (user_id, course_id));
CREATE TABLE enrollments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_id uuid, course_id uuid, enrolled_at timestamptz DEFAULT now(),
  progress_percent integer DEFAULT 0, UNIQUE (student_id, course_id));
CREATE TABLE lesson_progress (id uuid DEFAULT gen_random_uuid(), lesson_id uuid, student_id uuid, user_id uuid, is_completed boolean, status text);
CREATE TABLE quizzes (id uuid, course_id uuid, is_required boolean, is_published boolean);
CREATE TABLE quiz_attempts (id uuid, quiz_id uuid, student_id uuid, user_id uuid, passed boolean);
CREATE TABLE exams (id uuid, course_id uuid, is_published boolean);
CREATE TABLE exam_submissions (id uuid, exam_id uuid, student_id uuid, status text);

-- Existing functions (latest bodies)
CREATE FUNCTION get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT role FROM profiles WHERE id = auth.uid(); $$;
CREATE FUNCTION can_manage_course(p_course_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM courses c WHERE c.id = p_course_id AND (
    c.teacher_id = auth.uid()
    OR EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
    OR (c.org_id IS NOT NULL AND EXISTS (SELECT 1 FROM org_members om JOIN profiles p ON p.id = om.user_id
          WHERE om.user_id = auth.uid() AND om.org_id = c.org_id AND p.role = 'org_admin')))); $$;
CREATE FUNCTION has_course_access(p_course_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = p_user_id AND role IN ('admin','teacher'))
      OR EXISTS (SELECT 1 FROM courses WHERE id = p_course_id AND teacher_id = p_user_id)
      OR EXISTS (SELECT 1 FROM enrollments WHERE course_id = p_course_id AND student_id = p_user_id)
      OR EXISTS (SELECT 1 FROM course_enrollments WHERE course_id = p_course_id AND user_id = p_user_id AND payment_status IN ('not_required','completed')); $$;
CREATE FUNCTION section_is_released(p_section_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT release_at IS NULL OR release_at <= now() FROM sections WHERE id = p_section_id), true); $$;
CREATE FUNCTION lesson_is_released(p_lesson_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT true; $$;

-- RLS as in production for what the tests read
ALTER TABLE lessons ENABLE ROW LEVEL SECURITY; ALTER TABLE lesson_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_boards ENABLE ROW LEVEL SECURITY; ALTER TABLE lesson_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignments ENABLE ROW LEVEL SECURITY; ALTER TABLE assignment_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_enrollments ENABLE ROW LEVEL SECURITY; ALTER TABLE enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_teacher_guides ENABLE ROW LEVEL SECURITY; ALTER TABLE assignment_private ENABLE ROW LEVEL SECURITY;
-- the old permissive ones the migration must remove
CREATE POLICY "lessons_select" ON lessons FOR SELECT TO authenticated USING (true);
CREATE POLICY "assignments_select" ON assignments FOR SELECT TO authenticated USING (true);
CREATE POLICY "submissions_update" ON assignment_submissions FOR UPDATE TO authenticated USING (true);
-- students' own rows
CREATE POLICY own_sub_select ON assignment_submissions FOR SELECT TO authenticated USING (student_id = auth.uid());
CREATE POLICY own_ce_select ON course_enrollments FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Teachers can grade submissions" ON assignment_submissions FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM assignments a WHERE a.id = assignment_id AND can_manage_course(a.course_id)));


CREATE TABLE flashcards (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lesson_id uuid REFERENCES lessons(id) ON DELETE CASCADE, course_id uuid, user_id uuid, front text, back text, order_index integer DEFAULT 0);
ALTER TABLE flashcards ENABLE ROW LEVEL SECURITY;
-- As on the live site: anyone reads published courses and their weeks; course managers read their own
ALTER TABLE courses ENABLE ROW LEVEL SECURITY; ALTER TABLE sections ENABLE ROW LEVEL SECURITY;
CREATE POLICY stub_courses_read ON courses FOR SELECT USING (is_published OR can_manage_course(id));
CREATE POLICY stub_sections_read ON sections FOR SELECT USING (EXISTS (SELECT 1 FROM courses c WHERE c.id = course_id AND (c.is_published OR can_manage_course(c.id))));
CREATE POLICY "Students can read flashcards for enrolled courses" ON flashcards FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('teacher','admin'))
      OR EXISTS (SELECT 1 FROM course_enrollments WHERE user_id = auth.uid() AND course_id = flashcards.course_id AND payment_status IN ('not_required','completed')));
CREATE POLICY "System can update enrollment progress" ON enrollments FOR UPDATE TO authenticated
  USING (auth.uid() = student_id) WITH CHECK (auth.uid() = student_id);
CREATE POLICY own_enr_select ON enrollments FOR SELECT TO authenticated USING (student_id = auth.uid());
CREATE POLICY "Students can update own submissions" ON assignment_submissions FOR UPDATE TO authenticated
  USING (auth.uid() = student_id AND status = 'submitted' AND grade IS NULL)
  WITH CHECK (auth.uid() = student_id AND status = 'submitted' AND grade IS NULL AND graded_at IS NULL);
