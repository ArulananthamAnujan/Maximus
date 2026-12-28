/*
  # 061: Course batches

  Admins run a course as several batches (cohorts). Design: docs/batches.md.

  - course_batches (name, start date, size, open for new students), batch_teachers (one or more
    teachers per batch; a teacher can teach many batches), batch_students (one batch per student
    per course), lesson_batches and assignment_batches (content limited to chosen batches, with
    lessons.batch_limited / assignments.batch_limited saying whether the limit applies).
  - Students are placed automatically when their enrolment gives access: open batches with room
    that have not finished, not-yet-started first, then fewest students, then at random.
  - Each batch has its own timetable: section_is_released / lesson_is_released now follow the
    student's batch start date.
  - Batch teachers get a staff view of the course, their batches' rosters and submissions
    (grading only), teacher guides and model answers.
  - Functions the app calls: save_batch, delete_batch, set_student_batch, place_waiting_students,
    get_course_batches, my_teaching_batches, save_batch_lesson, delete_batch_lesson,
    set_content_batches, my_course_schedule, course_outline.
  - Removes early permissive policies that would otherwise bypass these rules (they are OR-ed with
    the proper ones).

  Idempotent.
*/

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Tables
-- ════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS course_batches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  start_date  date,
  capacity    integer CHECK (capacity IS NULL OR capacity > 0),
  is_open     boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, name)
);
CREATE INDEX IF NOT EXISTS idx_course_batches_course ON course_batches(course_id);

CREATE TABLE IF NOT EXISTS batch_teachers (
  batch_id    uuid NOT NULL REFERENCES course_batches(id) ON DELETE CASCADE,
  teacher_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, teacher_id)
);
CREATE INDEX IF NOT EXISTS idx_batch_teachers_teacher ON batch_teachers(teacher_id);

CREATE TABLE IF NOT EXISTS batch_students (
  course_id   uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  batch_id    uuid NOT NULL REFERENCES course_batches(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_batch_students_batch ON batch_students(batch_id);

CREATE TABLE IF NOT EXISTS lesson_batches (
  lesson_id   uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  batch_id    uuid NOT NULL REFERENCES course_batches(id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, batch_id)
);
CREATE INDEX IF NOT EXISTS idx_lesson_batches_batch ON lesson_batches(batch_id);

CREATE TABLE IF NOT EXISTS assignment_batches (
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  batch_id      uuid NOT NULL REFERENCES course_batches(id) ON DELETE CASCADE,
  PRIMARY KEY (assignment_id, batch_id)
);
CREATE INDEX IF NOT EXISTS idx_assignment_batches_batch ON assignment_batches(batch_id);

ALTER TABLE lessons     ADD COLUMN IF NOT EXISTS batch_limited boolean NOT NULL DEFAULT false;
ALTER TABLE lessons     ADD COLUMN IF NOT EXISTS created_by uuid DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS batch_limited boolean NOT NULL DEFAULT false;

ALTER TABLE course_batches     ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_teachers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_students     ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_batches     ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_batches ENABLE ROW LEVEL SECURITY;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. Integrity
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public._batch_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course uuid;
BEGIN
  IF TG_TABLE_NAME = 'course_batches' THEN
    IF NEW.course_id IS DISTINCT FROM OLD.course_id THEN
      RAISE EXCEPTION 'A batch cannot be moved to another course';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'batch_teachers' THEN
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = NEW.teacher_id AND role = 'teacher' AND COALESCE(is_active, true)) THEN
      RAISE EXCEPTION 'Only active teachers can be assigned to a batch';
    END IF;
    SELECT c.org_id INTO v_course FROM course_batches b JOIN courses c ON c.id = b.course_id WHERE b.id = NEW.batch_id;
    IF v_course IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = v_course AND om.user_id = NEW.teacher_id) THEN
      RAISE EXCEPTION 'Choose a teacher from this organisation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT course_id INTO v_course FROM course_batches WHERE id = NEW.batch_id;
  -- Each table's columns are only read in its own branch (PL/pgSQL does not short-circuit them)
  IF TG_TABLE_NAME = 'batch_students' THEN
    IF v_course IS DISTINCT FROM NEW.course_id THEN
      RAISE EXCEPTION 'That batch belongs to another course';
    END IF;
  ELSIF TG_TABLE_NAME = 'lesson_batches' THEN
    IF v_course IS DISTINCT FROM (SELECT course_id FROM lessons WHERE id = NEW.lesson_id) THEN
      RAISE EXCEPTION 'That batch belongs to another course';
    END IF;
  ELSIF TG_TABLE_NAME = 'assignment_batches' THEN
    IF v_course IS DISTINCT FROM (SELECT course_id FROM assignments WHERE id = NEW.assignment_id) THEN
      RAISE EXCEPTION 'That batch belongs to another course';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_course_batches_touch ON course_batches;
CREATE TRIGGER trg_course_batches_touch BEFORE UPDATE ON course_batches
  FOR EACH ROW EXECUTE FUNCTION public._batch_integrity();
DROP TRIGGER IF EXISTS trg_batch_teachers_check ON batch_teachers;
CREATE TRIGGER trg_batch_teachers_check BEFORE INSERT OR UPDATE ON batch_teachers
  FOR EACH ROW EXECUTE FUNCTION public._batch_integrity();
DROP TRIGGER IF EXISTS trg_batch_students_check ON batch_students;
CREATE TRIGGER trg_batch_students_check BEFORE INSERT OR UPDATE ON batch_students
  FOR EACH ROW EXECUTE FUNCTION public._batch_integrity();
DROP TRIGGER IF EXISTS trg_lesson_batches_check ON lesson_batches;
CREATE TRIGGER trg_lesson_batches_check BEFORE INSERT OR UPDATE ON lesson_batches
  FOR EACH ROW EXECUTE FUNCTION public._batch_integrity();
DROP TRIGGER IF EXISTS trg_assignment_batches_check ON assignment_batches;
CREATE TRIGGER trg_assignment_batches_check BEFORE INSERT OR UPDATE ON assignment_batches
  FOR EACH ROW EXECUTE FUNCTION public._batch_integrity();

