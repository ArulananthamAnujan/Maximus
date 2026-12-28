import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UsersRound, CalendarDays, Loader2, Plus, Pencil, Trash2, X, FileText, Link as LinkIcon, Video, AlertTriangle, ClipboardList } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { teacherNavItems } from './teacherNav';
import SubmissionsModal from '../../components/course/SubmissionsModal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  myTeachingBatches, getCourseBatches, saveBatchLesson, deleteBatchLesson, batchTiming, batchWeekDates,
} from '../../lib/batches';
import type { TeachingBatch, BatchStudent } from '../../lib/batches';
import type { WsAssignment } from '../../lib/workspace';
import { hasOwnNumber, weekLabel } from '../../lib/weekLabel';

interface Week { id: string; title: string; order_index: number; release_at: string | null }
interface Material { id: string; title: string; type: string; content: string | null; url: string | null; section_id: string; created_by: string | null }
type Tab = 'timetable' | 'students' | 'materials' | 'assignments';
type MaterialType = 'text' | 'video' | 'link';

const dateLabel = (d: Date | null) => d ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Open now';
const typeIcon = (t: string) => (t === 'video' ? Video : t === 'link' ? LinkIcon : FileText);

/** A teacher's batches: timetable, students, batch materials and marking. */
export default function TeacherBatches() {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const [batches, setBatches] = useState<TeachingBatch[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    myTeachingBatches().then(setBatches).catch(e => setError(e instanceof Error ? e.message : 'Could not load your batches.'));
  }, []);

  const selected = batches?.find(b => b.id === params.get('batch')) ?? batches?.[0] ?? null;

  return (
    <DashboardLayout navItems={teacherNavItems} title="My Batches" subtitle="The groups you teach, their timetable, students and materials">
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm rounded-xl px-4 py-3 border bg-amber-50 border-amber-200 text-amber-900"><AlertTriangle className="w-4 h-4 mt-0.5" /> {error}</p>
      ) : !batches ? (
        <p className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading your batches…</p>
      ) : batches.length === 0 ? (
        <div className="card p-10 text-center">
          <UsersRound className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="mt-3 font-medium text-slate-700 dark:text-slate-200">You are not teaching any batches yet</p>
          <p className="text-sm text-slate-500 mt-1">When an administrator adds you to a batch, it appears here.</p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px,1fr] items-start">
          <nav aria-label="Your batches" className="card divide-y divide-slate-100 dark:divide-navy-700">
            {batches.map(b => {
              const active = b.id === selected?.id;
              return (
                <button key={b.id} onClick={() => setParams({ batch: b.id })} aria-current={active ? 'true' : undefined}
                  className={`w-full text-left px-4 py-3 transition-colors ${active ? 'bg-sky-50 dark:bg-sky-900/20 border-l-2 border-sky-500' : 'hover:bg-slate-50 dark:hover:bg-navy-700/40 border-l-2 border-transparent'}`}>
                  <p className="text-xs text-slate-500 truncate">{b.course_title}</p>
                  <p className="font-semibold text-slate-800 dark:text-white truncate">{b.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{batchTiming(b.start_date).label} · {b.member_count} student{b.member_count === 1 ? '' : 's'}</p>
                </button>
              );
            })}
          </nav>
          {selected && profile && <BatchDetail key={selected.id} batch={selected} myBatches={batches.filter(b => b.course_id === selected.course_id)} me={profile.id} />}
        </div>
      )}
    </DashboardLayout>
  );
}

