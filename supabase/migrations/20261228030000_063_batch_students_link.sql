/*
  # 063: Fix course pages that lost their courses after the batches update

  Update 061 made batch_students point at both courses (course_id) and profiles (user_id),
  with both columns in its primary key. The database API treats a table like that as a
  link between courses and profiles. Courses already link to profiles through teacher_id,
  so every request for "a course with its teacher" became ambiguous and failed with
  PGRST201. That emptied the public catalogue, the home page's featured courses, the course
  preview page, the student course browser, the admin Courses page, and the course title in
  the student player.

  The fix: batch_students.user_id now points at the sign-in account (auth.users) instead of
  the profile. The two ids are the same, deleting a user still removes their batch place
  (deleting the account cascades), and the API no longer sees a second path between
  courses and profiles. The app reads batch places only through database functions, so
  nothing else changes.

  Safe to run more than once.
*/

DO $$
DECLARE
  v_name text;
BEGIN
  -- Drop whatever foreign key on batch_students.user_id points at profiles
  FOR v_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.batch_students'::regclass
      AND con.contype = 'f'
      AND att.attname = 'user_id'
      AND con.confrelid = 'public.profiles'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.batch_students DROP CONSTRAINT %I', v_name);
  END LOOP;

  -- Point it at the sign-in account instead
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.batch_students'::regclass AND conname = 'batch_students_user_id_auth_fkey'
  ) THEN
    ALTER TABLE public.batch_students
      ADD CONSTRAINT batch_students_user_id_auth_fkey
      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
    -- Check existing rows too, unless one belongs to an account that no longer exists
    -- (new rows are always checked either way)
    IF NOT EXISTS (
      SELECT 1 FROM public.batch_students bs
      WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = bs.user_id)
    ) THEN
      ALTER TABLE public.batch_students VALIDATE CONSTRAINT batch_students_user_id_auth_fkey;
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