-- ════════════════════════════════════════════════════════════════════════════
-- 3. Helpers
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.batch_course(p_batch uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT course_id FROM course_batches WHERE id = p_batch;
$$;

-- admin, co_admin, or an org_admin of the course's organisation
CREATE OR REPLACE FUNCTION public.can_manage_batches(p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'co_admin'))
      OR EXISTS (
        SELECT 1 FROM courses c
        JOIN org_members om ON om.org_id = c.org_id AND om.user_id = auth.uid()
        JOIN profiles p ON p.id = om.user_id
        WHERE c.id = p_course AND p.role = 'org_admin'
      );
$$;

CREATE OR REPLACE FUNCTION public.teaches_batch(p_batch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM batch_teachers bt JOIN profiles p ON p.id = bt.teacher_id
    WHERE bt.batch_id = p_batch AND bt.teacher_id = auth.uid()
      AND p.role = 'teacher' AND COALESCE(p.is_active, true)
  );
$$;

CREATE OR REPLACE FUNCTION public.teaches_in_course(p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM batch_teachers bt
    JOIN course_batches b ON b.id = bt.batch_id
    JOIN profiles p ON p.id = bt.teacher_id
    WHERE b.course_id = p_course AND bt.teacher_id = auth.uid()
      AND p.role = 'teacher' AND COALESCE(p.is_active, true)
  );
$$;

-- True only for the caller's own students, so it reveals nothing about other teachers' batches
CREATE OR REPLACE FUNCTION public.teaches_student(p_course uuid, p_student uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM batch_students bs
    JOIN batch_teachers bt ON bt.batch_id = bs.batch_id
    JOIN profiles p ON p.id = bt.teacher_id
    WHERE bs.course_id = p_course AND bs.user_id = p_student AND bt.teacher_id = auth.uid()
      AND p.role = 'teacher' AND COALESCE(p.is_active, true)
  );
$$;

-- Internal (any user id): never granted to clients
CREATE OR REPLACE FUNCTION public._batch_of(p_course uuid, p_user uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT batch_id FROM batch_students WHERE course_id = p_course AND user_id = p_user;
$$;

CREATE OR REPLACE FUNCTION public.my_batch_id(p_course uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public._batch_of(p_course, auth.uid());
$$;

CREATE OR REPLACE FUNCTION public._has_access(p_course uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM course_enrollments ce
                 WHERE ce.course_id = p_course AND ce.user_id = p_user
                   AND ce.payment_status IN ('not_required', 'completed'))
      OR EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = p_course AND e.student_id = p_user);
$$;

CREATE OR REPLACE FUNCTION public._lesson_visible(p_lesson uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT NOT l.batch_limited
        OR EXISTS (SELECT 1 FROM lesson_batches lb
                   WHERE lb.lesson_id = l.id AND lb.batch_id = public._batch_of(l.course_id, p_user))
    FROM lessons l WHERE l.id = p_lesson
  ), true);
$$;

CREATE OR REPLACE FUNCTION public._assignment_visible(p_assignment uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT NOT a.batch_limited
        OR EXISTS (SELECT 1 FROM assignment_batches ab
                   WHERE ab.assignment_id = a.id AND ab.batch_id = public._batch_of(a.course_id, p_user))
    FROM assignments a WHERE a.id = p_assignment
  ), true);
$$;

CREATE OR REPLACE FUNCTION public.lesson_visible_to_me(p_lesson uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public._lesson_visible(p_lesson, auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.assignment_visible_to_me(p_assignment uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public._assignment_visible(p_assignment, auth.uid());
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Timetable
-- ════════════════════════════════════════════════════════════════════════════
-- The point a course's timetable is measured from: its start date, else its earliest release
CREATE OR REPLACE FUNCTION public._course_anchor(p_course uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT (c.start_date::timestamp AT TIME ZONE 'UTC') FROM courses c WHERE c.id = p_course AND c.start_date IS NOT NULL),
    (SELECT min(s.release_at) FROM sections s WHERE s.course_id = p_course)
  );
$$;

-- When a section opens for a batch that starts on p_start (NULL start = the course's own date)
CREATE OR REPLACE FUNCTION public._opens_for_start(p_section uuid, p_start date)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course   uuid;
  v_release  timestamptz;
  v_order    integer;
  v_start_ts timestamptz;
  v_index    integer;
BEGIN
  SELECT s.course_id, s.release_at, COALESCE(s.order_index, 0)
    INTO v_course, v_release, v_order
    FROM sections s WHERE s.id = p_section;
  IF v_course IS NULL THEN RETURN NULL; END IF;
  -- 1. No batch start: the course's own dates
  IF p_start IS NULL THEN RETURN v_release; END IF;

  v_start_ts := (p_start::timestamp AT TIME ZONE 'UTC');
  -- 2. The course has a timetable: keep its spacing, measured from the batch start
  IF EXISTS (SELECT 1 FROM sections x WHERE x.course_id = v_course AND x.release_at IS NOT NULL) THEN
    IF v_release IS NULL THEN RETURN v_start_ts; END IF;
    RETURN v_start_ts + (v_release - public._course_anchor(v_course));
  END IF;
  -- 3. No timetable: one week at a time from the batch start
  SELECT count(*) INTO v_index FROM sections x
   WHERE x.course_id = v_course
     AND (COALESCE(x.order_index, 0) < v_order OR (COALESCE(x.order_index, 0) = v_order AND x.id < p_section));
  RETURN v_start_ts + v_index * interval '7 days';
END;
$$;

-- When a section opens for a user (NULL = open now). See docs/batches.md §5.2.
CREATE OR REPLACE FUNCTION public._section_opens_at(p_section uuid, p_user uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._opens_for_start(
    p_section,
    (SELECT b.start_date FROM sections s
       JOIN batch_students bs ON bs.course_id = s.course_id AND bs.user_id = p_user
       JOIN course_batches b ON b.id = bs.batch_id
      WHERE s.id = p_section)
  );
$$;

-- A batch has finished a week after its last week opened
CREATE OR REPLACE FUNCTION public._batch_finished(p_batch uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.start_date IS NOT NULL
     AND COALESCE(
           (SELECT max(public._opens_for_start(s.id, b.start_date)) FROM sections s WHERE s.course_id = b.course_id),
           (b.start_date::timestamp AT TIME ZONE 'UTC')
         ) + interval '7 days' <= now()
    FROM course_batches b WHERE b.id = p_batch;
$$;

-- Same parameter names as the live functions (CREATE OR REPLACE cannot rename them)
CREATE OR REPLACE FUNCTION public.section_is_released(p_section_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_opens timestamptz;
BEGIN
  v_opens := public._section_opens_at(p_section_id, auth.uid());
  RETURN v_opens IS NULL OR v_opens <= now();
END;
$$;

CREATE OR REPLACE FUNCTION public.lesson_is_released(p_lesson_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_section uuid;
BEGIN
  SELECT section_id INTO v_section FROM lessons WHERE id = p_lesson_id;
  IF v_section IS NULL THEN RETURN true; END IF;
  RETURN public.section_is_released(v_section);
END;
$$;

CREATE OR REPLACE FUNCTION public._assignment_due_at(p_assignment uuid, p_user uuid)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course uuid;
  v_due    timestamptz;
  v_start  date;
  v_anchor timestamptz;
BEGIN
  SELECT a.course_id, a.due_date INTO v_course, v_due FROM assignments a WHERE a.id = p_assignment;
  IF v_due IS NULL THEN RETURN NULL; END IF;
  SELECT b.start_date INTO v_start
    FROM batch_students bs JOIN course_batches b ON b.id = bs.batch_id
   WHERE bs.course_id = v_course AND bs.user_id = p_user;
  IF v_start IS NULL THEN RETURN v_due; END IF;
  v_anchor := public._course_anchor(v_course);
  IF v_anchor IS NULL THEN RETURN v_due; END IF;
  RETURN (v_start::timestamp AT TIME ZONE 'UTC') + (v_due - v_anchor);
END;
$$;

-- The caller's batch and dates for one course (staff get the course's own dates)
CREATE OR REPLACE FUNCTION public.my_course_schedule(p_course uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_staff boolean;
  v_for   uuid;
  v_batch jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  v_staff := can_manage_course(p_course) OR teaches_in_course(p_course) OR can_manage_batches(p_course);
  -- Dates are worked out for the caller, or for nobody (course dates) when staff
  v_for := CASE WHEN v_staff THEN NULL ELSE v_uid END;
  IF v_for IS NOT NULL THEN
    SELECT jsonb_build_object('id', b.id, 'name', b.name, 'start_date', b.start_date)
      INTO v_batch
      FROM batch_students bs JOIN course_batches b ON b.id = bs.batch_id
     WHERE bs.course_id = p_course AND bs.user_id = v_for;
  END IF;
  RETURN jsonb_build_object(
    'batch', v_batch,
    'sections', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'opens_at', public._section_opens_at(s.id, v_for))
                       ORDER BY s.order_index, s.id)
      FROM sections s WHERE s.course_id = p_course), '[]'::jsonb),
    'assignments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', a.id, 'due_at', public._assignment_due_at(a.id, v_for)))
      FROM assignments a
      WHERE a.course_id = p_course AND COALESCE(a.is_published, false)
        AND (v_staff OR (has_course_access(p_course, v_uid) AND public._assignment_visible(a.id, v_uid)))), '[]'::jsonb)
  );
