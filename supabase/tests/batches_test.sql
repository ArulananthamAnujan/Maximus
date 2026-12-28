-- Tests for migration 061 (course batches). Run from the repository root on an empty database:
--   psql -d <db> -v ON_ERROR_STOP=1 -f supabase/tests/batches_stub.sql
--   psql -d <db> -f supabase/tests/batches_test.sql   (every line should start with PASS)
\set QUIET on
\pset tuples_only on
\pset format unaligned
-- people
INSERT INTO profiles (id, role, full_name, email) VALUES
 ('a0000000-0000-0000-0000-000000000001','admin','Ada Admin','ada@x'),
 ('c0000000-0000-0000-0000-000000000001','co_admin','Cole Coadmin','cole@x'),
 ('0a000000-0000-0000-0000-000000000001','org_admin','Ora Orgadmin','ora@x'),
 ('70000000-0000-0000-0000-000000000001','teacher','Owen Owner','owen@x'),
 ('71000000-0000-0000-0000-000000000001','teacher','Tara One','tara@x'),
 ('72000000-0000-0000-0000-000000000001','teacher','Theo Two','theo@x'),
 ('73000000-0000-0000-0000-000000000001','teacher','Tess Enrolled','tess@x'),
 ('51000000-0000-0000-0000-000000000001','student','S One','s1@x'),
 ('52000000-0000-0000-0000-000000000001','student','S Two','s2@x'),
 ('53000000-0000-0000-0000-000000000001','student','S Three','s3@x'),
 ('54000000-0000-0000-0000-000000000001','student','S Four','s4@x'),
 ('55000000-0000-0000-0000-000000000001','student','S Five','s5@x');
INSERT INTO org_members VALUES ('0f000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-000000000001','owner'),
                               ('0f000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','teacher');
-- Course K: scheduled weekly from its start date. Course N: org course with no schedule.
INSERT INTO courses (id, title, teacher_id, start_date) VALUES ('d0000000-0000-0000-0000-000000000001','Course K','70000000-0000-0000-0000-000000000001','2027-01-04');
INSERT INTO courses (id, title, teacher_id, org_id) VALUES ('d0000000-0000-0000-0000-000000000002','Course N','70000000-0000-0000-0000-000000000001','0f000000-0000-0000-0000-000000000001');
INSERT INTO sections (id, course_id, title, order_index, release_at) VALUES
 ('e1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','W1',0,'2027-01-04 00:00+00'),
 ('e2000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','W2',1,'2027-01-11 00:00+00'),
 ('e3000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','W3',2,'2027-01-18 00:00+00'),
 ('e4000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','W4',3,NULL),
 ('f1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','N1',0,NULL),
 ('f2000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','N2',1,NULL),
 ('f3000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','N3',2,NULL);
INSERT INTO lessons (id, section_id, course_id, title, is_required) VALUES
 ('11000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','All W1',true),
 ('12000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','Only A W1',true),
 ('13000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','Only B W1',true),
 ('14000000-0000-0000-0000-000000000001','e3000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','All W3',true);
INSERT INTO lesson_documents (lesson_id, course_id, content_html) VALUES ('13000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','B notes');
INSERT INTO assignments (id, course_id, section_id, title, due_date) VALUES
 ('a1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','Lab 1','2027-01-10 23:59+00');

INSERT INTO flashcards (lesson_id, course_id, front, back) VALUES ('13000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','B card','x'), ('11000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','All card','x');
\i supabase/migrations/20261228010000_061_course_batches.sql
CREATE TRIGGER trg_guard_submission_grading BEFORE INSERT OR UPDATE ON assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION public.guard_submission_grading();
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;

