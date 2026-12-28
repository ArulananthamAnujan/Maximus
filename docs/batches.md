# Course batches — design

Status: agreed with the product owner on 2026-12-28 (answers in §2); revised after an independent
review (§12). This document is the source of truth for the feature; update it before changing
behaviour.

## 1. Problem and goal

A public course is run several times, or for several groups at once. Today a course has one
timetable (`sections.release_at`), one owner teacher (`courses.teacher_id`) and one undivided set
of students. Admins need to run **batches** (cohorts) of the same course:

- Admins create batches of a course, each with a name, a start date and a size (capacity).
- Admins assign one or more teachers to each batch. A teacher can teach one batch or many
  (across one or many courses).
- When a student's enrolment gives them access, the system places them in a batch
  automatically. Admins can move any student to another batch.
- Each batch follows its own timetable: its weeks open relative to the batch's start date.
- Lessons (materials) and assignments are shown to **all batches** by default, or can be limited
  to chosen batches. Course managers choose; a batch's teachers can add materials for their own
  batches.
- Batch teachers see their batches' students, the students' progress and submissions, and grade
  them.

A course with no batches behaves exactly as it does today.

## 2. Decisions taken with the product owner

1. **Joining a batch:** admins define the batches and their sizes; students are placed
   automatically when they enrol; admins can change any placement. Students do not choose.
   ("Randomly" is implemented as "fewest students first, random on ties" so no batch overfills —
   §5.3.)
2. **Timetable:** each batch has its own start date; weeks open relative to it.

## 3. Roles

`profiles.role` values: `admin` (platform owner, the "superadmin"), `co_admin` (operations admin),
`org_admin` (an organisation's admin), `teacher`, `student`.

| Who | Can do |
|---|---|
| **Batch manager** — `admin`; `co_admin`; `org_admin` with an `org_members` row for the course's `courses.org_id` | Create, edit, delete batches; choose batch teachers; move students between batches; place waiting students; see every batch's roster. |
| **Course manager** — `can_manage_course(course_id)` (unchanged: owner teacher, `admin`, org_admin of the org) | Everything they can do today; see all batches and every roster (read-only unless also a batch manager); limit any lesson or assignment to chosen batches. |
| **Batch teacher** — active `teacher` with a `batch_teachers` row | See all of the course's lessons and published assignments regardless of timetable or batch limits (staff view); see their batches and those batches' students with progress; read and grade those students' submissions (grade fields only); read the course's teacher guides and model answers; add, edit and delete batch materials they created, for batches they teach. They cannot change batch settings, rosters, other people's lessons, or course content. AI marking stays course-manager-only. |
| **Student** | Sees all-batch content plus content limited to their own batch, on their batch's timetable; their own batch's name and start date. |

Notes: `co_admin` still cannot edit course content. Every `teacher` can already read all profiles
and (via `has_course_access`) all course content; that pre-existing breadth is out of scope (§11)
and is relied on for batch teachers reading student names.

## 4. Data model — migration `supabase/migrations/20261228010000_061_course_batches.sql`

Idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP POLICY IF EXISTS`). Order inside the file:
tables → integrity triggers → helper functions → timetable functions → redefined release functions
→ placement and triggers → RPCs → policies → legacy-policy clean-up → grants.

### 4.1 Tables

```sql
course_batches (
  id uuid PK DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  start_date date,                                         -- NULL = follow the course's dates
  capacity integer CHECK (capacity IS NULL OR capacity > 0),  -- NULL = no limit
  is_open boolean NOT NULL DEFAULT true,                   -- false = automatic placement skips it
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, name))
batch_teachers (batch_id uuid REFERENCES course_batches(id) ON DELETE CASCADE,
                teacher_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
                created_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (batch_id, teacher_id))
batch_students (course_id uuid REFERENCES courses(id) ON DELETE CASCADE,
                user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,  -- 063: was profiles(id); see review log
                batch_id uuid NOT NULL REFERENCES course_batches(id) ON DELETE CASCADE,
                assigned_by uuid REFERENCES profiles(id) ON DELETE SET NULL,  -- NULL = automatic
                assigned_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (course_id, user_id))              -- one batch per student per course