END;
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. Automatic placement
-- ════════════════════════════════════════════════════════════════════════════
-- Internal: puts a student with access into a batch, or leaves them waiting (NULL)
CREATE OR REPLACE FUNCTION public._place_in_batch(p_course uuid, p_user uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch uuid;
BEGIN
  IF p_course IS NULL OR p_user IS NULL THEN RETURN NULL; END IF;
  -- Staff never take places
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'student') THEN RETURN NULL; END IF;
  IF NOT public._has_access(p_course, p_user) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM course_batches WHERE course_id = p_course) THEN RETURN NULL; END IF;

  -- One placement at a time per course, so a batch's size is never exceeded
  PERFORM pg_advisory_xact_lock(hashtext('batch:' || p_course::text));

  SELECT batch_id INTO v_batch FROM batch_students WHERE course_id = p_course AND user_id = p_user;
  IF v_batch IS NOT NULL THEN RETURN v_batch; END IF;

  SELECT b.id INTO v_batch
    FROM course_batches b
    LEFT JOIN LATERAL (SELECT count(*) AS n FROM batch_students bs WHERE bs.batch_id = b.id) m ON true
   WHERE b.course_id = p_course
     AND b.is_open
     AND (b.capacity IS NULL OR m.n < b.capacity)
     AND NOT COALESCE(public._batch_finished(b.id), false)
   ORDER BY (b.start_date IS NOT NULL AND b.start_date < current_date),  -- not started yet first
            m.n,                                                          -- fewest students
            random()
   LIMIT 1;
  IF v_batch IS NULL THEN RETURN NULL; END IF;

  INSERT INTO batch_students (course_id, user_id, batch_id, assigned_by)
  VALUES (p_course, p_user, v_batch, NULL);
  RETURN v_batch;
END;
$$;

-- Enrolment changes: place students who gain access; free the place when access ends.
-- A failure here must never block an enrolment or a payment, so errors become warnings.
CREATE OR REPLACE FUNCTION public._batch_on_course_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      IF NOT public._has_access(OLD.course_id, OLD.user_id) THEN
        DELETE FROM batch_students WHERE course_id = OLD.course_id AND user_id = OLD.user_id;
      END IF;
    ELSIF NEW.payment_status IN ('not_required', 'completed') THEN
      PERFORM public._place_in_batch(NEW.course_id, NEW.user_id);
    ELSIF TG_OP = 'UPDATE' AND NOT public._has_access(NEW.course_id, NEW.user_id) THEN
      DELETE FROM batch_students WHERE course_id = NEW.course_id AND user_id = NEW.user_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'batch placement skipped: %', SQLERRM;
  END;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_batch_course_enrollments ON course_enrollments;
CREATE TRIGGER trg_batch_course_enrollments
  AFTER INSERT OR UPDATE OF payment_status OR DELETE ON course_enrollments
  FOR EACH ROW EXECUTE FUNCTION public._batch_on_course_enrollment();