\echo '--- 1. Permissions to manage batches'
SET ROLE authenticated;
SELECT set_config('test.uid','51000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Hack', NULL, NULL, true, '{}'); RAISE NOTICE 'FAIL student created a batch';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS student cannot create a batch (%)', SQLERRM; END $$;
SELECT set_config('test.uid','70000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Owner try', NULL, NULL, true, '{}'); RAISE NOTICE 'FAIL owner teacher created a batch';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS course owner (teacher) cannot create a batch (%)', SQLERRM; END $$;
SELECT set_config('test.uid','0a000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN can_manage_batches('d0000000-0000-0000-0000-000000000002') AND NOT can_manage_batches('d0000000-0000-0000-0000-000000000001')
  THEN 'PASS org admin manages only their org''s course' ELSE 'FAIL org admin scope' END;
DO $$ BEGIN PERFORM save_batch('d0000000-0000-0000-0000-000000000002', NULL, 'Org batch', NULL, NULL, true, ARRAY['71000000-0000-0000-0000-000000000001']::uuid[]); RAISE NOTICE 'FAIL non-org teacher accepted';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS org course needs org teachers (%)', SQLERRM; END $$;
SELECT CASE WHEN save_batch('d0000000-0000-0000-0000-000000000002', NULL, 'Org batch', (current_date + 14), NULL, true, ARRAY['72000000-0000-0000-0000-000000000001']::uuid[]) IS NOT NULL
  THEN 'PASS org admin created an org batch with an org teacher' ELSE 'FAIL' END;
SELECT set_config('test.uid','c0000000-0000-0000-0000-000000000001',false);
-- Batch A started 30 days ago (all weeks open), Batch B starts in 30 days, Old finished long ago
SELECT 'created A ' || (save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Batch A', current_date - 20, 2, true, ARRAY['71000000-0000-0000-0000-000000000001']::uuid[]) IS NOT NULL);
SELECT 'created B ' || (save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Batch B', current_date + 30, 2, true, ARRAY['72000000-0000-0000-0000-000000000001']::uuid[]) IS NOT NULL);
SELECT 'created Old ' || (save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Old', current_date - 400, NULL, true, '{}') IS NOT NULL);
DO $$ BEGIN PERFORM save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Batch A', NULL, NULL, true, '{}'); RAISE NOTICE 'FAIL duplicate name';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS duplicate batch name refused (%)', SQLERRM; END $$;
DO $$ BEGIN PERFORM save_batch('d0000000-0000-0000-0000-000000000001', NULL, 'Bad teacher', NULL, NULL, true, ARRAY['51000000-0000-0000-0000-000000000001']::uuid[]); RAISE NOTICE 'FAIL student as teacher';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS a student cannot be a batch teacher (%)', SQLERRM; END $$;
RESET ROLE;

\echo '--- 2. Automatic placement'
-- Batch B has not started, so it fills first (fewest, not-started first); then A; Old never (finished)
INSERT INTO course_enrollments (user_id, course_id, payment_status) VALUES
 ('51000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','not_required'),
 ('52000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','not_required'),
 ('53000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','not_required'),
 ('54000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','completed');
INSERT INTO course_enrollments (user_id, course_id, payment_status) VALUES ('55000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','pending');
INSERT INTO enrollments (student_id, course_id) VALUES ('73000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001');
SELECT CASE WHEN (SELECT count(*) FROM batch_students bs JOIN course_batches b ON b.id=bs.batch_id WHERE b.name='Batch B') = 2
             AND (SELECT count(*) FROM batch_students bs JOIN course_batches b ON b.id=bs.batch_id WHERE b.name='Batch A') = 2
             AND (SELECT count(*) FROM batch_students bs JOIN course_batches b ON b.id=bs.batch_id WHERE b.name='Old') = 0
  THEN 'PASS not-started batch filled first, both to capacity, finished batch skipped' ELSE 'FAIL placement ' || (SELECT string_agg(b.name || '=' || (SELECT count(*) FROM batch_students x WHERE x.batch_id=b.id), ', ') FROM course_batches b) END;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM batch_students WHERE user_id='55000000-0000-0000-0000-000000000001') THEN 'PASS pending payment not placed' ELSE 'FAIL pending placed' END;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM batch_students WHERE user_id='73000000-0000-0000-0000-000000000001') THEN 'PASS enrolled teacher not placed' ELSE 'FAIL teacher placed' END;
UPDATE course_enrollments SET payment_status='completed' WHERE user_id='55000000-0000-0000-0000-000000000001';
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM batch_students WHERE user_id='55000000-0000-0000-0000-000000000001') THEN 'PASS paid student waits when every batch is full' ELSE 'FAIL over capacity' END;

-- Remember who went where
CREATE TEMP TABLE who AS SELECT bs.user_id, b.name FROM batch_students bs JOIN course_batches b ON b.id=bs.batch_id;
GRANT SELECT ON who TO authenticated;
SELECT 'A has ' || string_agg(user_id::text, ',') FROM who WHERE name='Batch A';

\echo '--- 3. Timetable'
UPDATE lessons SET batch_limited = true WHERE id IN ('12000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001');
INSERT INTO lesson_batches SELECT '12000000-0000-0000-0000-000000000001', id FROM course_batches WHERE name='Batch A';
INSERT INTO lesson_batches SELECT '13000000-0000-0000-0000-000000000001', id FROM course_batches WHERE name='Batch B';
SET ROLE authenticated;
SELECT set_config('test.uid', (SELECT user_id::text FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1), false);
SELECT CASE WHEN (my_course_schedule('d0000000-0000-0000-0000-000000000001')->'batch'->>'name') = 'Batch A' THEN 'PASS student sees their batch' ELSE 'FAIL batch label' END;
SELECT CASE WHEN (SELECT (x->>'opens_at')::timestamptz FROM jsonb_array_elements(my_course_schedule('d0000000-0000-0000-0000-000000000001')->'sections') x WHERE x->>'id'='e2000000-0000-0000-0000-000000000001')
               = ((current_date - 20)::timestamp AT TIME ZONE 'UTC') + interval '7 days'
  THEN 'PASS week 2 opens one week after the batch start' ELSE 'FAIL week 2 date' END;
SELECT CASE WHEN (SELECT (x->>'opens_at')::timestamptz FROM jsonb_array_elements(my_course_schedule('d0000000-0000-0000-0000-000000000001')->'sections') x WHERE x->>'id'='e4000000-0000-0000-0000-000000000001')
               = ((current_date - 20)::timestamp AT TIME ZONE 'UTC')
  THEN 'PASS a week with no date opens at the batch start' ELSE 'FAIL undated week' END;
SELECT CASE WHEN (SELECT (x->>'due_at')::timestamptz FROM jsonb_array_elements(my_course_schedule('d0000000-0000-0000-0000-000000000001')->'assignments') x)
               = ((current_date - 20)::timestamp AT TIME ZONE 'UTC') + interval '6 days 23 hours 59 minutes'
  THEN 'PASS due date moves with the batch' ELSE 'FAIL due date' END;

\echo '--- 4. What a Batch A student can read'
SELECT CASE WHEN (SELECT string_agg(title, ',' ORDER BY title) FROM lessons) = 'All W1,All W3,Only A W1'
  THEN 'PASS sees all-batch lessons and Batch A''s, not Batch B''s (old open policy removed)' ELSE 'FAIL lessons: ' || (SELECT string_agg(title, ',' ORDER BY title) FROM lessons) END;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM lesson_documents) THEN 'PASS cannot read Batch B''s notes' ELSE 'FAIL B notes readable' END;