lesson_batches (lesson_id uuid REFERENCES lessons(id) ON DELETE CASCADE,
                batch_id uuid REFERENCES course_batches(id) ON DELETE CASCADE,
                PRIMARY KEY (lesson_id, batch_id))
assignment_batches (assignment_id uuid REFERENCES assignments(id) ON DELETE CASCADE,
                    batch_id uuid REFERENCES course_batches(id) ON DELETE CASCADE,
                    PRIMARY KEY (assignment_id, batch_id))
ALTER TABLE lessons     ADD COLUMN IF NOT EXISTS batch_limited boolean NOT NULL DEFAULT false;
ALTER TABLE lessons     ADD COLUMN IF NOT EXISTS created_by uuid DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS batch_limited boolean NOT NULL DEFAULT false;
```
Indexes: `course_batches(course_id)`, `batch_teachers(teacher_id)`, `batch_students(batch_id)`,
`lesson_batches(batch_id)`, `assignment_batches(batch_id)`.

Integrity triggers (BEFORE INSERT OR UPDATE, raise a readable error) — they hold even for direct
table writes that bypass the RPCs:
- `batch_students`: the batch belongs to `course_id`.
- `lesson_batches` / `assignment_batches`: the batch's course equals the lesson's / assignment's course.
- `batch_teachers`: the teacher is an active `teacher`, and for an org course a member of that org.
- `course_batches`: `course_id` never changes; `updated_at = now()` on update.
Each table's columns are read only in its own branch (PL/pgSQL does not short-circuit `AND`).

### 4.2 `batch_limited`

- `false` → visible to every enrolled student (today's behaviour).
- `true` → visible only to students whose batch is in `lesson_batches` / `assignment_batches`;
  with no rows, visible to **no** student (staff still see it).

So deleting a batch never publishes its batch-only material to everyone. `copy_course` copies the
flag but not the join rows, so batch-limited items in a copy are hidden until re-targeted; the
lesson panel shows "Limited to batches: none — hidden from students".

## 5. Functions

All `SECURITY DEFINER`, `SET search_path = public`, `STABLE` where read-only. Functions whose
names start with `_` are **internal** (they take any user id or change data unchecked):
`REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` (Postgres grants EXECUTE to PUBLIC by default),
granted to `service_role` only. Everything else is granted to `authenticated` and `service_role`
(plus `anon` where noted) — including `teaches_student(p_course, p_student)`, which policies need
and which only ever reports on the caller's own teaching. Create functions in dependency order
(SQL-language bodies are checked when created).

### 5.1 Helpers

- `batch_course(p_batch uuid) → uuid` — the batch's course (used by policies instead of querying
  `course_batches` under RLS).
- `can_manage_batches(p_course uuid) → boolean` — caller role `admin`/`co_admin`, or `org_admin`
  with an `org_members` row for `courses.org_id`.
- `teaches_batch(p_batch uuid) → boolean` — caller has a `batch_teachers` row for it **and** the
  caller's profile is `role = 'teacher'` and `COALESCE(is_active, true)`.
- `teaches_in_course(p_course uuid) → boolean` — caller teaches any batch of the course (same
  active-teacher check).
- `teaches_student(p_course uuid, p_student uuid) → boolean` — the student's batch in that course
  is one the caller teaches.
- Internal: `_batch_of(p_course uuid, p_user uuid) → uuid`.
- Internal: `_has_access(p_course uuid, p_user uuid) → boolean` — a `course_enrollments` row with
  `payment_status IN ('not_required','completed')` or a legacy `enrollments` row
  (`student_id = p_user`).
- Internal: `_lesson_visible(p_lesson uuid, p_user uuid) → boolean` — the lesson is not
  `batch_limited`, or `_batch_of(course, user)` is in its `lesson_batches`.
  `_assignment_visible` likewise.
- `lesson_visible_to_me(p_lesson uuid)` — `_lesson_visible(p_lesson, auth.uid())`;
  `assignment_visible_to_me(p_assignment uuid)` likewise. (Staff branches are in the policies.)

### 5.2 Timetable

Internal `_opens_for_start(p_section uuid, p_start date) → timestamptz` (NULL = open now) gives a
section's opening for a batch starting on `p_start`; internal `_section_opens_at(p_section, p_user)`
calls it with the user's batch start. With `start_ts = (p_start::timestamp AT TIME ZONE 'UTC')`:

1. No batch, or no batch start date → `sections.release_at` (today's behaviour).
2. The course **has a schedule** (any of its sections has `release_at`):
   - anchor = `(courses.start_date::timestamp AT TIME ZONE 'UTC')` if set, else the earliest
     `release_at` of the course's sections;
   - section with `release_at` → `start_ts + (release_at - anchor)`;
   - section with `release_at` NULL → `start_ts` (opens when the batch starts).
3. The course has **no schedule** → `start_ts + week_index * interval '7 days'`, `week_index` =
   0-based position of the section in the course ordered by `(order_index, id)`.

(Rule 2 keeps the course's own spacing and whatever local-time offset `ScheduleView` stored;
rule 3 opens at UTC midnight.)

Redefined, **keeping the live parameter names** (`CREATE OR REPLACE` cannot rename them) and
grants (`anon, authenticated, service_role`):
- `section_is_released(p_section_id uuid)` = `COALESCE(_section_opens_at(p_section_id, auth.uid()) IS NULL OR … <= now(), true)` — `true` when the section is not found.
- `lesson_is_released(p_lesson_id uuid)` = `section_is_released` of the lesson's section; `true` when not found.

Internal `_assignment_due_at(p_assignment uuid, p_user uuid) → timestamptz`: with a batch start
and an anchor (as in rule 2) and a `due_date` → `start_ts + (due_date - anchor)`; otherwise
`due_date` unchanged (a course with no schedule keeps fixed due dates — limitation, §11).

`my_course_schedule(p_course uuid) → jsonb` (client):
```json
{ "batch": {"id": "…", "name": "Batch 2", "start_date": "2027-02-01"} | null,
  "sections":    [{"id": "…", "opens_at": "…" | null}],
  "assignments": [{"id": "…", "due_at":   "…" | null}] }