CREATE OR REPLACE FUNCTION public._batch_on_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      IF NOT public._has_access(OLD.course_id, OLD.student_id) THEN
        DELETE FROM batch_students WHERE course_id = OLD.course_id AND user_id = OLD.student_id;
      END IF;
    ELSE
      PERFORM public._place_in_batch(NEW.course_id, NEW.student_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'batch placement skipped: %', SQLERRM;
  END;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_batch_enrollments ON enrollments;
CREATE TRIGGER trg_batch_enrollments
  AFTER INSERT OR DELETE ON enrollments
  FOR EACH ROW EXECUTE FUNCTION public._batch_on_enrollment();

-- ════════════════════════════════════════════════════════════════════════════
-- 6. Functions the app calls
-- ════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.save_batch(
  p_course uuid, p_batch_id uuid, p_name text, p_start_date date, p_capacity integer,
  p_is_open boolean, p_teacher_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id       uuid;
  v_org      uuid;
  v_teachers uuid[] := COALESCE(p_teacher_ids, '{}'::uuid[]);
BEGIN
  IF NOT can_manage_batches(p_course) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'Give the batch a name.'; END IF;
  IF length(btrim(p_name)) > 80 THEN RAISE EXCEPTION 'Keep the batch name under 80 characters.'; END IF;
  IF p_capacity IS NOT NULL AND p_capacity < 1 THEN RAISE EXCEPTION 'The batch size must be at least 1.'; END IF;
  SELECT org_id INTO v_org FROM courses WHERE id = p_course;
  IF NOT FOUND THEN RAISE EXCEPTION 'Course not found'; END IF;

  -- Newly added teachers must be active teachers (of the organisation, for an org course);
  -- teachers already on the batch may stay even if they have since been deactivated
  IF EXISTS (
    SELECT 1 FROM unnest(v_teachers) t(id)
    WHERE NOT EXISTS (SELECT 1 FROM batch_teachers bt WHERE bt.batch_id = p_batch_id AND bt.teacher_id = t.id)
      AND (NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = t.id AND p.role = 'teacher' AND COALESCE(p.is_active, true))
           OR (v_org IS NOT NULL AND NOT EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = v_org AND om.user_id = t.id)))
  ) THEN
    RAISE EXCEPTION 'Choose active teachers%.', CASE WHEN v_org IS NOT NULL THEN ' from this organisation' ELSE '' END;
  END IF;

  BEGIN
    IF p_batch_id IS NULL THEN
      INSERT INTO course_batches (course_id, name, start_date, capacity, is_open, created_by)
      VALUES (p_course, btrim(p_name), p_start_date, p_capacity, COALESCE(p_is_open, true), auth.uid())
      RETURNING id INTO v_id;
    ELSE
      UPDATE course_batches
         SET name = btrim(p_name), start_date = p_start_date, capacity = p_capacity, is_open = COALESCE(p_is_open, true)
       WHERE id = p_batch_id AND course_id = p_course
      RETURNING id INTO v_id;
      IF v_id IS NULL THEN RAISE EXCEPTION 'Batch not found'; END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This course already has a batch called "%".', btrim(p_name);
  END;

  DELETE FROM batch_teachers WHERE batch_id = v_id AND NOT (teacher_id = ANY (v_teachers));
  INSERT INTO batch_teachers (batch_id, teacher_id)
  SELECT v_id, t FROM unnest(v_teachers) t ON CONFLICT DO NOTHING;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_batch(p_batch uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course uuid := public.batch_course(p_batch);
BEGIN
  IF v_course IS NULL OR NOT can_manage_batches(v_course) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  DELETE FROM course_batches WHERE id = p_batch;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_student_batch(p_course uuid, p_user uuid, p_batch uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT can_manage_batches(p_course) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_batch IS NULL OR public.batch_course(p_batch) IS DISTINCT FROM p_course THEN
    RAISE EXCEPTION 'Choose a batch of this course.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'student')
     OR NOT public._has_access(p_course, p_user) THEN
    RAISE EXCEPTION 'Only students enrolled in this course can be placed in a batch.';
  END IF;
  INSERT INTO batch_students (course_id, user_id, batch_id, assigned_by)
  VALUES (p_course, p_user, p_batch, auth.uid())
  ON CONFLICT (course_id, user_id)
  DO UPDATE SET batch_id = EXCLUDED.batch_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now();
END;
$$;

-- Enrolled students of a course (with access), as one list both enrolment tables feed
CREATE OR REPLACE FUNCTION public._course_students(p_course uuid)
RETURNS TABLE (user_id uuid, full_name text, email text, enrolled_at timestamptz, progress_percent integer, batch_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.full_name::text, p.email::text,
         COALESCE(ce.enrolled_at, e.enrolled_at),
         COALESCE(ce.progress_percent, e.progress_percent, 0)::integer,
         bs.batch_id
    FROM profiles p
    LEFT JOIN course_enrollments ce
           ON ce.course_id = p_course AND ce.user_id = p.id AND ce.payment_status IN ('not_required', 'completed')
    LEFT JOIN enrollments e ON e.course_id = p_course AND e.student_id = p.id
    LEFT JOIN batch_students bs ON bs.course_id = p_course AND bs.user_id = p.id
   WHERE p.role = 'student' AND (ce.id IS NOT NULL OR e.id IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.place_waiting_students(p_course uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r   record;
  v_n integer := 0;
BEGIN
  IF NOT can_manage_batches(p_course) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  FOR r IN SELECT s.user_id FROM public._course_students(p_course) s WHERE s.batch_id IS NULL ORDER BY s.enrolled_at LOOP
    IF public._place_in_batch(p_course, r.user_id) IS NOT NULL THEN v_n := v_n + 1; END IF;
  END LOOP;
  RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_course_batches(p_course uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mgr     boolean := can_manage_batches(p_course);
  v_all     boolean;
  v_teacher boolean := teaches_in_course(p_course);
  v_org     uuid;
BEGIN
  v_all := v_mgr OR can_manage_course(p_course);
  IF auth.uid() IS NULL OR NOT (v_all OR v_teacher) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT org_id INTO v_org FROM courses WHERE id = p_course;

  RETURN jsonb_build_object(
    'can_manage', v_mgr,
    'batches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.name, 'start_date', b.start_date, 'capacity', b.capacity,
               'is_open', b.is_open,
               'member_count', (SELECT count(*) FROM batch_students bs WHERE bs.batch_id = b.id),
               'teachers', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email,
                                                     'is_active', COALESCE(p.is_active, true) AND p.role = 'teacher')
                                  ORDER BY p.full_name)
                 FROM batch_teachers bt JOIN profiles p ON p.id = bt.teacher_id
                 WHERE bt.batch_id = b.id), '[]'::jsonb))
             ORDER BY b.start_date NULLS LAST, b.name)
      FROM course_batches b
      WHERE b.course_id = p_course AND (v_all OR public.teaches_batch(b.id))), '[]'::jsonb),
    'students', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', s.user_id, 'full_name', s.full_name, 'email', s.email, 'batch_id', s.batch_id,
               'enrolled_at', s.enrolled_at, 'progress_percent', s.progress_percent)
             ORDER BY s.full_name)
      FROM public._course_students(p_course) s
      WHERE v_all OR (s.batch_id IS NOT NULL AND public.teaches_batch(s.batch_id))), '[]'::jsonb),
    'waiting_count', CASE WHEN v_all
      THEN (SELECT count(*) FROM public._course_students(p_course) s WHERE s.batch_id IS NULL) ELSE 0 END,
    'teacher_choices', CASE WHEN v_mgr THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email) ORDER BY p.full_name)
      FROM profiles p
      WHERE p.role = 'teacher' AND COALESCE(p.is_active, true)
        AND (v_org IS NULL OR EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = v_org AND om.user_id = p.id))
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.my_teaching_batches()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', b.id, 'name', b.name, 'start_date', b.start_date, 'capacity', b.capacity,
           'is_open', b.is_open, 'course_id', c.id, 'course_title', c.title,
           'member_count', (SELECT count(*) FROM batch_students bs WHERE bs.batch_id = b.id))
         ORDER BY c.title, b.start_date NULLS LAST, b.name), '[]'::jsonb)
    FROM course_batches b
    JOIN courses c ON c.id = b.course_id
   WHERE public.teaches_batch(b.id);