SELECT CASE WHEN EXISTS (SELECT 1 FROM course_batches WHERE name='Batch A') AND NOT EXISTS (SELECT 1 FROM course_batches WHERE name='Batch B')
  THEN 'PASS sees only their own batch' ELSE 'FAIL batch rows' END;
DO $$ BEGIN PERFORM public._place_in_batch('d0000000-0000-0000-0000-000000000001', auth.uid()); RAISE NOTICE 'FAIL internal function callable';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS internal placement function is not callable by users'; END $$;
DO $$ BEGIN PERFORM public._section_opens_at('e1000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001'); RAISE NOTICE 'FAIL can look up another user';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS cannot look up another student''s dates'; END $$;
DO $$ BEGIN INSERT INTO batch_students (course_id, user_id, batch_id) SELECT course_id, auth.uid(), id FROM course_batches WHERE name='Batch A' ON CONFLICT DO NOTHING;
  UPDATE batch_students SET batch_id = batch_id WHERE user_id = auth.uid();
  IF FOUND THEN RAISE NOTICE 'FAIL student changed a placement'; ELSE RAISE NOTICE 'PASS student cannot change placements'; END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS student cannot change placements (%)', SQLERRM; END $$;
DO $$ BEGIN PERFORM set_student_batch('d0000000-0000-0000-0000-000000000001', auth.uid(), (SELECT id FROM course_batches WHERE name='Batch A')); RAISE NOTICE 'FAIL student moved self';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS student cannot move themselves (%)', SQLERRM; END $$;

