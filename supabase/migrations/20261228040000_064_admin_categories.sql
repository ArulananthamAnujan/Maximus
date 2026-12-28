/*
  # 064: Let admins hide and show course categories

  course_categories only had one read rule: "anyone can view active categories". Hiding a
  category makes it inactive, and Postgres refuses an update whose result the person could
  not read, so Admin > Categories > "Active" failed with "new row violates row-level security
  policy". A hidden category would also have vanished from the admin list with no way back.

  Admins can now read every category. Every other page already asks for active categories
  only (is_active = true), so hidden ones stay hidden from teachers, students and visitors.

  Safe to run more than once.
*/

DROP POLICY IF EXISTS "Admins can view all categories" ON course_categories;
CREATE POLICY "Admins can view all categories"
  ON course_categories FOR SELECT
  TO authenticated
  USING ((SELECT get_user_role(auth.uid())) = 'admin');

NOTIFY pgrst, 'reload schema';
