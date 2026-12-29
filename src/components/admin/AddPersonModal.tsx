import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Copy, GraduationCap, Shield, UserPlus, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import { getCourseBatches, saveBatch, type CourseBatch } from '../../lib/batches';
import CoursePicker, { type PickerCourse } from './CoursePicker';

export type AddPersonKind = 'student' | 'teacher' | 'staff';

interface Props {
  kind: AddPersonKind;
  /** Admins may add staff and make someone a course's main teacher; co-admins may not. */
  isAdmin: boolean;
  onClose: () => void;
  /** Called after an account is created, to refresh the list behind the window. */
  onCreated: () => void;
}

interface CourseRow extends PickerCourse {
  teacher_id?: string | null;
  teacher?: { full_name: string | null; role: string } | null;
}

/** How a new teacher will teach one course. */
interface TeachPlan {
  mode: 'main' | 'batches' | null;
  batchIds: string[];
  /** null while loading. */
  batches: CourseBatch[] | null;
}

interface Result {
  name: string;
  email: string;
  password: string;
  emailSent: boolean;
  done: string[];
  failed: string[];
}

const TEXT = {
  student: {
    title: 'Add a student',
    intro: 'They get a welcome email with a link to set their own password.',
    courses: 'Enrol in courses',
    coursesHint: 'Optional. Type to search; you can pick several. Only published courses are listed.',
    button: 'Add student',
    Icon: GraduationCap,
  },
  teacher: {
    title: 'Add a teacher',
    intro: 'They get a welcome email with a link to set their own password.',
    courses: 'Courses they will teach',
    coursesHint: 'Optional. Type to search; you can pick several. Then choose how they teach each one.',
    button: 'Add teacher',
    Icon: BookOpen,
  },
  staff: {
    title: 'Add a staff member',
    intro: 'For people who run the school. They get a welcome email with a link to set their own password.',
    courses: '',
    coursesHint: '',
    button: 'Add staff member',
    Icon: Shield,
  },
} as const;

const STAFF_ROLES = [
  { value: 'co_admin', label: 'Co-admin', help: 'Manages students, teachers, enrolments, batches, certificates, payments, messages and FAQs. Cannot add admins or change site settings.' },
  { value: 'admin', label: 'Admin', help: 'Full control of the whole site, including settings, payments, courses and other admins.' },
] as const;

function generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#!';
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

const shortDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