\echo '--- 5. Batch B student before their batch starts'
SELECT set_config('test.uid', (SELECT user_id::text FROM who WHERE name='Batch B' ORDER BY user_id LIMIT 1), false);
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM lessons) THEN 'PASS nothing open before the batch starts' ELSE 'FAIL B student sees: ' || (SELECT string_agg(title, ',') FROM lessons) END;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM assignments) THEN 'PASS assignment of an unopened week hidden' ELSE 'FAIL assignment visible' END;

\echo '--- 6. Batch teacher (Tara teaches A)'
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN (SELECT count(*) FROM lessons) = 4 THEN 'PASS batch teacher sees every lesson (staff view)' ELSE 'FAIL teacher sees ' || (SELECT count(*) FROM lessons) END;
SELECT CASE WHEN (SELECT count(*) FROM course_enrollments) = 2 THEN 'PASS sees only their 2 students'' enrolments' ELSE 'FAIL enrolments ' || (SELECT count(*) FROM course_enrollments) END;
SELECT CASE WHEN jsonb_array_length(get_course_batches('d0000000-0000-0000-0000-000000000001')->'batches') = 1
             AND jsonb_array_length(get_course_batches('d0000000-0000-0000-0000-000000000001')->'students') = 2
             AND NOT (get_course_batches('d0000000-0000-0000-0000-000000000001')->>'can_manage')::boolean
  THEN 'PASS batch view limited to their batch and students' ELSE 'FAIL get_course_batches for teacher' END;
SELECT CASE WHEN jsonb_array_length(my_teaching_batches()) = 1 THEN 'PASS my_teaching_batches lists Batch A' ELSE 'FAIL my_teaching_batches' END;
RESET ROLE; UPDATE courses SET is_published = false WHERE id = 'd0000000-0000-0000-0000-000000000001'; SET ROLE authenticated;
SELECT CASE WHEN (SELECT count(*) FROM courses WHERE id = 'd0000000-0000-0000-0000-000000000001') = 1
             AND (SELECT count(*) FROM sections WHERE course_id = 'd0000000-0000-0000-0000-000000000001') > 0
  THEN 'PASS batch teacher opens their course and weeks while unpublished' ELSE 'FAIL batch teacher cannot open the unpublished course' END;
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000002',false);
SELECT CASE WHEN (SELECT count(*) FROM courses WHERE id = 'd0000000-0000-0000-0000-000000000001') = 0
  THEN 'PASS other teachers do not see the unpublished course' ELSE 'FAIL other teacher sees the unpublished course' END;
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
RESET ROLE; UPDATE courses SET is_published = true WHERE id = 'd0000000-0000-0000-0000-000000000001'; SET ROLE authenticated;
RESET ROLE;
INSERT INTO assignment_submissions (assignment_id, student_id, content)
  SELECT 'a1000000-0000-0000-0000-000000000001', user_id, 'my work' FROM who;
