import { useCallback, useEffect, useMemo, useState } from 'react';
import { Users, Plus, Pencil, Trash2, CalendarDays, Loader2, Shuffle, Search, X, AlertTriangle, Lock } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  getCourseBatches, saveBatch, deleteBatch, setStudentBatch, placeWaitingStudents, batchTiming, BatchesNotSetUp,
} from '../../lib/batches';
import type { CourseBatches, CourseBatch } from '../../lib/batches';

interface Props {
  courseId: string;
}

const fullName = (p: { full_name: string | null; email: string | null }) => p.full_name || p.email || 'Unnamed';
const isFull = (b: CourseBatch) => b.capacity !== null && b.member_count >= b.capacity;

/**
 * A course's batches: admins create them, choose their teachers and move students; course staff
 * and batch teachers see them read-only. Students are placed automatically when they enrol.
 */
export default function CourseBatchesPanel({ courseId }: Props) {
  const { toast } = useToast();
  const [data, setData] = useState<CourseBatches | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<CourseBatch | 'new' | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await getCourseBatches(courseId));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the batches.');
    }
  }, [courseId]);
  useEffect(() => { setData(null); load(); }, [load]);

  const batchName = useMemo(() => new Map((data?.batches ?? []).map(b => [b.id, b.name])), [data]);
  const students = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.students ?? []).filter(s =>
      (filter === 'all' || (filter === 'waiting' ? !s.batch_id : s.batch_id === filter))
      && (!q || `${s.full_name ?? ''} ${s.email ?? ''}`.toLowerCase().includes(q)));
  }, [data, filter, search]);

  if (error) {
    return (
      <div role="alert" className={`flex items-start gap-2 text-sm rounded-xl px-4 py-3 border ${error === new BatchesNotSetUp().message ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-red-50 border-red-200 text-red-700'}`}>
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> <span>{error}</span>
      </div>
    );
  }
  if (!data) {
    return <p className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading batches…</p>;
  }

  const manage = data.can_manage;

  const move = async (userId: string, batchId: string) => {
    const target = data.batches.find(b => b.id === batchId);
    if (!target) return;
    if (isFull(target) && !window.confirm(`${target.name} is full (${target.member_count} of ${target.capacity}). Move this student there anyway?`)) return;
    setBusy(`move:${userId}`);
    try {
      await setStudentBatch(courseId, userId, batchId);
      await load();
      toast.success(`Moved to ${target.name}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not move the student.');
    } finally {
      setBusy('');
    }
  };

  const placeWaiting = async () => {
    setBusy('place');
    try {
      const n = await placeWaitingStudents(courseId);
      await load();
      if (n > 0) toast.success(`Placed ${n} student${n === 1 ? '' : 's'}`);
      else toast.warning('No batch has room. Add a batch, make one bigger, or open a closed one.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not place the students.');
    } finally {
      setBusy('');
    }
  };

  const remove = async (b: CourseBatch) => {
    if (!window.confirm(`Delete ${b.name}? Its ${b.member_count} student${b.member_count === 1 ? '' : 's'} will wait for a batch, and materials limited only to this batch will be hidden.`)) return;
    setBusy(`delete:${b.id}`);
    try {
      await deleteBatch(b.id);
      if (filter === b.id) setFilter('all');
      await load();
      toast.success(`${b.name} deleted`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete the batch.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Batches</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
            Run this course for several groups. Each batch has its own start date and teachers.
            New students are placed automatically in an open batch with room{manage ? '; you can move anyone' : ''}.
          </p>
        </div>
        {manage && (
          <button onClick={() => setEditing('new')} className="btn-primary flex items-center gap-2 text-sm">
            <Plus className="w-4 h-4" /> New batch
          </button>
        )}
      </div>

      {data.waiting_count > 0 && (
        <div className="flex items-center gap-3 flex-wrap rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 px-4 py-3">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <p className="flex-1 min-w-[200px] text-sm text-amber-900 dark:text-amber-200">
            <strong>{data.waiting_count} student{data.waiting_count === 1 ? ' is' : 's are'} waiting for a batch</strong> (every batch was full or closed when they enrolled). They see the course on its own dates until placed.
          </p>
          {manage && (
            <button onClick={placeWaiting} disabled={!!busy} className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50">
              {busy === 'place' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shuffle className="w-4 h-4" />} Place waiting students
            </button>
          )}
        </div>
      )}

      {data.batches.length === 0 ? (
        <div className="card p-8 text-center">
          <Users className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-2 font-medium text-slate-700 dark:text-slate-200">No batches yet</p>
          <p className="text-sm text-slate-500 mt-1">{manage ? 'Create the first batch to start placing students.' : 'An administrator can create batches for this course.'}</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.batches.map(b => {
            const timing = batchTiming(b.start_date);
            const pct = b.capacity ? Math.min(100, Math.round((b.member_count / b.capacity) * 100)) : 0;
            return (
              <div key={b.id} className="card p-4 flex flex-col gap-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">{b.name}</p>
                    <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5"><CalendarDays className="w-3.5 h-3.5" /> {timing.label}</p>
                  </div>
                  <div className="flex flex-wrap gap-1 justify-end">
                    {!b.is_open && <span className="badge bg-slate-100 text-slate-600 flex items-center gap-1"><Lock className="w-3 h-3" /> Closed</span>}
                    {isFull(b) && <span className="badge bg-amber-100 text-amber-800">{b.member_count > (b.capacity ?? 0) ? 'Over size' : 'Full'}</span>}
                  </div>
                </div>
                <div>
                  <p className="text-sm text-slate-700 dark:text-slate-200">
                    <strong>{b.member_count}</strong>{b.capacity ? ` of ${b.capacity}` : ''} student{(b.capacity ?? b.member_count) === 1 ? '' : 's'}{b.capacity ? '' : ' · no size limit'}
                  </p>
                  {b.capacity !== null && (
                    <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-navy-700 overflow-hidden" aria-hidden>
                      <div className={`h-full ${pct >= 100 ? 'bg-amber-500' : 'bg-sky-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div className="text-sm">
                  <p className="text-xs uppercase tracking-wide text-slate-400 mb-1">Teacher{b.teachers.length === 1 ? '' : 's'}</p>
                  {b.teachers.length === 0
                    ? <p className="text-slate-500 italic">No teacher yet</p>
                    : <p className="text-slate-700 dark:text-slate-200">{b.teachers.map(t => `${fullName(t)}${t.is_active ? '' : ' (inactive)'}`).join(', ')}</p>}
                </div>
                <div className="mt-auto flex items-center gap-2 pt-1">
                  <button onClick={() => setFilter(b.id)} className="text-xs font-semibold text-sky-700 hover:underline">View students</button>
                  {manage && (
                    <>
                      <button onClick={() => setEditing(b)} disabled={!!busy} className="ml-auto flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-navy-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-navy-700">
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button onClick={() => remove(b)} disabled={!!busy} aria-label={`Delete ${b.name}`} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50">
                        {busy === `delete:${b.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Students */}
      <div className="card">
        <div className="flex items-center gap-3 flex-wrap px-4 py-3 border-b border-slate-100 dark:border-navy-700">
          <p className="font-semibold text-slate-800 dark:text-white">Students <span className="text-slate-400 font-normal">({data.students.length})</span></p>
          <select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Show students" className="input-field !w-auto !py-1.5 text-sm">
            <option value="all">All batches</option>
            {data.batches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            {manage && <option value="waiting">Waiting for a batch</option>}
          </select>
          <div className="relative ml-auto">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search students" aria-label="Search students" className="input-field !py-1.5 pl-9 text-sm w-56" />
          </div>
        </div>
        {students.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-500">{data.students.length === 0 ? 'No students have enrolled yet.' : 'No students match.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-2 font-medium">Student</th>
                  <th className="px-4 py-2 font-medium">Progress</th>
                  <th className="px-4 py-2 font-medium hidden sm:table-cell">Enrolled</th>
                  <th className="px-4 py-2 font-medium">Batch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-navy-700">
                {students.map(s => (
                  <tr key={s.user_id}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-slate-800 dark:text-slate-100">{fullName(s)}</p>
                      {s.full_name && s.email && <p className="text-xs text-slate-500">{s.email}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{s.progress_percent}%</td>
                    <td className="px-4 py-2.5 text-slate-500 hidden sm:table-cell">{s.enrolled_at ? new Date(s.enrolled_at).toLocaleDateString() : '—'}</td>
                    <td className="px-4 py-2.5">
                      {manage && data.batches.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <select
                            value={s.batch_id ?? ''}
                            onChange={e => e.target.value && move(s.user_id, e.target.value)}
                            disabled={!!busy}
                            aria-label={`Batch for ${fullName(s)}`}
                            className={`input-field !w-auto !py-1 text-sm ${s.batch_id ? '' : '!border-amber-300 text-amber-800'}`}
                          >
                            {!s.batch_id && <option value="">Waiting…</option>}
                            {data.batches.map(b => (
                              <option key={b.id} value={b.id}>{b.name}{isFull(b) && b.id !== s.batch_id ? ' (full)' : ''}</option>
                            ))}
                          </select>
                          {busy === `move:${s.user_id}` && <Loader2 className="w-4 h-4 animate-spin text-sky-500" />}
                        </div>
                      ) : (
                        <span className={s.batch_id ? 'text-slate-700 dark:text-slate-200' : 'text-amber-700'}>{s.batch_id ? batchName.get(s.batch_id) : 'Waiting'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <BatchEditor
          courseId={courseId}
          batch={editing === 'new' ? null : editing}
          choices={data.teacher_choices}
          onClose={() => setEditing(null)}
          onSaved={async name => { setEditing(null); await load(); toast.success(`${name} saved`); }}
        />
      )}
    </div>
  );
}

function BatchEditor({ courseId, batch, choices, onClose, onSaved }: {
  courseId: string;
  batch: CourseBatch | null;
  choices: CourseBatches['teacher_choices'];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [name, setName] = useState(batch?.name ?? '');
  const [start, setStart] = useState(batch?.start_date ?? '');
  const [size, setSize] = useState(batch?.capacity ? String(batch.capacity) : '');
  const [open, setOpen] = useState(batch?.is_open ?? true);
  const [teachers, setTeachers] = useState<Set<string>>(new Set(batch?.teachers.map(t => t.id) ?? []));
  const [find, setFind] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Teachers already on the batch stay listed even if they are no longer a choice (inactive)
  const options = useMemo(() => {
    const extra = (batch?.teachers ?? []).filter(t => !choices.some(c => c.id === t.id));
    const q = find.trim().toLowerCase();
    return [...choices, ...extra].filter(t => !q || `${t.full_name ?? ''} ${t.email ?? ''}`.toLowerCase().includes(q));
  }, [choices, batch, find]);

  const save = async () => {
    const capacity = size.trim() ? Number(size) : null;
    if (!name.trim()) { setError('Give the batch a name.'); return; }
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) { setError('The size must be a whole number of at least 1, or empty for no limit.'); return; }
    setSaving(true);
    setError('');
    try {
      await saveBatch(courseId, { id: batch?.id, name: name.trim(), start_date: start || null, capacity, is_open: open, teacher_ids: [...teachers] });
      onSaved(name.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the batch.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={saving ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="batch-editor-title" className="relative bg-white dark:bg-navy-800 rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-navy-700">
          <h3 id="batch-editor-title" className="font-semibold text-slate-900 dark:text-white">{batch ? `Edit ${batch.name}` : 'New batch'}</h3>
          <button onClick={onClose} disabled={saving} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
          <div>
            <label htmlFor="batch-name" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Name</label>
            <input id="batch-name" value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="e.g. January 2027 batch" className="input-field" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="batch-start" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Start date</label>
              <input id="batch-start" type="date" value={start} onChange={e => setStart(e.target.value)} className="input-field" />
            </div>
            <div>
              <label htmlFor="batch-size" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Size</label>
              <input id="batch-size" type="number" min={1} inputMode="numeric" value={size} onChange={e => setSize(e.target.value)} placeholder="No limit" className="input-field" />
            </div>
          </div>
          <p className="text-xs text-slate-500 -mt-2">Its weeks open from the start date, keeping the course's spacing. Leave it empty to follow the course's own dates.</p>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input type="checkbox" checked={open} onChange={e => setOpen(e.target.checked)} className="mt-0.5 accent-sky-600" />
            <span>Open for new students <span className="block text-xs text-slate-500">When closed, new students are not placed here automatically (you can still move students in).</span></span>
          </label>
          <div>
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Teachers <span className="text-slate-400 font-normal">({teachers.size} chosen)</span></p>
            <input value={find} onChange={e => setFind(e.target.value)} placeholder="Find a teacher" aria-label="Find a teacher" className="input-field !py-1.5 text-sm mb-2" />
            <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-navy-600 divide-y divide-slate-100 dark:divide-navy-700">
              {options.length === 0
                ? <p className="px-3 py-3 text-sm text-slate-500">{choices.length === 0 ? 'No active teachers to choose from.' : 'No teachers match.'}</p>
                : options.map(t => (
                  <label key={t.id} className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-navy-700">
                    <input
                      type="checkbox"
                      checked={teachers.has(t.id)}
                      onChange={e => setTeachers(prev => { const next = new Set(prev); if (e.target.checked) next.add(t.id); else next.delete(t.id); return next; })}
                      className="accent-sky-600"
                    />
                    <span className="min-w-0">
                      <span className="block text-slate-800 dark:text-slate-100 truncate">{t.full_name || t.email}</span>
                      {t.full_name && t.email && <span className="block text-xs text-slate-500 truncate">{t.email}</span>}
                    </span>
                  </label>
                ))}
            </div>
            <p className="text-xs text-slate-500 mt-1">A teacher can teach several batches.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-100 dark:border-navy-700">
          <button onClick={onClose} disabled={saving} className="btn-ghost text-sm">Cancel</button>
          <button onClick={save} disabled={saving} className="btn-primary flex items-center gap-2 text-sm">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} {batch ? 'Save changes' : 'Create batch'}
          </button>
        </div>
      </div>
    </div>
  );
}