$$;

-- A batch teacher's own material: they added it, it is batch-only, and every batch on it is theirs
CREATE OR REPLACE FUNCTION public._owns_batch_lesson(p_lesson uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM lessons l
    WHERE l.id = p_lesson AND l.created_by = auth.uid() AND l.batch_limited
      AND EXISTS (SELECT 1 FROM lesson_batches lb WHERE lb.lesson_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM lesson_batches lb WHERE lb.lesson_id = l.id AND NOT public.teaches_batch(lb.batch_id))
  );
$$;

-- Materials limited to batches: batch teachers add them for their own batches
CREATE OR REPLACE FUNCTION public.save_batch_lesson(
  p_lesson uuid, p_course uuid, p_section uuid, p_title text, p_type text, p_content text,
  p_url text, p_batch_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_mgr     boolean := can_manage_course(p_course);
  v_id      uuid;
  v_creator uuid;
  v_order   integer;
  v_url     text := btrim(COALESCE(p_url, ''));
BEGIN
  IF v_uid IS NULL OR NOT (v_mgr OR teaches_in_course(p_course)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM sections WHERE id = p_section AND course_id = p_course) THEN
    RAISE EXCEPTION 'Choose a week of this course.';
  END IF;
  IF p_title IS NULL OR length(btrim(p_title)) = 0 THEN RAISE EXCEPTION 'Give the material a title.'; END IF;
  IF p_type IS NULL OR p_type NOT IN ('text', 'video', 'link') THEN RAISE EXCEPTION 'Choose text, a video link or a web link.'; END IF;
  IF p_type IN ('video', 'link') AND v_url !~* '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'Add a link that starts with https://';
  END IF;
  IF COALESCE(cardinality(p_batch_ids), 0) = 0 THEN RAISE EXCEPTION 'Choose at least one batch.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_batch_ids) b(id) WHERE public.batch_course(b.id) IS DISTINCT FROM p_course) THEN
    RAISE EXCEPTION 'Choose batches of this course.';
  END IF;
  IF NOT v_mgr AND EXISTS (SELECT 1 FROM unnest(p_batch_ids) b(id) WHERE NOT public.teaches_batch(b.id)) THEN
    RAISE EXCEPTION 'You can only add materials for batches you teach.';
  END IF;

  IF p_lesson IS NULL THEN
    SELECT COALESCE(max(order_index), -1) + 1 INTO v_order FROM lessons WHERE section_id = p_section;
    INSERT INTO lessons (section_id, course_id, title, type, lesson_type, content, url, video_url,
                         order_index, is_preview, is_required, batch_limited, created_by)
    VALUES (p_section, p_course, btrim(p_title), p_type, p_type, COALESCE(p_content, ''),
            CASE WHEN p_type = 'text' THEN '' ELSE v_url END,
            CASE WHEN p_type = 'video' THEN v_url ELSE '' END,
            v_order, false, false, true, v_uid)
    RETURNING id INTO v_id;
    INSERT INTO lesson_batches (lesson_id, batch_id) SELECT v_id, b FROM unnest(p_batch_ids) b ON CONFLICT DO NOTHING;
    RETURN v_id;
  END IF;

  SELECT created_by INTO v_creator FROM lessons WHERE id = p_lesson AND course_id = p_course;
  IF NOT FOUND THEN RAISE EXCEPTION 'Material not found'; END IF;
  IF NOT v_mgr AND NOT public._owns_batch_lesson(p_lesson) THEN
    RAISE EXCEPTION 'You can only change materials you added for your own batches.';
  END IF;
  UPDATE lessons
     SET section_id = p_section, title = btrim(p_title), type = p_type, lesson_type = p_type,
         content = COALESCE(p_content, ''),
         url = CASE WHEN p_type = 'text' THEN '' ELSE v_url END,
         video_url = CASE WHEN p_type = 'video' THEN v_url ELSE '' END
   WHERE id = p_lesson;
  DELETE FROM lesson_batches WHERE lesson_id = p_lesson;
  INSERT INTO lesson_batches (lesson_id, batch_id) SELECT p_lesson, b FROM unnest(p_batch_ids) b ON CONFLICT DO NOTHING;
  RETURN p_lesson;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_batch_lesson(p_lesson uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course  uuid;
  v_creator uuid;
  v_limited boolean;
BEGIN
  SELECT course_id, created_by, batch_limited INTO v_course, v_creator, v_limited FROM lessons WHERE id = p_lesson;
  IF v_course IS NULL THEN RAISE EXCEPTION 'Material not found'; END IF;
  IF NOT (can_manage_course(v_course) OR public._owns_batch_lesson(p_lesson)) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  DELETE FROM lessons WHERE id = p_lesson;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_content_batches(p_kind text, p_id uuid, p_limited boolean, p_batch_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course uuid;
  v_ids    uuid[] := COALESCE(p_batch_ids, '{}'::uuid[]);
BEGIN
  IF p_kind = 'lesson' THEN
    SELECT course_id INTO v_course FROM lessons WHERE id = p_id;
  ELSIF p_kind = 'assignment' THEN
    SELECT course_id INTO v_course FROM assignments WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'Unknown kind';
  END IF;
  IF v_course IS NULL OR NOT can_manage_course(v_course) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_ids) b(id) WHERE public.batch_course(b.id) IS DISTINCT FROM v_course) THEN
    RAISE EXCEPTION 'Choose batches of this course.';
  END IF;
  IF p_kind = 'lesson' THEN
    UPDATE lessons SET batch_limited = COALESCE(p_limited, false) WHERE id = p_id;
    DELETE FROM lesson_batches WHERE lesson_id = p_id;
    IF COALESCE(p_limited, false) THEN
      INSERT INTO lesson_batches (lesson_id, batch_id) SELECT p_id, b FROM unnest(v_ids) b ON CONFLICT DO NOTHING;
    END IF;
  ELSE
    UPDATE assignments SET batch_limited = COALESCE(p_limited, false) WHERE id = p_id;
    DELETE FROM assignment_batches WHERE assignment_id = p_id;
    IF COALESCE(p_limited, false) THEN
      INSERT INTO assignment_batches (assignment_id, batch_id) SELECT p_id, b FROM unnest(v_ids) b ON CONFLICT DO NOTHING;
    END IF;
  END IF;
END;
$$;

-- The public course page's curriculum: titles only, published courses only
CREATE OR REPLACE FUNCTION public.course_outline(p_course uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM courses WHERE id = p_course AND is_published = true AND COALESCE(is_archived, false) = false)
      THEN '[]'::jsonb
    ELSE COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', s.id, 'title', s.title, 'order_index', s.order_index,
               'lessons', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                          'id', l.id, 'title', l.title, 'type', l.type, 'duration_minutes', l.duration_minutes,
                          'is_preview', l.is_preview, 'order_index', l.order_index)
                        ORDER BY l.order_index, l.created_at)
                 FROM lessons l WHERE l.section_id = s.id AND NOT l.batch_limited), '[]'::jsonb))
             ORDER BY s.order_index, s.id)
      FROM sections s WHERE s.course_id = p_course), '[]'::jsonb)
  END;
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. Policies on the new tables
-- ════════════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Batch staff and members view batches" ON course_batches;
CREATE POLICY "Batch staff and members view batches"
  ON course_batches FOR SELECT TO authenticated
  USING (can_manage_batches(course_id) OR can_manage_course(course_id) OR teaches_batch(id) OR my_batch_id(course_id) = id);