```
Sections: all of the course's sections. Assignments: published ones visible to the caller
(`_assignment_visible`), and only for callers with access to the course. Staff (course managers,
batch teachers, batch managers) get `batch: null` and the course's own dates.

Internal `_batch_finished(p_batch)`: the batch has a start date and its last week's opening
(`_opens_for_start` over the course's sections; the start itself when there are none) plus 7 days
is in the past.

### 5.3 Automatic placement

Internal `_place_in_batch(p_course uuid, p_user uuid) → uuid`:
1. Return NULL unless the user's `profiles.role = 'student'` (staff never take places) and
   `_has_access(p_course, p_user)`.
2. `pg_advisory_xact_lock(hashtext('batch:' || p_course::text))` — serialises placements per course.
3. Already in a batch → return it.
4. Candidates: the course's batches with `is_open`, room (`capacity IS NULL` or members <
   capacity), and **not finished** (`_batch_finished`).
5. Order: not started yet (`start_date IS NULL OR start_date >= current_date`) first, then fewest
   current members, then `random()`.
6. Insert (`assigned_by` NULL) and return the batch; no candidate → NULL (the student is
   "waiting for a batch").

Triggers (AFTER, definer):
- `course_enrollments` AFTER INSERT, or AFTER UPDATE OF `payment_status`, with
  `NEW.payment_status IN ('not_required','completed')` → `_place_in_batch(NEW.course_id, NEW.user_id)`.
- `enrollments` AFTER INSERT → `_place_in_batch(NEW.course_id, NEW.student_id)`.
- `course_enrollments` AFTER DELETE, or AFTER UPDATE OF `payment_status` to anything other than
  `not_required`/`completed`; `enrollments` AFTER DELETE → delete the user's `batch_students` row
  for the course when `_has_access` is now false.

There is no manual "remove from every batch": the only way to be out of a batch is having no room
or a deleted batch (waiting). So automatic re-placement never undoes an admin's decision.

### 5.4 RPCs (each checks permission first; raises `'Not allowed'` otherwise)

| RPC | Who | Does |
|---|---|---|
| `save_batch(p_course, p_batch_id (NULL = new), p_name, p_start_date, p_capacity, p_is_open, p_teacher_ids uuid[]) → uuid` | batch manager | Upsert the batch; replace its teachers. Every teacher must be an active `teacher`; for an org course (`courses.org_id` set) also an `org_members` row of that org. |
| `delete_batch(p_batch) → void` | batch manager | Delete; its students become waiting; join rows cascade; limited content that loses its last batch becomes hidden (§4.2). |
| `set_student_batch(p_course, p_user, p_batch) → void` | batch manager | Move a student (required batch, same course). The student must be a `student` with `_has_access`. May exceed capacity (the UI warns first). |
| `place_waiting_students(p_course) → integer` | batch manager | `_place_in_batch` for every student with access and no batch; returns how many were placed. |
| `get_course_batches(p_course) → jsonb` | batch manager, course manager, batch teacher of the course | `{ can_manage: boolean (batch manager), batches: [{id,name,start_date,capacity,is_open,member_count,teachers:[{id,full_name,email,is_active}]}], students: [{user_id,full_name,email,batch_id,enrolled_at,progress_percent}], waiting_count, teacher_choices: [{id,full_name,email}] }`. Students = profiles with role `student` and `_has_access`; `enrolled_at`/`progress_percent` from `course_enrollments` when present, else legacy `enrollments`. Batch and course managers get every student (`batch_id` NULL = waiting); a batch teacher gets only their batches' students and an empty `teacher_choices`. `teacher_choices` (batch managers only): active teachers, limited to the org's members for an org course. |
| `my_teaching_batches() → jsonb` | any teacher | `[{id,name,start_date,capacity,is_open,course_id,course_title,member_count}]` for batches the caller teaches. |
| `save_batch_lesson(p_lesson (NULL = new), p_course, p_section, p_title, p_type, p_content, p_url, p_batch_ids uuid[]) → uuid` | batch teacher or course manager | `p_section` must belong to `p_course`; `p_type IN ('text','video','link')` (no file upload — §11); `p_batch_ids` non-empty and each a batch of the course; a batch teacher may only name batches they teach. **Insert:** `batch_limited = true`, `is_required = false`, `created_by = caller`, `order_index` = last in the section, `type` and `lesson_type` = `p_type`, the text in `content`, the link in `url` (and `video_url` for video). **Update:** `p_lesson` must belong to `p_course`; a batch teacher may update only **their own batch material** — internal `_owns_batch_lesson`: they created it, it is `batch_limited`, it has at least one batch, and every batch on it is one they teach (so leaving a batch, or a manager widening the material, ends their rights). Title, type, text, link and week (`p_section`, which moves it) change; `batch_limited` is unchanged; the batch rows are replaced by `p_batch_ids`. |
| `delete_batch_lesson(p_lesson) → void` | `_owns_batch_lesson`, or course manager | Delete the lesson. |
| `set_content_batches(p_kind ('lesson'\|'assignment'), p_id, p_limited boolean, p_batch_ids uuid[]) → void` | course manager | Set `batch_limited` and replace the join rows (ids must belong to the course). |
| `course_outline(p_course) → jsonb` (granted to `anon` too) | anyone, published non-archived course only | `[{id,title,order_index,lessons:[{id,title,type,duration_minutes,is_preview,order_index}]}]` — titles only, for the public course page (needed once the old `USING (true)` lesson policy is removed, §6.4). Batch-limited lessons are left out. |

## 6. Row-level security

### 6.1 New tables
- `course_batches` SELECT: `can_manage_batches(course_id) OR can_manage_course(course_id) OR teaches_batch(id) OR _batch_of(course_id, auth.uid()) = id` (via a client-safe wrapper `my_batch_id(p_course)`). INSERT/UPDATE/DELETE: `can_manage_batches(course_id)`.
- `batch_teachers` SELECT: `can_manage_batches(batch_course(batch_id)) OR can_manage_course(batch_course(batch_id)) OR teacher_id = auth.uid()`. Writes: `can_manage_batches(batch_course(batch_id))`.
- `batch_students` SELECT: batch or course manager of `course_id`, `teaches_batch(batch_id)`, or `user_id = auth.uid()`. Writes: `can_manage_batches(course_id)`.
- `lesson_batches` / `assignment_batches` SELECT: course or batch manager of `batch_course(batch_id)`, or `teaches_batch(batch_id)`. Writes: `can_manage_course(batch_course(batch_id))`.

### 6.2 Changed policies (same names; bodies from the latest defining migration plus these changes)
- `lessons` "Enrolled students can view course lessons": `can_manage_course(course_id) OR teaches_in_course(course_id) OR (has_course_access(course_id) AND section_is_released(section_id) AND lesson_visible_to_me(id))`.
- `lesson_documents` "Students can read documents for enrolled courses": `teaches_in_course(course_id) OR (has_course_access(course_id) AND lesson_is_released(lesson_id) AND lesson_visible_to_me(lesson_id))`.
- `lesson_boards` "Students read boards of lessons they can open": same shape as documents.
- `lesson_activities` "Students can read activities for enrolled courses": `teaches_in_course(course_id) OR (has_course_access(course_id) AND lesson_is_released(lesson_id) AND lesson_visible_to_me(lesson_id)) OR <existing owner/admin branch>` (adds the release check the timetable needs).
- `assignments` "Enrolled students can view published assignments": `is_published AND (teaches_in_course(course_id) OR (has_course_access(course_id) AND (section_id IS NULL OR section_is_released(section_id)) AND assignment_visible_to_me(id)))`.
- `guard_submission_grading()`: on UPDATE, `student_id` and `assignment_id` are always reset to `OLD` first (nobody can move or take over a submission) and every decision uses those values. Course managers unchanged; on UPDATE by a caller who `teaches_student(course, student)` (and is not a course manager), keep the proposed `grade`, `feedback`, `rubric_scores`, `graded_at`, `status` and reset every other column to `OLD` (batch teachers can only grade); students unchanged. The batch-teacher branch never runs on INSERT.
- `can_self_issue_certificate(p_course)`: the required-lesson check counts only lessons with `_lesson_visible(l.id, auth.uid())`.

### 6.3 New policies
- `course_enrollments` SELECT "Batch teachers view their students' enrolments": `teaches_student(course_id, user_id)`.
- `assignment_submissions` SELECT and UPDATE "Batch teachers view/grade their students' submissions": `EXISTS (assignment a WHERE a.id = assignment_id AND teaches_student(a.course_id, student_id))` (UPDATE has the same WITH CHECK; the grading guard restricts columns).
- `lesson_teacher_guides` and `assignment_private` SELECT "Batch teachers read …": `teaches_in_course(course_id)`.
- `enrollments` DELETE "Course managers remove enrolments": `can_manage_course(course_id)` (replaces the removed any-teacher policy, §6.4).
- `courses` SELECT "Batch teachers view their courses" and `sections` SELECT "Batch teachers view course weeks":
  `teaches_in_course(id)` / `teaches_in_course(course_id)`, so a batch teacher's pages work while the course is
  unpublished (other teachers still cannot see it).

### 6.4 Legacy policy clean-up
Early migrations created permissive policies that no later migration drops; permissive policies are
OR-ed, so if they are live, batch limits (and enrolment gating) do nothing. Drop if present:
- From `20260409030710`: `lessons_select`, `assignments_select` (`USING (true)`); `lessons_insert`,
  `lessons_update`, `lessons_delete`, `assignments_insert`, `assignments_update`,
  `assignments_delete` (any teacher edits any course); `submissions_select`, `submissions_update`
  (any teacher), `submissions_insert` (053's "Students can submit assignments" replaces it);
  `enrollments_insert` (self-enrol in any course, paid included), `enrollments_update`,
  `enrollments_delete` (any teacher). 057/053 cover each legitimate case; enrolment deletion by
  course managers gets the new policy in §6.3.
- A BEFORE UPDATE trigger on legacy `enrollments` keeps `student_id` and `course_id` unchanged for
  anyone but `admin`/`co_admin` (the surviving "System can update enrollment progress" policy would
  otherwise let a student move a free enrolment to a paid course).
- `flashcards` "Students can read flashcards for enrolled courses" (if that policy and the
  `lesson_id`/`course_id` columns exist): enrolled students read only cards whose lesson is
  released for them and visible to them.
- The `ai-generate` edge function's student tasks (lesson summary, flashcards) refuse lessons that
  are limited to another batch or not yet open for the student's batch, using `_lesson_visible`
  and `_section_opens_at` with the service role; if those functions are missing (migration not
  yet run) the old behaviour applies.
- From `20260423064705`: "Students can self-enroll in free courses" (any course, paid included);
  053's "Users can enroll in free courses" covers free enrolment properly.

Because the public course page may currently rely on `lessons_select` to list lesson titles,
`CoursePreview` switches to `course_outline`.

Unchanged: the public preview-lesson policy (free-preview lessons ignore batch limits), quizzes,
exams, live sessions, announcements, storage policies.

## 7. App changes

### 7.1 Batch management (admins)
- `src/components/batches/CourseBatchesPanel.tsx` (prop `courseId`): batch cards (name, start
  date, "12 / 30 students", open/closed, teachers, finished badge); create/edit dialog (name, start
  date, size, open for new students, teachers multi-select from `teacher_choices`); delete with
  confirmation; **Students** list with filter (all / a batch / waiting), a batch select per student
  (`set_student_batch`, warning before a full batch); **Place waiting students**
  (`place_waiting_students`). Read-only (no buttons) when `can_manage` is false.
- `src/pages/shared/BatchesPage.tsx`: course picker (courses visible to the caller under RLS:
  admin all, co_admin published, org_admin the org's) above the panel. Routes `/admin/batches`,
  `/co-admin/batches`, `/org/batches`. Nav: admin and co-admin "Learning" group; org "Content"
  group; all titled "Batches".
- Course workspace: a **Batches** tab (`CourseHeader` tabs and the `TABS` list in
  `CourseBuilder`) showing the panel.

### 7.2 Limiting content to batches
- `LessonPanel` → `DetailsTab`: "Who can see this lesson" — *All batches* / *Only these batches*
  (checkboxes; warning when none ticked: hidden from students), shown when the course has batches;
  saves via `set_content_batches`.
- `AssignmentEditorModal`: the same control.
- Week cards show a small batch badge on limited lessons.

### 7.3 Teachers — "My batches" (`/teacher/batches`; item in `teacherNav`)
- The caller's batches (`my_teaching_batches`). Selecting one shows:
  - **Timetable**: each week with its opening date for this batch (computed client-side from the
    batch start date with the rules of §5.2, using the course's sections).
  - **Students**: name, email, progress %, enrolled date (`get_course_batches`).
  - **Materials**: lessons limited to this batch; **Add material** (week, title, type
    text/video/link, text or link) and edit/delete for their own (`save_batch_lesson`,
    `delete_batch_lesson`).
  - **Assignments**: the course's published assignments; each opens the existing
    `SubmissionsModal` with AI marking switched off (RLS shows only this teacher's students).
- `TeacherStudents` and `TeacherAssignments` stay owner-only; batch teachers use this page.

### 7.4 Students
- `StudentCoursePlayer`: load `my_course_schedule(courseId)`; use `opens_at` (not
  `sections.release_at`) for "Opens on …", hiding unopened weeks and hiding quizzes of unopened
  weeks; show the batch name and start date; before the batch starts, "Your batch starts on …".
- `StudentAssignments` and `StudentDashboard`: due dates from `due_at`.
- Batch-limited lessons and assignments for other batches disappear by RLS.
- `CoursePreview`: curriculum from `course_outline`.

## 8. Edge cases

| Case | Behaviour |
|---|---|
| Course has no batches | Today's behaviour. |
| Enrols before any batch exists, or every batch full/closed/finished | Enrolled, waiting; sees course dates and all-batch content. Managers see the count and can place or move them. |
| Staff (teacher/admin) enrol in a course | Never placed; never counted. |
| Batch deleted | Its students wait; content limited only to it becomes hidden. |
| Capacity lowered below the count | Allowed; shown over capacity; placement skips it. |
| Admin moves a student into a full batch | Allowed after a warning. |
| Student moved | New batch's timetable and materials apply at once; submissions and progress kept. |
| Batch start in the future | Nothing opens until then; the player says when it starts. |
| Old batch already finished | Never chosen by placement. |
| Teacher removed from a batch, deactivated or re-roled | Loses access to that roster, submissions and staff view; their lessons stay. |
| Unenrolled or refunded | Place freed unless access remains another way. |
| Two enrolments race for the last place | Serialised; the second student ends up waiting. |
| Course copied | Batches not copied; limited items in the copy hidden until re-targeted. |
| Course owner also a batch teacher | Course-manager rights (superset). |
| Staff preview as student | Shows the course's own dates and all content (staff branch). |

## 9. Testing
- SQL on local Postgres with stand-in tables and a stubbed `auth.uid()`: placement order, capacity,
  finished batches, staff not placed, freeing on unenrol/refund; timetable rules 1–3 and due
  dates; visibility with/without `batch_limited`; batch deletion hides limited content; batch
  teacher staff view, grading guard (content columns untouched); every RPC's permission checks;
  internal functions not executable by `authenticated`.
- Browser (production build, mocked Supabase): batches page, lesson visibility control, teacher
  "My batches", student player dates and batch label, public course outline.

## 10. Deployment
`npx supabase db push --remote` (061), `npx supabase functions deploy ai-generate`, redeploy the site.

## 11. Non-goals / limitations
Students choosing a batch; blocking enrolment when all batches are full; per-batch prices;
batch-specific live sessions, announcements, quizzes, exams, discussions; file uploads by batch
teachers (they add text, video links and web links); per-batch storage gating; batch-limited
free-preview lessons; due dates shifting for courses with no schedule; AI marking for batch
teachers; tightening the existing rule that every teacher can read every course's content and
every profile.

## 12. Review log
An independent fresh-context review (2026-12-28) found: ambiguous placement ranking; finished
batches; staff taking places; sticky removal; undefined date cases; `save_batch_lesson` gaps;
`get_course_batches` scope; teacher-choice enforcement; batch-teacher staff access (they were
locked out of their own weeks); parameter names of redefined functions; UTC conversion;
certificates counting other batches' lessons; activities lacking a release check; teacher pages
scoped to owners; due dates on the dashboard; nav groups; legacy `student_id`; live permissive
legacy policies; default EXECUTE grants on internal functions; leaking other users' batches;
unrestricted submission updates by batch teachers. All are resolved above.

A second fresh-context review found: `teaches_student` wrongly classed as internal; the INSERT case
of the grading guard; DELETE-trigger conditions; function creation order; submissions movable to
another student or assignment; more live legacy policies (any-teacher lesson and assignment writes,
any-course self-enrolment, legacy enrolment swaps); `save_batch` batch/course pairing; flashcards
and AI student tools bypassing batch limits; direct table writes skipping teacher checks or moving
a batch between courses; schedule data for non-members; former batch teachers keeping edit rights;
"finished" ignoring uneven spacing; AI marking for batch teachers. All are resolved above, and the
migration's local tests cover each one.

Decisions made while building the app (2026-12-28):
- Batch-material links must start with `https://` (the form and `save_batch_lesson` both check). The
  site is served over https, and browsers block plain `http` content inside it.
