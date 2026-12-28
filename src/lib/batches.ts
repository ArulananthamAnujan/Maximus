import { supabase } from './supabase';

/** Batches (cohorts) of a course. Design: docs/batches.md. */
export interface BatchTeacher { id: string; full_name: string | null; email: string | null; is_active: boolean }
export interface CourseBatch {
  id: string;
  name: string;
  start_date: string | null;
  capacity: number | null;
  is_open: boolean;
  member_count: number;
  teachers: BatchTeacher[];
}
export interface BatchStudent {
  user_id: string;
  full_name: string | null;
  email: string | null;
  batch_id: string | null;
  enrolled_at: string | null;
  progress_percent: number;
}
export interface CourseBatches {
  can_manage: boolean;
  batches: CourseBatch[];
  students: BatchStudent[];
  waiting_count: number;
  teacher_choices: { id: string; full_name: string | null; email: string | null }[];
}
export interface TeachingBatch {
  id: string;
  name: string;
  start_date: string | null;
  capacity: number | null;
  is_open: boolean;
  course_id: string;
  course_title: string;
  member_count: number;
}
export interface CourseSchedule {
  batch: { id: string; name: string; start_date: string | null } | null;
  sections: { id: string; opens_at: string | null }[];
  assignments: { id: string; due_at: string | null }[];
}
export interface OutlineSection {
  id: string;
  title: string;
  order_index: number;
  lessons: { id: string; title: string; type: string; duration_minutes: number | null; is_preview: boolean; order_index: number }[];
}

/** The database update that adds batches has not been run (the functions do not exist yet). */
export class BatchesNotSetUp extends Error {
  constructor() { super('Batches are not set up in the database yet. An administrator needs to run database update 061 (course batches).'); }
}

const isMissing = (error: { code?: string; message?: string }) =>
  ['PGRST202', '42883', 'PGRST205', '42P01'].includes(String(error.code ?? ''))
  || /could not find the function|does not exist/i.test(error.message ?? '');

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    if (isMissing(error)) throw new BatchesNotSetUp();
    // Messages raised by the database functions are written for people; keep them
    throw new Error(error.message && !/^(new row|permission denied|violates)/i.test(error.message)
      ? error.message.replace(/^Not allowed$/, 'You do not have permission to do that.')
      : 'Something went wrong. Please try again.');
  }
  return data as T;
}

export const getCourseBatches = (courseId: string) => rpc<CourseBatches>('get_course_batches', { p_course: courseId });
export const saveBatch = (courseId: string, batch: { id?: string | null; name: string; start_date: string | null; capacity: number | null; is_open: boolean; teacher_ids: string[] }) =>
  rpc<string>('save_batch', {
    p_course: courseId, p_batch_id: batch.id ?? null, p_name: batch.name, p_start_date: batch.start_date || null,
    p_capacity: batch.capacity, p_is_open: batch.is_open, p_teacher_ids: batch.teacher_ids,
  });
export const deleteBatch = (batchId: string) => rpc<null>('delete_batch', { p_batch: batchId });
export const setStudentBatch = (courseId: string, userId: string, batchId: string) =>
  rpc<null>('set_student_batch', { p_course: courseId, p_user: userId, p_batch: batchId });
export const placeWaitingStudents = (courseId: string) => rpc<number>('place_waiting_students', { p_course: courseId });
export const myTeachingBatches = () => rpc<TeachingBatch[]>('my_teaching_batches', {});
export const saveBatchLesson = (input: {
  lessonId?: string | null; courseId: string; sectionId: string; title: string; type: 'text' | 'video' | 'link';
  content: string; url: string; batchIds: string[];
}) => rpc<string>('save_batch_lesson', {
  p_lesson: input.lessonId ?? null, p_course: input.courseId, p_section: input.sectionId, p_title: input.title,
  p_type: input.type, p_content: input.content, p_url: input.url, p_batch_ids: input.batchIds,
});
export const deleteBatchLesson = (lessonId: string) => rpc<null>('delete_batch_lesson', { p_lesson: lessonId });
export const setContentBatches = (kind: 'lesson' | 'assignment', id: string, limited: boolean, batchIds: string[]) =>
  rpc<null>('set_content_batches', { p_kind: kind, p_id: id, p_limited: limited, p_batch_ids: batchIds });
export const myCourseSchedule = (courseId: string) => rpc<CourseSchedule>('my_course_schedule', { p_course: courseId });
export const courseOutline = (courseId: string) => rpc<OutlineSection[]>('course_outline', { p_course: courseId });

const DAY = 86400000;

/** "Starts 3 Mar", "Started 3 Mar", or "No start date" — for labels. */
export function batchTiming(start: string | null): { label: string; started: boolean } {
  if (!start) return { label: 'Follows the course dates', started: true };
  const date = new Date(`${start}T00:00:00`);
  const text = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  const started = date.getTime() <= Date.now();
  return { label: `${started ? 'Started' : 'Starts'} ${text}`, started };
}

/**
 * When each week opens for a batch starting on `start` (docs/batches.md §5.2), for showing a
 * batch's timetable. `sections` in course order.
 */
export function batchWeekDates(
  sections: { id: string; release_at: string | null }[],
  courseStart: string | null,
  start: string | null,
): Map<string, Date | null> {
  const out = new Map<string, Date | null>();
  if (!start) {
    for (const s of sections) out.set(s.id, s.release_at ? new Date(s.release_at) : null);
    return out;
  }
  const startTs = Date.parse(`${start}T00:00:00Z`);
  const dated = sections.filter(s => s.release_at);
  if (dated.length) {
    const anchor = courseStart ? Date.parse(`${courseStart}T00:00:00Z`) : Math.min(...dated.map(s => Date.parse(s.release_at as string)));
    for (const s of sections) out.set(s.id, new Date(s.release_at ? startTs + (Date.parse(s.release_at) - anchor) : startTs));
  } else {
    sections.forEach((s, i) => out.set(s.id, new Date(startTs + i * 7 * DAY)));
  }
  return out;
}

/**
 * Each assignment's due date for the signed-in student, moved to their batch's timetable
 * (assignment id → due date). Courses that cannot be read (or before the batches update) are
 * left out, so callers fall back to the assignment's own date.
 */
export async function myDueDates(courseIds: string[]): Promise<Map<string, string | null>> {
  const schedules = await Promise.all(courseIds.map(id => myCourseSchedule(id).catch(() => null)));
  const out = new Map<string, string | null>();
  for (const s of schedules) for (const a of s?.assignments ?? []) out.set(a.id, a.due_at);
  return out;
}