DROP POLICY IF EXISTS "Batch managers manage batches" ON course_batches;
CREATE POLICY "Batch managers manage batches"
  ON course_batches FOR ALL TO authenticated
  USING (can_manage_batches(course_id)) WITH CHECK (can_manage_batches(course_id));

DROP POLICY IF EXISTS "Batch staff view batch teachers" ON batch_teachers;
CREATE POLICY "Batch staff view batch teachers"
  ON batch_teachers FOR SELECT TO authenticated
  USING (can_manage_batches(batch_course(batch_id)) OR can_manage_course(batch_course(batch_id)) OR teacher_id = auth.uid());
DROP POLICY IF EXISTS "Batch managers manage batch teachers" ON batch_teachers;
CREATE POLICY "Batch managers manage batch teachers"
  ON batch_teachers FOR ALL TO authenticated
  USING (can_manage_batches(batch_course(batch_id))) WITH CHECK (can_manage_batches(batch_course(batch_id)));

DROP POLICY IF EXISTS "Batch staff and the student view placements" ON batch_students;
CREATE POLICY "Batch staff and the student view placements"
  ON batch_students FOR SELECT TO authenticated
  USING (can_manage_batches(course_id) OR can_manage_course(course_id) OR teaches_batch(batch_id) OR user_id = auth.uid());
DROP POLICY IF EXISTS "Batch managers manage placements" ON batch_students;
CREATE POLICY "Batch managers manage placements"
  ON batch_students FOR ALL TO authenticated
  USING (can_manage_batches(course_id)) WITH CHECK (can_manage_batches(course_id));

DROP POLICY IF EXISTS "Course staff view lesson batches" ON lesson_batches;
CREATE POLICY "Course staff view lesson batches"
  ON lesson_batches FOR SELECT TO authenticated
  USING (can_manage_course(batch_course(batch_id)) OR can_manage_batches(batch_course(batch_id)) OR teaches_batch(batch_id));
DROP POLICY IF EXISTS "Course managers set lesson batches" ON lesson_batches;
CREATE POLICY "Course managers set lesson batches"
  ON lesson_batches FOR ALL TO authenticated
  USING (can_manage_course(batch_course(batch_id))) WITH CHECK (can_manage_course(batch_course(batch_id)));

DROP POLICY IF EXISTS "Course staff view assignment batches" ON assignment_batches;
CREATE POLICY "Course staff view assignment batches"
  ON assignment_batches FOR SELECT TO authenticated
  USING (can_manage_course(batch_course(batch_id)) OR can_manage_batches(batch_course(batch_id)) OR teaches_batch(batch_id));
DROP POLICY IF EXISTS "Course managers set assignment batches" ON assignment_batches;
CREATE POLICY "Course managers set assignment batches"
  ON assignment_batches FOR ALL TO authenticated
  USING (can_manage_course(batch_course(batch_id))) WITH CHECK (can_manage_course(batch_course(batch_id)));

-- ════════════════════════════════════════════════════════════════════════════
-- 8. Content: batch timetable, batch-only content, batch teachers' staff view
-- ════════════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Enrolled students can view course lessons" ON lessons;
CREATE POLICY "Enrolled students can view course lessons"
  ON lessons FOR SELECT TO authenticated
  USING (
    can_manage_course(course_id)
    OR teaches_in_course(course_id)
    OR (has_course_access(course_id) AND section_is_released(section_id) AND lesson_visible_to_me(id))
  );

DROP POLICY IF EXISTS "Students can read documents for enrolled courses" ON lesson_documents;
CREATE POLICY "Students can read documents for enrolled courses"
  ON lesson_documents FOR SELECT TO authenticated
  USING (
    teaches_in_course(lesson_documents.course_id)
    OR (has_course_access(lesson_documents.course_id)
        AND lesson_is_released(lesson_documents.lesson_id)
        AND lesson_visible_to_me(lesson_documents.lesson_id))
  );

