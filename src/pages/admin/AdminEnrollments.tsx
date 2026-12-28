import { useState, useEffect } from 'react';
import { Search, Plus, Trash2, Users } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { adminNavItems } from './adminNav';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import ProgressBar from '../../components/ui/ProgressBar';
import type { Enrollment, Profile, Course } from '../../types';

/** One student in one course. They can be in either enrolment table, or both. */
type EnrolmentRow = Enrollment & { legacyId: string | null; currentId: string | null; source: string };

export default function AdminEnrollments() {
  const [enrollments, setEnrollments] = useState<EnrolmentRow[]>([]);
  const [students, setStudents] = useState<Profile[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<EnrolmentRow | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ student_id: '', course_id: '' });
  const [adding, setAdding] = useState(false);
  const { toast } = useToast();

  const fetchData = async () => {
    // Both tables: the older one (admin enrolments so far) and the one the website, free sign-ups,
    // co-admins and payments use. Names are looked up separately, so neither table needs a join.
    const [legacyRes, currentRes, studRes, coursRes] = await Promise.all([
      supabase.from('enrollments').select('id, student_id, course_id, enrolled_at, completed_at, progress_percent'),
      supabase.from('course_enrollments').select('id, user_id, course_id, enrolled_at, completed_at, progress_percent, enrollment_type, payment_status'),
      supabase.from('profiles').select('*').eq('role', 'student'),
      supabase.from('courses').select('id, title, is_published'),
    ]);
    const rows = new Map<string, EnrolmentRow>();
    for (const e of legacyRes.data ?? []) {
      rows.set(`${e.student_id}:${e.course_id}`, { ...e, legacyId: e.id, currentId: null, source: 'Added by admin' } as EnrolmentRow);
    }
    for (const e of currentRes.data ?? []) {
      const key = `${e.user_id}:${e.course_id}`;
      const source = e.payment_status === 'pending' ? 'Payment pending' : e.payment_status === 'refunded' ? 'Refunded'
        : e.enrollment_type === 'paid' ? 'Paid' : e.enrollment_type === 'free' ? 'Free sign-up' : 'Added by staff';
      const old = rows.get(key);
      rows.set(key, {
        ...(old ?? {}), id: key, student_id: e.user_id, course_id: e.course_id,
        enrolled_at: old?.enrolled_at && old.enrolled_at < e.enrolled_at ? old.enrolled_at : e.enrolled_at,
        completed_at: e.completed_at ?? old?.completed_at ?? null,
        progress_percent: Math.max(e.progress_percent ?? 0, old?.progress_percent ?? 0),
        legacyId: old?.legacyId ?? null, currentId: e.id, source,
      } as EnrolmentRow);
    }
    const ids = [...new Set([...rows.values()].map(r => r.student_id))];
    const { data: people } = ids.length ? await supabase.from('profiles').select('id, full_name, email').in('id', ids) : { data: [] };
    const personOf = new Map((people ?? []).map(x => [x.id, x]));
    const courseOf = new Map((coursRes.data ?? []).map(c => [c.id, c]));
    setEnrollments([...rows.values()]
      .map(r => ({ ...r, id: `${r.student_id}:${r.course_id}`, student: personOf.get(r.student_id) as Profile | undefined, course: courseOf.get(r.course_id) as Course | undefined }))
      .sort((a, b) => Date.parse(b.enrolled_at) - Date.parse(a.enrolled_at)));
    if (legacyRes.error || currentRes.error) toast.error('Some enrolments could not be loaded.');
    if (studRes.data) setStudents(studRes.data as Profile[]);
    if (coursRes.data) setCourses(coursRes.data.filter(c => c.is_published) as Course[]);
    setLoading(false);
  };

  useEffect(() => { fetchData(); }, []);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    // Remove it from whichever tables hold it, or the student keeps access through the other one
    const results = await Promise.all([
      deleteTarget.legacyId ? supabase.from('enrollments').delete().eq('id', deleteTarget.legacyId) : Promise.resolve({ error: null }),
      deleteTarget.currentId ? supabase.from('course_enrollments').delete().eq('id', deleteTarget.currentId) : Promise.resolve({ error: null }),
    ]);
    if (results.some(r => r.error)) toast.error('Could not remove the enrolment completely. Please try again.');
    else toast.success('Enrolment removed');
    setDeleteTarget(null);
    fetchData();
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    if (enrollments.some(r => r.student_id === addForm.student_id && r.course_id === addForm.course_id)) {
      toast.error('This student is already enrolled in that course.');
      setAdding(false);
      return;
    }
    // Into both tables, like a paid purchase, so every page and the access checks agree
    const { error } = await supabase.from('course_enrollments').insert({
      user_id: addForm.student_id, course_id: addForm.course_id,
      enrollment_type: 'admin_granted', payment_status: 'not_required', amount_paid: 0,
    });
    if (!error) {
      await supabase.from('enrollments').insert({ student_id: addForm.student_id, course_id: addForm.course_id });
      toast.success('Student enrolled'); setShowAdd(false); setAddForm({ student_id: '', course_id: '' }); fetchData();
    } else toast.error('Enrolment failed. The student may already be enrolled.');
    setAdding(false);
  };

  const filtered = enrollments.filter(e => {
    const student = e.student as { full_name?: string; email?: string } | undefined;
    const course = e.course as { title?: string } | undefined;
    const q = search.toLowerCase();
    return !search || student?.full_name?.toLowerCase().includes(q) || student?.email?.toLowerCase().includes(q) || course?.title?.toLowerCase().includes(q);
  });

  return (
    <DashboardLayout navItems={adminNavItems} title="Enrolments" subtitle="Manage all student enrolments">
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input type="text" placeholder="Search enrolments..." value={search} onChange={e => setSearch(e.target.value)} className="input-field pl-9 py-2 text-sm" />
          </div>
          <button onClick={() => setShowAdd(true)} className="btn-primary text-sm py-2 flex items-center gap-2">
            <Plus className="w-4 h-4" /> Enrol Student
          </button>
        </div>

        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-gray-50 dark:bg-navy-700/50 border-b border-gray-100 dark:border-navy-700">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Student</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase hidden md:table-cell">Course</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase hidden lg:table-cell">Progress</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase hidden sm:table-cell">Enrolled</th>
                  <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-navy-700">
                {loading ? Array.from({ length: 5 }).map((_, i) => <tr key={i}>{[1,2,3,4,5].map(j => <td key={j} className="px-4 py-3"><div className="h-4 bg-gray-200 dark:bg-navy-700 rounded animate-pulse" /></td>)}</tr>) :
                filtered.map(e => {
                  const student = e.student as { full_name?: string; email?: string } | undefined;
                  const course = e.course as { title?: string } | undefined;
                  return (
                    <tr key={e.id} className="hover:bg-gray-50 dark:hover:bg-navy-700/30 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900 dark:text-white text-sm">{student?.full_name || '—'}</p>
                        <p className="text-xs text-gray-400">{student?.email}</p>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300 hidden md:table-cell">
                        {course?.title || '—'}
                        <span className="block text-xs text-gray-400">{e.source}</span>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        <div className="flex items-center gap-2 w-32">
                          <ProgressBar value={e.progress_percent} size="sm" />
                          <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">{e.progress_percent}%</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 hidden sm:table-cell">{new Date(e.enrolled_at).toLocaleDateString('en-AU')}</td>
                      <td className="px-4 py-3 text-right">
                        <button onClick={() => setDeleteTarget(e)} className="p-1.5 rounded-lg text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!loading && filtered.length === 0 && (
              <div className="text-center py-12">
                <Users className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                <p className="text-gray-500 dark:text-gray-400 text-sm">No enrolments found</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowAdd(false)} />
          <div className="relative bg-white dark:bg-navy-800 rounded-2xl shadow-2xl w-full max-w-md p-6 animate-slide-up">
            <h3 className="font-playfair text-xl font-bold text-gray-900 dark:text-white mb-5">Enrol Student</h3>
            <form onSubmit={handleAdd} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Student</label>
                <select value={addForm.student_id} onChange={e => setAddForm(f => ({ ...f, student_id: e.target.value }))} className="input-field" required>
                  <option value="">Select student...</option>
                  {students.map(s => <option key={s.id} value={s.id}>{s.full_name || s.email}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Course</label>
                <select value={addForm.course_id} onChange={e => setAddForm(f => ({ ...f, course_id: e.target.value }))} className="input-field" required>
                  <option value="">Select course...</option>
                  {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-sm border border-gray-200 dark:border-navy-600 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-navy-700 transition-colors">Cancel</button>
                <button type="submit" disabled={adding} className="btn-primary text-sm py-2 disabled:opacity-60">{adding ? 'Enrolling...' : 'Enrol'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog isOpen={!!deleteTarget} title="Remove Enrolment" message="Remove this student from the course? Their progress will be lost." onConfirm={handleDelete} onCancel={() => setDeleteTarget(null)} confirmText="Remove" />
    </DashboardLayout>
  );
}