export default function AddPersonModal({ kind, isAdmin, onClose, onCreated }: Props) {
  const t = TEXT[kind];
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [staffRole, setStaffRole] = useState<'co_admin' | 'admin'>('co_admin');
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(kind !== 'staff');
  const [selected, setSelected] = useState<string[]>([]);
  const [plans, setPlans] = useState<Record<string, TeachPlan>>({});
  const [planErrors, setPlanErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (kind === 'staff') return;
    // Students: published courses they can open. Teachers: every course still running,
    // drafts included (teachers often build a course before it opens). Organisation courses are
    // left out for teachers, because a new account is not yet a member of the organisation.
    const q = kind === 'student'
      ? supabase.from('courses').select('id, title, category, is_published')
          .eq('is_published', true).eq('is_archived', false).order('title')
      : supabase.from('courses').select('id, title, category, is_published, teacher_id, teacher:profiles!teacher_id(full_name, role)')
          .eq('is_archived', false).is('org_id', null).order('title');
    q.then(({ data, error }) => {
      if (error) toast.error('Could not load the course list.');
      const rows = (data ?? []) as unknown as CourseRow[];
      setCourses(rows.map(c => ({
        ...c,
        note: kind === 'teacher'
          ? (c.teacher?.role === 'teacher' && c.teacher.full_name ? `Taught by ${c.teacher.full_name}` : 'No main teacher yet')
          : null,
      })));
      setCoursesLoading(false);
    });
    // Load once per window; the toast helper is not a reason to load again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const byId = useMemo(() => new Map(courses.map(c => [c.id, c])), [courses]);
  const mainTeacherName = (c: CourseRow) => (c.teacher?.role === 'teacher' ? c.teacher.full_name || 'another teacher' : null);

  // Keep one teaching plan per chosen course, and load that course's batches when it is added
  const changeSelected = (ids: string[]) => {
    setSelected(ids);
    if (kind !== 'teacher') return;
    setPlans(prev => {
      const next: Record<string, TeachPlan> = {};
      for (const id of ids) next[id] = prev[id] ?? { mode: null, batchIds: [], batches: null };
      return next;
    });
    for (const id of ids) {
      if (plans[id]) continue;
      getCourseBatches(id)
        .then(info => info.batches)
        .catch(() => [] as CourseBatch[])
        .then(batches => {
          const course = byId.get(id);
          setPlans(prev => {
            if (!prev[id]) return prev;
            // Sensible start: a course with no main teacher gets this one; a course with exactly
            // one batch gets that batch. Replacing an existing main teacher is never pre-chosen.
            let mode: TeachPlan['mode'] = null;
            let batchIds: string[] = [];
            if (isAdmin && course && !mainTeacherName(course)) mode = 'main';
            else if (batches.length > 0) {
              mode = 'batches';
              if (batches.length === 1) batchIds = [batches[0].id];
            }
            return { ...prev, [id]: { mode, batchIds, batches } };
          });
        });
    }
  };

  const setPlan = (id: string, change: Partial<TeachPlan>) => {
    setPlans(prev => ({ ...prev, [id]: { ...prev[id], ...change } }));
    setPlanErrors(prev => { const n = { ...prev }; delete n[id]; return n; });
  };

  const validatePlans = () => {
    const errors: Record<string, string> = {};
    for (const id of selected) {
      const p = plans[id];
      if (!p || p.batches === null) errors[id] = 'Still loading this course. Try again in a moment.';
      else if (p.mode === 'batches' && p.batchIds.length === 0) errors[id] = 'Tick at least one batch.';
      else if (p.mode === null) {
        errors[id] = isAdmin || (p.batches?.length ?? 0) > 0
          ? 'Choose how they will teach this course.'
          : 'This course has no batches yet, so you cannot add a teacher to it here. Remove it, or create a batch first.';
      }
    }
    setPlanErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const assignTeaching = async (userId: string) => {
    const done: string[] = [];
    const failed: string[] = [];
    for (const id of selected) {
      const course = byId.get(id);
      const plan = plans[id];
      if (!course || !plan) continue;
      if (plan.mode === 'main') {
        const { data, error } = await supabase.from('courses').update({ teacher_id: userId }).eq('id', id).select('id');
        if (error || !data?.length) failed.push(`${course.title}: could not make them the main teacher`);
        else done.push(`${course.title} (main teacher)`);
        continue;
      }
      // Re-read the batches so teachers added by someone else in the meantime are kept
      let fresh: CourseBatch[] = [];
      try { fresh = (await getCourseBatches(id)).batches; } catch { /* reported below */ }
      for (const batchId of plan.batchIds) {
        const b = fresh.find(x => x.id === batchId);
        const label = `${course.title}: ${b?.name ?? plan.batches?.find(x => x.id === batchId)?.name ?? 'batch'}`;
        if (!b) { failed.push(`${label} (batch not found)`); continue; }
        try {
          await saveBatch(id, {
            id: b.id, name: b.name, start_date: b.start_date, capacity: b.capacity, is_open: b.is_open,
            teacher_ids: [...new Set([...b.teachers.map(x => x.id), userId])],
          });
          done.push(label);
        } catch (err) {
          failed.push(`${label} (${err instanceof Error ? err.message : 'could not add them'})`);
        }
      }
    }
    return { done, failed };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === 'teacher' && !validatePlans()) {
      toast.error('Check the courses: each one needs a choice.');
      return;
    }
    setSaving(true);
    const pw = password.trim() || generatePassword();
    const role = kind === 'staff' ? staffRole : kind;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-create-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          email: email.trim(),
          password: pw,
          temp_password: pw,
          full_name: name.trim(),
          role,
          // Only students are enrolled; a teacher's courses are set up below
          course_ids: kind === 'student' ? selected : [],
          send_welcome_email: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error || !body.user?.id) {
        const msg = String(body.error || 'Could not create the account.');
        toast.error(/already (been )?registered|already exists/i.test(msg) ? 'Someone with that email already has an account.' : msg);
        setSaving(false);
        return;
      }

      let done: string[] = [];
      let failed: string[] = [];
      if (kind === 'student') {
        const enrolled = new Set<string>(body.enrolled_courses ?? []);
        done = selected.filter(id => enrolled.has(id)).map(id => byId.get(id)?.title ?? 'Course');
        failed = selected.filter(id => !enrolled.has(id)).map(id => `${byId.get(id)?.title ?? 'Course'}: could not enrol them`);
      } else if (kind === 'teacher') {
        ({ done, failed } = await assignTeaching(body.user.id));
      }

      setResult({ name: name.trim(), email: email.trim(), password: pw, emailSent: !!body.welcome_email_sent, done, failed });
      onCreated();
    } catch {
      toast.error('Network error. Please try again.');
    }
    setSaving(false);
  };

  const reset = () => {
    setName(''); setEmail(''); setPassword(''); setSelected([]); setPlans({}); setPlanErrors({}); setResult(null);
  };

  const copy = (text: string, what: string) => {
    navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error('Could not copy. Select it and copy instead.'));
  };

  const roleLabel = kind === 'staff' ? (staffRole === 'admin' ? 'an admin' : 'a co-admin') : `a ${kind}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onKeyDown={e => { if (e.key === 'Escape' && !saving) onClose(); }}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !saving && onClose()} />
      <div role="dialog" aria-modal="true" aria-labelledby="add-person-title" className="relative bg-white dark:bg-navy-800 rounded-2xl shadow-2xl w-full max-w-xl p-6 animate-slide-up max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-900/30 text-sky-600 flex items-center justify-center shrink-0">
              <t.Icon className="w-5 h-5" />
            </div>
            <div>
              <h3 id="add-person-title" className="text-xl font-bold text-gray-900 dark:text-white">{result ? 'Account created' : t.title}</h3>
              {!result && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t.intro}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-navy-700" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        {result ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 p-3 flex items-start gap-2.5">
              <Check className="w-5 h-5 text-emerald-600 shrink-0" />
              <p className="text-sm text-emerald-800 dark:text-emerald-200"><strong>{result.name}</strong> has been added as {roleLabel}.</p>
            </div>

            <div className="rounded-xl border border-gray-200 dark:border-navy-600 divide-y divide-gray-100 dark:divide-navy-700">
              {[{ label: 'Login email', value: result.email }, { label: 'Temporary password', value: result.password }].map(row => (
                <div key={row.label} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500 dark:text-gray-400">{row.label}</p>
                    <p className="text-sm font-mono text-gray-900 dark:text-white break-all">{row.value}</p>
                  </div>
                  <button type="button" onClick={() => copy(row.value, row.label)} className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-navy-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-navy-700">
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              ))}
            </div>

            <p className={`text-sm ${result.emailSent ? 'text-gray-600 dark:text-gray-300' : 'text-amber-700 dark:text-amber-300'}`}>
              {result.emailSent
                ? 'A welcome email is on its way with a link to set their own password. They can also sign in with the details above.'
                : 'The welcome email could not be sent. Give them the login details above yourself.'}
            </p>

            {result.done.length > 0 && (
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1">{kind === 'student' ? 'Enrolled in' : 'Teaching'}</p>
                <ul className="text-sm text-gray-600 dark:text-gray-300 list-disc pl-5 space-y-0.5">
                  {result.done.map(d => <li key={d}>{d}</li>)}
                </ul>
              </div>
            )}
            {result.failed.length > 0 && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3">
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-200 mb-1">Not done, please finish these yourself</p>
                <ul className="text-sm text-amber-800 dark:text-amber-200 list-disc pl-5 space-y-0.5">
                  {result.failed.map(f => <li key={f}>{f}</li>)}
                </ul>
                <p className="text-xs text-amber-700 dark:text-amber-300 mt-1.5">
                  {kind === 'student' ? 'Use the Enrolments page.' : 'Use the Courses page (main teacher) or the Batches page.'}
                </p>
              </div>
            )}

            <div className="flex gap-3 justify-end pt-1">
              <button type="button" onClick={reset} className="px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-navy-600 rounded-xl hover:bg-gray-50 dark:hover:bg-navy-700">
                Add another
              </button>
              <button type="button" onClick={onClose} className="btn-primary text-sm py-2.5 px-6">Done</button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ap-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Full name <span className="text-red-500">*</span></label>
                <input id="ap-name" type="text" value={name} onChange={e => setName(e.target.value)} className="input-field" placeholder="Jane Smith" required autoFocus />
              </div>
              <div>
                <label htmlFor="ap-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Email <span className="text-red-500">*</span></label>
                <input id="ap-email" type="email" value={email} onChange={e => setEmail(e.target.value)} className="input-field" placeholder="jane@example.com" required />
              </div>
            </div>

            <div>
              <label htmlFor="ap-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Password <span className="text-xs text-gray-400 font-normal">(optional, made for you if left empty)</span>
              </label>
              <input id="ap-password" type="text" value={password} onChange={e => setPassword(e.target.value)} className="input-field font-mono text-sm" placeholder="Leave empty to make one" minLength={8} autoComplete="new-password" />
            </div>

            {kind === 'staff' && (
              <fieldset>
                <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Role</legend>
                <div className="grid sm:grid-cols-2 gap-2">
                  {STAFF_ROLES.map(r => (
                    <label key={r.value} className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${staffRole === r.value ? 'border-sky-400 bg-sky-50 dark:bg-sky-900/20' : 'border-gray-200 dark:border-navy-600 hover:bg-gray-50 dark:hover:bg-navy-700'}`}>
                      <input type="radio" name="ap-staff-role" value={r.value} checked={staffRole === r.value} onChange={() => setStaffRole(r.value)} className="mt-0.5" />
                      <span>
                        <span className="block text-sm font-semibold text-gray-900 dark:text-white">{r.label}</span>
                        <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{r.help}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {kind !== 'staff' && (
              <div>
                <p className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-0.5">{t.courses}</p>
                <p className="text-xs text-gray-400 mb-1.5">{t.coursesHint}</p>
                <CoursePicker
                  label={t.courses}
                  courses={courses}
                  selected={selected}
                  onChange={changeSelected}
                  loading={coursesLoading}
                  emptyText={kind === 'student' ? 'No published courses yet.' : 'No courses yet.'}
                />
              </div>
            )}

            {kind === 'teacher' && selected.length > 0 && (
              <div className="space-y-2.5">
                {selected.map(id => {
                  const c = byId.get(id);
                  const p = plans[id];
                  if (!c || !p) return null;
                  const current = mainTeacherName(c);
                  const err = planErrors[id];
                  return (
                    <div key={id} className={`rounded-xl border p-3 ${err ? 'border-red-300 dark:border-red-800' : 'border-gray-200 dark:border-navy-600'}`}>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">{c.title}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                        {current ? `Main teacher now: ${current}` : 'No main teacher yet'}
                        {' · '}
                        {p.batches === null ? 'loading batches…' : p.batches.length === 0 ? 'no batches' : `${p.batches.length} batch${p.batches.length === 1 ? '' : 'es'}`}
                      </p>

                      {p.batches !== null && (
                        <div className="space-y-1.5">
                          {isAdmin && (
                            <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                              <input type="radio" name={`ap-mode-${id}`} checked={p.mode === 'main'} onChange={() => setPlan(id, { mode: 'main' })} className="mt-0.5" />
                              <span>
                                Main teacher of the whole course
                                {current && <span className="block text-xs text-amber-700 dark:text-amber-300">{current} will no longer be the main teacher.</span>}
                              </span>
                            </label>
                          )}
                          {p.batches.length > 0 && (
                            <>
                              <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                                <input
                                  type="radio" name={`ap-mode-${id}`} checked={p.mode === 'batches'} className="mt-0.5"
                                  onChange={() => setPlan(id, { mode: 'batches', batchIds: p.batchIds.length ? p.batchIds : p.batches!.length === 1 ? [p.batches![0].id] : [] })}
                                />
                                <span>Teach chosen batches{current ? ` (${current} stays the main teacher)` : ''}</span>
                              </label>
                              {p.mode === 'batches' && (
                                <div className="pl-6 space-y-1">
                                  {p.batches.map(b => {
                                    const on = p.batchIds.includes(b.id);
                                    const details = [
                                      b.start_date ? `starts ${shortDate(b.start_date)}` : 'no start date',
                                      b.teachers.length ? `with ${b.teachers.map(x => x.full_name || x.email).join(', ')}` : 'no teacher yet',
                                    ].join(' · ');
                                    return (
                                      <label key={b.id} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                                        <input
                                          type="checkbox" checked={on} className="mt-0.5 rounded"
                                          onChange={() => setPlan(id, { batchIds: on ? p.batchIds.filter(x => x !== b.id) : [...p.batchIds, b.id] })}
                                        />
                                        <span>{b.name} <span className="text-xs text-gray-400">({details})</span></span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                          {!isAdmin && p.batches.length === 0 && (
                            <p className="text-xs text-gray-500 dark:text-gray-400">This course has no batches yet. Create one on the Batches page, then add this teacher to it there.</p>
                          )}
                        </div>
                      )}
                      {err && <p className="text-xs text-red-600 dark:text-red-400 mt-1.5" role="alert">{err}</p>}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex gap-3 justify-end pt-2">
              <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-navy-600 rounded-xl hover:bg-gray-50 dark:hover:bg-navy-700">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn-primary text-sm py-2.5 px-6 disabled:opacity-60 flex items-center gap-2">
                {saving
                  ? <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Adding…</>
                  : <><UserPlus className="w-4 h-4" /> {t.button}</>}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