DROP POLICY IF EXISTS "Students read boards of lessons they can open" ON lesson_boards;
CREATE POLICY "Students read boards of lessons they can open"
  ON lesson_boards FOR SELECT TO authenticated
  USING (
    teaches_in_course(course_id)
    OR (has_course_access(course_id) AND lesson_is_released(lesson_id) AND lesson_visible_to_me(lesson_id))
  );

DROP POLICY IF EXISTS "Students can read activities for enrolled courses" ON lesson_activities;
CREATE POLICY "Students can read activities for enrolled courses"
  ON lesson_activities FOR SELECT TO authenticated
  USING (
    teaches_in_course(lesson_activities.course_id)
    OR (has_course_access(lesson_activities.course_id)
        AND lesson_is_released(lesson_activities.lesson_id)
        AND lesson_visible_to_me(lesson_activities.lesson_id))
    OR EXISTS (
      SELECT 1 FROM courses c
      WHERE c.id = lesson_activities.course_id
        AND (c.teacher_id = auth.uid() OR get_my_role() = 'admin')
    )
  );

DROP POLICY IF EXISTS "Enrolled students can view published assignments" ON assignments;
CREATE POLICY "Enrolled students can view published assignments"
  ON assignments FOR SELECT TO authenticated
  USING (
    is_published = true
    AND (
      teaches_in_course(course_id)
      OR (has_course_access(course_id)
          AND (section_id IS NULL OR section_is_released(section_id))
          AND assignment_visible_to_me(id))
    )
  );

-- Batch teachers can open the course and its weeks, published or not
DROP POLICY IF EXISTS "Batch teachers view their courses" ON courses;
CREATE POLICY "Batch teachers view their courses"
  ON courses FOR SELECT TO authenticated USING (teaches_in_course(id));
DROP POLICY IF EXISTS "Batch teachers view course weeks" ON sections;
CREATE POLICY "Batch teachers view course weeks"
  ON sections FOR SELECT TO authenticated USING (teaches_in_course(course_id));

DROP POLICY IF EXISTS "Batch teachers read teacher guides" ON lesson_teacher_guides;
CREATE POLICY "Batch teachers read teacher guides"
  ON lesson_teacher_guides FOR SELECT TO authenticated USING (teaches_in_course(course_id));
DROP POLICY IF EXISTS "Batch teachers read assignment answers" ON assignment_private;
CREATE POLICY "Batch teachers read assignment answers"
  ON assignment_private FOR SELECT TO authenticated USING (teaches_in_course(course_id));

-- ════════════════════════════════════════════════════════════════════════════
-- 9. Batch teachers: their students' enrolments and submissions (grading only)
-- ════════════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Batch teachers view their students' enrolments" ON course_enrollments;
CREATE POLICY "Batch teachers view their students' enrolments"
  ON course_enrollments FOR SELECT TO authenticated
  USING (teaches_student(course_id, user_id));

DROP POLICY IF EXISTS "Batch teachers view their students' submissions" ON assignment_submissions;
CREATE POLICY "Batch teachers view their students' submissions"
  ON assignment_submissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM assignments a
                 WHERE a.id = assignment_submissions.assignment_id
                   AND teaches_student(a.course_id, assignment_submissions.student_id)));
DROP POLICY IF EXISTS "Batch teachers grade their students' submissions" ON assignment_submissions;
CREATE POLICY "Batch teachers grade their students' submissions"
  ON assignment_submissions FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM assignments a
                 WHERE a.id = assignment_submissions.assignment_id
                   AND teaches_student(a.course_id, assignment_submissions.student_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM assignments a
                      WHERE a.id = assignment_submissions.assignment_id
                        AND teaches_student(a.course_id, assignment_submissions.student_id)));

-- Course staff grade freely; batch teachers may change only the grading columns; students none
CREATE OR REPLACE FUNCTION public.guard_submission_grading()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course   uuid;
  v_grade    integer;
  v_feedback text;
  v_scores   jsonb;
  v_graded   timestamptz;
  v_status   text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Nobody moves a submission to another student or assignment
    NEW.student_id := OLD.student_id;
    NEW.assignment_id := OLD.assignment_id;
  END IF;
  SELECT a.course_id INTO v_course FROM assignments a WHERE a.id = NEW.assignment_id;
  IF can_manage_course(v_course) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND auth.uid() <> OLD.student_id AND teaches_student(v_course, OLD.student_id) THEN
    v_grade := NEW.grade; v_feedback := NEW.feedback; v_scores := NEW.rubric_scores;
    v_graded := NEW.graded_at; v_status := NEW.status;
    NEW := OLD;
    NEW.grade := v_grade; NEW.feedback := v_feedback; NEW.rubric_scores := v_scores;
    NEW.graded_at := v_graded; NEW.status := v_status;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.grade := NULL; NEW.graded_at := NULL; NEW.feedback := ''; NEW.rubric_scores := '{}'::jsonb;
  ELSE
    NEW.grade := OLD.grade; NEW.graded_at := OLD.graded_at; NEW.feedback := OLD.feedback; NEW.rubric_scores := OLD.rubric_scores;
  END IF;
  RETURN NEW;
END;
$$;