SET ROLE authenticated;
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
UPDATE assignment_submissions SET grade = 9, feedback = 'Good', content = 'rewritten by teacher' WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch A');
UPDATE assignment_submissions SET grade = 1 WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch B');
RESET ROLE;
SELECT CASE WHEN (SELECT bool_and(grade = 9 AND content = 'my work') FROM assignment_submissions WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch A'))
  THEN 'PASS batch teacher graded their students but could not change their work' ELSE 'FAIL grading guard' END;
SELECT CASE WHEN (SELECT bool_and(grade IS NULL) FROM assignment_submissions WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch B'))
  THEN 'PASS batch teacher cannot grade another batch (old open policy removed)' ELSE 'FAIL graded other batch' END;

\echo '--- 6b. Submissions cannot be moved or taken over'
RESET ROLE;
INSERT INTO assignments (id, course_id, section_id, title) VALUES ('a2000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000001','Org lab');
SET ROLE authenticated;
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
UPDATE assignment_submissions SET student_id = '71000000-0000-0000-0000-000000000001', content = 'stolen', grade = NULL
 WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch A');
RESET ROLE;
SELECT CASE WHEN (SELECT count(*) FROM assignment_submissions WHERE student_id = '71000000-0000-0000-0000-000000000001') = 0
             AND (SELECT bool_and(content = 'my work') FROM assignment_submissions WHERE student_id IN (SELECT user_id FROM who WHERE name='Batch A'))
  THEN 'PASS batch teacher cannot take over a student''s submission' ELSE 'FAIL submission hijack' END;
UPDATE profiles SET is_active = false WHERE id = '73000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('test.uid','c0000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN INSERT INTO batch_teachers (batch_id, teacher_id) SELECT id, '73000000-0000-0000-0000-000000000001' FROM course_batches WHERE name='Batch A'; RAISE NOTICE 'FAIL inactive teacher added directly';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS inactive teacher cannot be added, even directly (%)', SQLERRM; END $$;
DO $$ BEGIN UPDATE course_batches SET course_id = 'd0000000-0000-0000-0000-000000000002' WHERE name='Batch A'; RAISE NOTICE 'FAIL batch moved course';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS a batch cannot move to another course (%)', SQLERRM; END $$;
SELECT set_config('test.uid', (SELECT user_id::text FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1), false);
SELECT CASE WHEN (SELECT string_agg(front, ',' ORDER BY front) FROM flashcards) = 'All card' THEN 'PASS flashcards of another batch''s lesson hidden' ELSE 'FAIL flashcards: ' || (SELECT string_agg(front, ',') FROM flashcards) END;
RESET ROLE;

\echo '--- 7. Batch materials'
SET ROLE authenticated;
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN save_batch_lesson(NULL, 'd0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'Tara extra', 'link', 'Read this', 'https://example.com/a', ARRAY[(SELECT id FROM course_batches WHERE name='Batch A')]) IS NOT NULL
  THEN 'PASS batch teacher added a material for their batch' ELSE 'FAIL add' END;
DO $$ BEGIN PERFORM save_batch_lesson(NULL, 'd0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'x', 'text', 'x', NULL, ARRAY[(SELECT id FROM course_batches WHERE name='Batch B')]); RAISE NOTICE 'FAIL added to other batch';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS cannot add materials to a batch they do not teach (%)', SQLERRM; END $$;
DO $$ BEGIN PERFORM save_batch_lesson(NULL, 'd0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'x', 'link', '', 'javascript:alert(1)', ARRAY[(SELECT id FROM course_batches WHERE name='Batch A')]); RAISE NOTICE 'FAIL bad link';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS only https links accepted (%)', SQLERRM; END $$;
DO $$ BEGIN PERFORM save_batch_lesson(NULL, 'd0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'x', 'link', '', 'http://example.com/plain', ARRAY[(SELECT id FROM course_batches WHERE name='Batch A')]); RAISE NOTICE 'FAIL plain http link';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS plain http links refused (%)', SQLERRM; END $$;
DO $$ BEGIN UPDATE lessons SET title = 'hacked' WHERE title = 'All W1'; IF FOUND THEN RAISE NOTICE 'FAIL batch teacher edited course content'; ELSE RAISE NOTICE 'PASS batch teacher cannot edit course lessons'; END IF; END $$;
SELECT set_config('test.uid','72000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM delete_batch_lesson((SELECT id FROM lessons WHERE title='Tara extra')); RAISE NOTICE 'FAIL deleted another teacher''s material';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS cannot delete another teacher''s material (%)', SQLERRM; END $$;
SELECT set_config('test.uid', (SELECT user_id::text FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1), false);
SELECT CASE WHEN EXISTS (SELECT 1 FROM lessons WHERE title='Tara extra') THEN 'PASS Batch A student sees the new material' ELSE 'FAIL material not visible' END;
SELECT CASE WHEN NOT can_self_issue_certificate('d0000000-0000-0000-0000-000000000001') THEN 'PASS certificate not yet earned' ELSE 'FAIL early certificate' END;
RESET ROLE;
INSERT INTO lesson_progress (lesson_id, user_id, is_completed)
  SELECT l.id, (SELECT user_id FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1), true FROM lessons l
  WHERE l.title IN ('All W1','Only A W1','All W3');
SET ROLE authenticated;
SELECT set_config('test.uid', (SELECT user_id::text FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1), false);
SELECT CASE WHEN can_self_issue_certificate('d0000000-0000-0000-0000-000000000001') THEN 'PASS certificate ignores another batch''s required lesson' ELSE 'FAIL certificate blocked' END;

\echo '--- 7b. Leaving a batch ends edit rights'
SET ROLE authenticated;
SELECT set_config('test.uid','c0000000-0000-0000-0000-000000000001',false);
SELECT save_batch('d0000000-0000-0000-0000-000000000001', id, name, start_date, capacity, is_open, '{}') FROM course_batches WHERE name='Batch A';
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM delete_batch_lesson('11000000-0000-0000-0000-000000000001'); RAISE NOTICE 'FAIL deleted a core lesson';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS former batch teacher cannot delete lessons (%)', SQLERRM; END $$;
SELECT set_config('test.uid','c0000000-0000-0000-0000-000000000001',false);
SELECT save_batch('d0000000-0000-0000-0000-000000000001', id, name, start_date, capacity, is_open, ARRAY['71000000-0000-0000-0000-000000000001']::uuid[]) FROM course_batches WHERE name='Batch A';
SELECT set_config('test.uid','52000000-0000-0000-0000-000000000001',false);
RESET ROLE;
INSERT INTO enrollments (student_id, course_id) VALUES ('55000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
SELECT set_config('test.uid','55000000-0000-0000-0000-000000000001',false);
UPDATE enrollments SET course_id = 'd0000000-0000-0000-0000-000000000001' WHERE student_id = auth.uid();
RESET ROLE;
SELECT CASE WHEN (SELECT course_id FROM enrollments WHERE student_id = '55000000-0000-0000-0000-000000000001') = 'd0000000-0000-0000-0000-000000000002'
  THEN 'PASS student cannot swap a legacy enrolment to another course' ELSE 'FAIL enrolment swapped' END;
DELETE FROM enrollments WHERE student_id = '55000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('test.uid','53000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN jsonb_array_length(my_course_schedule('d0000000-0000-0000-0000-000000000002')->'assignments') = 0 THEN 'PASS no due dates for a course you are not in' ELSE 'FAIL schedule leak' END;
RESET ROLE;

\echo '--- 8. Moving and placing'
SELECT set_config('test.uid','71000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN PERFORM set_student_batch('d0000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-000000000001', (SELECT id FROM course_batches WHERE name='Batch A')); RAISE NOTICE 'FAIL teacher moved a student';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS batch teacher cannot move students (%)', SQLERRM; END $$;
SELECT set_config('test.uid','c0000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN (get_course_batches('d0000000-0000-0000-0000-000000000001')->>'waiting_count')::int = 1 THEN 'PASS admin sees 1 waiting student' ELSE 'FAIL waiting count' END;
SELECT set_student_batch('d0000000-0000-0000-0000-000000000001', '55000000-0000-0000-0000-000000000001', (SELECT id FROM course_batches WHERE name='Batch A'));
SELECT CASE WHEN (SELECT count(*) FROM batch_students bs JOIN course_batches b ON b.id=bs.batch_id WHERE b.name='Batch A') = 3 THEN 'PASS admin moved a waiting student into a full batch' ELSE 'FAIL move' END;
DO $$ BEGIN PERFORM set_student_batch('d0000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000001', (SELECT id FROM course_batches WHERE name='Batch A')); RAISE NOTICE 'FAIL placed a teacher';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS only enrolled students can be placed (%)', SQLERRM; END $$;
SELECT delete_batch((SELECT id FROM course_batches WHERE name='Batch B'));
SELECT CASE WHEN place_waiting_students('d0000000-0000-0000-0000-000000000001') = 0 THEN 'PASS no room left: deleted batch''s students wait' ELSE 'FAIL placed into full/finished' END;
RESET ROLE;
SELECT CASE WHEN (SELECT batch_limited FROM lessons WHERE title='Only B W1') AND NOT EXISTS (SELECT 1 FROM lesson_batches lb JOIN lessons l ON l.id=lb.lesson_id WHERE l.title='Only B W1')
  THEN 'PASS Batch B''s lesson stays limited (hidden) after B is deleted' ELSE 'FAIL B lesson exposed' END;

\echo '--- 9. Leaving frees the place'
DELETE FROM course_enrollments WHERE user_id = (SELECT user_id FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1);
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM batch_students WHERE user_id = (SELECT user_id FROM who WHERE name='Batch A' ORDER BY user_id LIMIT 1)) THEN 'PASS unenrolled student leaves the batch' ELSE 'FAIL still placed' END;
UPDATE course_enrollments SET payment_status='refunded' WHERE user_id='55000000-0000-0000-0000-000000000001';
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM batch_students WHERE user_id='55000000-0000-0000-0000-000000000001') THEN 'PASS refunded student leaves the batch' ELSE 'FAIL refunded still placed' END;

\echo '--- 10. Course with no timetable, and the public outline'
INSERT INTO course_enrollments (user_id, course_id, payment_status) VALUES ('54000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000002','not_required');
SET ROLE authenticated;
SELECT set_config('test.uid','54000000-0000-0000-0000-000000000001',false);
SELECT CASE WHEN (SELECT (x->>'opens_at')::timestamptz FROM jsonb_array_elements(my_course_schedule('d0000000-0000-0000-0000-000000000002')->'sections') x WHERE x->>'id'='f3000000-0000-0000-0000-000000000001')
               = ((current_date + 14)::timestamp AT TIME ZONE 'UTC') + interval '14 days'
  THEN 'PASS no-timetable course opens week 3 two weeks after the batch start' ELSE 'FAIL weekly drip' END;
SET ROLE anon;
SELECT set_config('test.uid','',false);
SELECT CASE WHEN (SELECT string_agg(l->>'title', ',' ORDER BY l->>'title') FROM jsonb_array_elements(course_outline('d0000000-0000-0000-0000-000000000001')) s, jsonb_array_elements(s->'lessons') l) = 'All W1,All W3'
  THEN 'PASS public outline lists titles without batch-only lessons' ELSE 'FAIL outline' END;
DO $$ BEGIN PERFORM get_course_batches('d0000000-0000-0000-0000-000000000001'); RAISE NOTICE 'FAIL anon called get_course_batches';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS visitors cannot call batch functions'; END $$;
RESET ROLE;