function BatchDetail({ batch, myBatches, me }: { batch: TeachingBatch; myBatches: TeachingBatch[]; me: string }) {
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>('timetable');
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [courseStart, setCourseStart] = useState<string | null>(null);
  const [students, setStudents] = useState<BatchStudent[] | null>(null);
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [assignments, setAssignments] = useState<WsAssignment[]>([]);
  const [editing, setEditing] = useState<Material | 'new' | null>(null);
  const [marking, setMarking] = useState<WsAssignment | null>(null);

  const loadMaterials = useCallback(async () => {
    const { data: links } = await supabase.from('lesson_batches').select('lesson_id').eq('batch_id', batch.id);
    const ids = (links ?? []).map(l => l.lesson_id as string);
    if (!ids.length) { setMaterials([]); return; }
    const { data } = await supabase.from('lessons').select('id, title, type, content, url, section_id, created_by').in('id', ids).order('order_index');
    setMaterials((data ?? []) as Material[]);
  }, [batch.id]);

  useEffect(() => {
    supabase.from('courses').select('start_date').eq('id', batch.course_id).maybeSingle()
      .then(({ data }) => setCourseStart((data?.start_date as string | null) ?? null));
    supabase.from('sections').select('id, title, order_index, release_at').eq('course_id', batch.course_id).order('order_index')
      .then(({ data }) => setWeeks((data ?? []) as Week[]));
    supabase.from('assignments')
      .select('id, course_id, section_id, kind, title, description, brief_html, rubric, resources, estimated_minutes, due_date, total_points, is_published, order_index')
      .eq('course_id', batch.course_id).eq('is_published', true).order('order_index')
      .then(({ data }) => setAssignments((data ?? []) as WsAssignment[]));
    getCourseBatches(batch.course_id)
      .then(d => setStudents(d.students.filter(s => s.batch_id === batch.id)))
      .catch(() => setStudents([]));
    loadMaterials();
  }, [batch.course_id, batch.id, loadMaterials]);

  const dates = useMemo(() => batchWeekDates(weeks, courseStart, batch.start_date), [weeks, courseStart, batch.start_date]);
  const weekTitle = useMemo(() => new Map(weeks.map((w, i) => [w.id, weekLabel(i, w.title)])), [weeks]);
  // Due dates move with the batch the same way its weeks do
  const anchor = useMemo(() => courseStart ? Date.parse(`${courseStart}T00:00:00Z`)
    : weeks.some(w => w.release_at) ? Math.min(...weeks.filter(w => w.release_at).map(w => Date.parse(w.release_at as string))) : null, [courseStart, weeks]);
  const dueFor = (a: WsAssignment) => {
    if (!a.due_date) return null;
    if (!batch.start_date || anchor === null) return new Date(a.due_date);
    return new Date(Date.parse(`${batch.start_date}T00:00:00Z`) + (Date.parse(a.due_date) - anchor));
  };

  const remove = async (m: Material) => {
    if (!window.confirm(`Delete "${m.title}"? Students in this batch will no longer see it.`)) return;
    try {
      await deleteBatchLesson(m.id);
      await loadMaterials();
      toast.success('Material deleted');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete the material.');
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'timetable', label: 'Timetable' },
    { id: 'students', label: `Students${students ? ` (${students.length})` : ''}` },
    { id: 'materials', label: `Batch materials${materials ? ` (${materials.length})` : ''}` },
    { id: 'assignments', label: 'Assignments' },
  ];

  return (
    <div className="space-y-4 min-w-0">
      <div className="card p-5">
        <p className="text-xs text-slate-500">{batch.course_title}</p>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{batch.name}</h2>
        <p className="text-sm text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
          <CalendarDays className="w-4 h-4" /> {batchTiming(batch.start_date).label}
          <span aria-hidden>·</span> {batch.member_count}{batch.capacity ? ` of ${batch.capacity}` : ''} students
        </p>
      </div>

      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-navy-700">
        {tabs.map(t => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 -mb-px ${tab === t.id ? 'border-sky-500 text-sky-700 dark:text-sky-300' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'timetable' && (
        <div className="card divide-y divide-slate-100 dark:divide-navy-700">
          {weeks.length === 0 ? <p className="px-4 py-6 text-sm text-slate-500">This course has no weeks yet.</p> : weeks.map((w, i) => {
            const d = dates.get(w.id) ?? null;
            const open = !d || d.getTime() <= Date.now();
            return (
              <div key={w.id} className="flex items-center gap-3 px-4 py-3">
                <span className={`w-2 h-2 rounded-full shrink-0 ${open ? 'bg-emerald-500' : 'bg-slate-300'}`} aria-hidden />
                <p className="flex-1 min-w-0 text-sm text-slate-800 dark:text-slate-100 truncate">{hasOwnNumber(w.title) ? w.title : <><span className="text-slate-400">Week {i + 1}</span> · {w.title}</>}</p>
                <p className={`text-sm shrink-0 ${open ? 'text-emerald-700' : 'text-slate-500'}`}>{open ? (d ? `Opened ${dateLabel(d)}` : 'Open now') : `Opens ${dateLabel(d)}`}</p>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'students' && (
        <div className="card">
          {!students ? <p className="px-4 py-6 text-sm text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
            : students.length === 0 ? <p className="px-4 py-6 text-sm text-slate-500">No students in this batch yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-2 font-medium">Student</th><th className="px-4 py-2 font-medium">Progress</th><th className="px-4 py-2 font-medium hidden sm:table-cell">Enrolled</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-navy-700">
                  {students.map(s => (
                    <tr key={s.user_id}>
                      <td className="px-4 py-2.5"><p className="font-medium text-slate-800 dark:text-slate-100">{s.full_name || s.email}</p>{s.full_name && <p className="text-xs text-slate-500">{s.email}</p>}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="w-24 h-1.5 rounded-full bg-slate-100 dark:bg-navy-700 overflow-hidden" aria-hidden><div className="h-full bg-sky-500" style={{ width: `${s.progress_percent}%` }} /></div>
                          <span className="text-slate-600 dark:text-slate-300">{s.progress_percent}%</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 hidden sm:table-cell">{s.enrolled_at ? new Date(s.enrolled_at).toLocaleDateString() : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'materials' && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 flex-wrap">
            <p className="flex-1 min-w-[220px] text-sm text-slate-500">Extra notes, video links and web links for this batch only. Students see them in their week, alongside the course's own lessons.</p>
            <button onClick={() => setEditing('new')} disabled={weeks.length === 0} className="btn-primary flex items-center gap-2 text-sm"><Plus className="w-4 h-4" /> Add material</button>
          </div>
          <div className="card divide-y divide-slate-100 dark:divide-navy-700">
            {!materials ? <p className="px-4 py-6 text-sm text-slate-500">Loading…</p>
              : materials.length === 0 ? <p className="px-4 py-6 text-sm text-slate-500">No batch materials yet.</p>
              : materials.map(m => {
                const Icon = typeIcon(m.type);
                const mine = m.created_by === me;
                return (
                  <div key={m.id} className="flex items-center gap-3 px-4 py-3">
                    <Icon className="w-4 h-4 text-sky-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">{m.title}</p>
                      <p className="text-xs text-slate-500 truncate">{weekTitle.get(m.section_id) ?? 'Week'}{mine ? '' : ' · added by someone else'}</p>
                    </div>
                    {mine && (
                      <>
                        <button onClick={() => setEditing(m)} className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-navy-600 text-slate-600 hover:bg-slate-50"><Pencil className="w-3 h-3" /> Edit</button>
                        <button onClick={() => remove(m)} aria-label={`Delete ${m.title}`} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"><Trash2 className="w-3.5 h-3.5" /></button>
                      </>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {tab === 'assignments' && (
        <div className="card divide-y divide-slate-100 dark:divide-navy-700">
          {assignments.length === 0 ? <p className="px-4 py-6 text-sm text-slate-500">This course has no published assignments.</p> : assignments.map(a => {
            const due = dueFor(a);
            return (
              <div key={a.id} className="flex items-center gap-3 px-4 py-3">
                <ClipboardList className="w-4 h-4 text-sky-600 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">{a.title}</p>
                  <p className="text-xs text-slate-500">{due ? `Due ${dateLabel(due)} for this batch` : 'No due date'}</p>
                </div>
                <button onClick={() => setMarking(a)} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white">Submissions</button>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <MaterialEditor
          material={editing === 'new' ? null : editing}
          courseId={batch.course_id}
          weeks={weeks}
          batches={myBatches}
          defaultBatch={batch.id}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await loadMaterials(); toast.success('Material saved'); }}
        />
      )}
      {marking && (
        <SubmissionsModal assignment={marking} allowAi={false} onClose={() => setMarking(null)} onChanged={() => {}} />
      )}
    </div>
  );
}

function MaterialEditor({ material, courseId, weeks, batches, defaultBatch, onClose, onSaved }: {
  material: Material | null;
  courseId: string;
  weeks: Week[];
  batches: TeachingBatch[];
  defaultBatch: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(material?.title ?? '');
  const [type, setType] = useState<MaterialType>((['text', 'video', 'link'].includes(material?.type ?? '') ? material?.type : 'text') as MaterialType);
  const [section, setSection] = useState(material?.section_id ?? weeks[0]?.id ?? '');
  const [content, setContent] = useState(material?.content ?? '');
  const [url, setUrl] = useState(material?.url ?? '');
  const [chosen, setChosen] = useState<Set<string>>(new Set([defaultBatch]));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // An existing material keeps the batches it is limited to
  useEffect(() => {
    if (!material) return;
    supabase.from('lesson_batches').select('batch_id').eq('lesson_id', material.id)
      .then(({ data }) => { if (data?.length) setChosen(new Set(data.map(r => r.batch_id as string))); });
  }, [material]);

  const save = async () => {
    if (!title.trim()) { setError('Give the material a title.'); return; }
    if (type !== 'text' && !/^https:\/\/\S+$/i.test(url.trim())) { setError('Add a secure link that starts with https://'); return; }
    if (chosen.size === 0) { setError('Choose at least one batch.'); return; }
    setSaving(true);
    setError('');
    try {
      await saveBatchLesson({ lessonId: material?.id, courseId, sectionId: section, title: title.trim(), type, content, url: url.trim(), batchIds: [...chosen] });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the material.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={saving ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="material-title" className="relative bg-white dark:bg-navy-800 rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-navy-700">
          <h3 id="material-title" className="font-semibold text-slate-900 dark:text-white">{material ? 'Edit material' : 'Add material for your batch'}</h3>
          <button onClick={onClose} disabled={saving} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
          <div>
            <label htmlFor="m-week" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Week</label>
            <select id="m-week" value={section} onChange={e => setSection(e.target.value)} className="input-field">
              {weeks.map((w, i) => <option key={w.id} value={w.id}>{weekLabel(i, w.title)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="m-title" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Title</label>
            <input id="m-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Extra practice: list comprehensions" className="input-field" />
          </div>
          <div role="radiogroup" aria-label="Type" className="grid grid-cols-3 gap-2">
            {([['text', 'Notes', FileText], ['video', 'Video link', Video], ['link', 'Web link', LinkIcon]] as const).map(([value, label, Icon]) => (
              <button key={value} type="button" role="radio" aria-checked={type === value} onClick={() => setType(value)}
                className={`flex items-center justify-center gap-1.5 rounded-lg border-2 px-2 py-2 text-sm ${type === value ? 'border-sky-500 bg-sky-50 text-sky-800' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}>
                <Icon className="w-4 h-4" /> {label}
              </button>
            ))}
          </div>
          {type !== 'text' && (
            <div>
              <label htmlFor="m-url" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{type === 'video' ? 'Video link (YouTube, Vimeo…)' : 'Link'}</label>
              <input id="m-url" type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" className="input-field" />
            </div>
          )}
          <div>
            <label htmlFor="m-content" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{type === 'text' ? 'Notes' : 'Note for students (optional)'}</label>
            <textarea id="m-content" value={content} onChange={e => setContent(e.target.value)} rows={type === 'text' ? 8 : 3} className="input-field" />
          </div>
          {batches.length > 1 && (
            <div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Show to</p>
              <div className="space-y-1.5">
                {batches.map(b => (
                  <label key={b.id} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                    <input type="checkbox" checked={chosen.has(b.id)} className="accent-sky-600"
                      onChange={e => setChosen(prev => { const next = new Set(prev); if (e.target.checked) next.add(b.id); else next.delete(b.id); return next; })} />
                    {b.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-100 dark:border-navy-700">
          <button onClick={onClose} disabled={saving} className="btn-ghost text-sm">Cancel</button>
          <button onClick={save} disabled={saving} className="btn-primary flex items-center gap-2 text-sm">{saving && <Loader2 className="w-4 h-4 animate-spin" />} Save</button>
        </div>
      </div>
    </div>
  );
}