-- Certificates: only the lessons this student can see count as required
CREATE OR REPLACE FUNCTION public.can_self_issue_certificate(p_course uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND has_course_access(p_course, auth.uid())
    -- every required lesson this student can see, completed
    AND NOT EXISTS (
      SELECT 1 FROM lessons l
      WHERE l.course_id = p_course AND COALESCE(l.is_required, true)
        AND public._lesson_visible(l.id, auth.uid())
        AND NOT EXISTS (
          SELECT 1 FROM lesson_progress lp
          WHERE lp.lesson_id = l.id
            AND auth.uid() IN (lp.student_id, lp.user_id)
            AND (lp.is_completed = true OR lp.status = 'completed')
        )
    )
    -- every required, published quiz passed
    AND NOT EXISTS (
      SELECT 1 FROM quizzes q
      WHERE q.course_id = p_course AND q.is_required AND q.is_published
        AND NOT EXISTS (
          SELECT 1 FROM quiz_attempts a
          WHERE a.quiz_id = q.id AND auth.uid() IN (a.student_id, a.user_id) AND a.passed
        )
    )
    -- every published exam finalised by the teacher
    AND NOT EXISTS (
      SELECT 1 FROM exams e
      WHERE e.course_id = p_course AND e.is_published
        AND NOT EXISTS (
          SELECT 1 FROM exam_submissions s
          WHERE s.exam_id = e.id AND s.student_id = auth.uid() AND s.status = 'finalised'
        )
    );
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 10. Early permissive policies that would bypass all of the above (OR-ed with the rest)
-- ════════════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "lessons_select" ON lessons;
DROP POLICY IF EXISTS "lessons_insert" ON lessons;
DROP POLICY IF EXISTS "assignments_insert" ON assignments;
DROP POLICY IF EXISTS "assignments_update" ON assignments;
DROP POLICY IF EXISTS "assignments_delete" ON assignments;
DROP POLICY IF EXISTS "submissions_insert" ON assignment_submissions;
DROP POLICY IF EXISTS "enrollments_insert" ON enrollments;
DROP POLICY IF EXISTS "enrollments_update" ON enrollments;
DROP POLICY IF EXISTS "lessons_update" ON lessons;
DROP POLICY IF EXISTS "lessons_delete" ON lessons;
DROP POLICY IF EXISTS "assignments_select" ON assignments;
DROP POLICY IF EXISTS "submissions_select" ON assignment_submissions;
DROP POLICY IF EXISTS "submissions_update" ON assignment_submissions;
DROP POLICY IF EXISTS "enrollments_delete" ON enrollments;
DROP POLICY IF EXISTS "Students can self-enroll in free courses" ON course_enrollments;

-- A legacy enrolment never changes student or course (a student could swap a free enrolment for
-- a paid course through "System can update enrollment progress")
CREATE OR REPLACE FUNCTION public.guard_legacy_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND COALESCE(get_my_role(), '') NOT IN ('admin', 'co_admin') THEN
    NEW.student_id := OLD.student_id;
    NEW.course_id := OLD.course_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_legacy_enrollment ON enrollments;
CREATE TRIGGER trg_guard_legacy_enrollment BEFORE UPDATE ON enrollments
  FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_enrollment();

-- Flashcards of a lesson follow the lesson's timetable and batch limit
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'flashcards' AND column_name = 'lesson_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'flashcards' AND column_name = 'course_id')
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'flashcards' AND policyname = 'Students can read flashcards for enrolled courses') THEN
    DROP POLICY "Students can read flashcards for enrolled courses" ON flashcards;
    CREATE POLICY "Students can read flashcards for enrolled courses"
      ON flashcards FOR SELECT TO authenticated
      USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('teacher', 'admin'))
        OR (
          EXISTS (SELECT 1 FROM course_enrollments
                  WHERE user_id = auth.uid() AND course_id = flashcards.course_id
                    AND payment_status IN ('not_required', 'completed'))
          AND (flashcards.lesson_id IS NULL
               OR (lesson_is_released(flashcards.lesson_id) AND lesson_visible_to_me(flashcards.lesson_id)))
        )
      );
  END IF;
END $$;

-- The course's own staff can still remove legacy enrolments (any teacher could before)
DROP POLICY IF EXISTS "Course managers remove enrolments" ON enrollments;
CREATE POLICY "Course managers remove enrolments"
  ON enrollments FOR DELETE TO authenticated USING (can_manage_course(course_id));

-- ════════════════════════════════════════════════════════════════════════════
-- 11. Who may call what
-- ════════════════════════════════════════════════════════════════════════════
-- Internal: take any user id, or change data without checks
REVOKE EXECUTE ON FUNCTION public._batch_of(uuid, uuid)            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._has_access(uuid, uuid)          FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._lesson_visible(uuid, uuid)      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._assignment_visible(uuid, uuid)  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._course_anchor(uuid)             FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._section_opens_at(uuid, uuid)    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._assignment_due_at(uuid, uuid)   FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._place_in_batch(uuid, uuid)      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._course_students(uuid)           FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._opens_for_start(uuid, date)      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._batch_finished(uuid)            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._owns_batch_lesson(uuid)         FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public._batch_of(uuid, uuid), public._has_access(uuid, uuid),
                           public._lesson_visible(uuid, uuid), public._assignment_visible(uuid, uuid),
                           public._course_anchor(uuid), public._section_opens_at(uuid, uuid),
                           public._assignment_due_at(uuid, uuid), public._place_in_batch(uuid, uuid),
                           public._course_students(uuid), public._opens_for_start(uuid, date),
                           public._batch_finished(uuid), public._owns_batch_lesson(uuid)
  TO service_role;

-- Used in policies (so signed-in users need them) or called by the app
REVOKE EXECUTE ON FUNCTION public.batch_course(uuid), public.can_manage_batches(uuid), public.teaches_batch(uuid),
                           public.teaches_in_course(uuid), public.teaches_student(uuid, uuid), public.my_batch_id(uuid),
                           public.lesson_visible_to_me(uuid), public.assignment_visible_to_me(uuid),
                           public.my_course_schedule(uuid), public.save_batch(uuid, uuid, text, date, integer, boolean, uuid[]),
                           public.delete_batch(uuid), public.set_student_batch(uuid, uuid, uuid),
                           public.place_waiting_students(uuid), public.get_course_batches(uuid), public.my_teaching_batches(),
                           public.save_batch_lesson(uuid, uuid, uuid, text, text, text, text, uuid[]),
                           public.delete_batch_lesson(uuid), public.set_content_batches(text, uuid, boolean, uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_course(uuid), public.can_manage_batches(uuid), public.teaches_batch(uuid),
                          public.teaches_in_course(uuid), public.teaches_student(uuid, uuid), public.my_batch_id(uuid),
                          public.lesson_visible_to_me(uuid), public.assignment_visible_to_me(uuid),
                          public.my_course_schedule(uuid), public.save_batch(uuid, uuid, text, date, integer, boolean, uuid[]),
                          public.delete_batch(uuid), public.set_student_batch(uuid, uuid, uuid),
                          public.place_waiting_students(uuid), public.get_course_batches(uuid), public.my_teaching_batches(),
                          public.save_batch_lesson(uuid, uuid, uuid, text, text, text, text, uuid[]),
                          public.delete_batch_lesson(uuid), public.set_content_batches(text, uuid, boolean, uuid[])
  TO authenticated, service_role;

-- Release checks keep their existing grants (anon included: preview-lesson policies may use them)
GRANT EXECUTE ON FUNCTION public.section_is_released(uuid), public.lesson_is_released(uuid)
  TO anon, authenticated, service_role;

-- The public course page reads the curriculum without signing in
GRANT EXECUTE ON FUNCTION public.course_outline(uuid) TO anon, authenticated, service_role;