- The grading windows take `allowAi` (default true); "My batches" passes `false`, so batch
  teachers mark by hand and never see AI suggestions.
- Before migration 061 is run, the admin and teacher batch pages show "Batches are not set up in the
  database yet…", the Batches tab does the same, the "Who can see this" control and week-card badges
  stay hidden, and the student player, due dates and public course page fall back to the course's own
  dates and lesson list.
- The public course page reads lesson titles from `course_outline` (lessons stay hidden by RLS),
  falling back to the old direct read.

Found after release (2026-12-28, testing a mock course on the live site):
- `batch_students` had foreign keys to `courses` and `profiles` with both columns in its primary key,
  so the database API treated it as a many-to-many link between courses and profiles. Every
  "course with its teacher" request (`teacher:profiles(...)`) then failed with PGRST201, which
  emptied the public catalogue, the home page's featured courses, the course page, the student
  course browser and the admin Courses page. Migration 063 points `batch_students.user_id` at
  `auth.users` instead, and those six pages now name the link (`profiles!teacher_id`). Rule for new
  tables: a table whose primary key holds a `course_id` and a `profiles` id creates this path, so
  point the person column at `auth.users`.
- `copy_course` copies `batch_limited`, but batches are not copied, so batch-only lessons and
  assignments start hidden in the copy. That is deliberate (nothing meant for one old group reaches
  the new term); the copy window now says how many and where to look.
