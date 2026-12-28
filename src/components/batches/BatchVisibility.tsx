import { useEffect, useState } from 'react';
import { Loader2, UsersRound, AlertTriangle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { setContentBatches } from '../../lib/batches';
import { useToast } from '../../contexts/ToastContext';

interface Props {
  courseId: string;
  kind: 'lesson' | 'assignment';
  id: string;
  /** Called after a change is saved. */
  onSaved?: () => void;
}

/**
 * "Who can see this": all of the course's batches (the default) or only chosen ones. Shows
 * nothing when the course has no batches, or before the batches database update has been run.
 */
export default function BatchVisibility({ courseId, kind, id, onSaved }: Props) {
  const { toast } = useToast();
  const [batches, setBatches] = useState<{ id: string; name: string }[] | null>(null);
  const [limited, setLimited] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<{ limited: boolean; ids: string }>({ limited: false, ids: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const table = kind === 'lesson' ? 'lessons' : 'assignments';
    const joinTable = kind === 'lesson' ? 'lesson_batches' : 'assignment_batches';
    const key = kind === 'lesson' ? 'lesson_id' : 'assignment_id';
    Promise.all([
      supabase.from('course_batches').select('id, name').eq('course_id', courseId).order('start_date', { nullsFirst: false }).order('name'),
      supabase.from(table).select('batch_limited').eq('id', id).maybeSingle(),
      supabase.from(joinTable).select('batch_id').eq(key, id),
    ]).then(([b, row, links]) => {
      if (!active) return;
      // Not set up yet (or not allowed): show nothing rather than a broken control
      if (b.error || row.error || links.error) { setBatches([]); return; }
      const isLimited = !!(row.data as { batch_limited?: boolean } | null)?.batch_limited;
      const ids = (links.data ?? []).map(l => l.batch_id as string);
      setBatches((b.data ?? []) as { id: string; name: string }[]);
      setLimited(isLimited);
      setChosen(new Set(ids));
      setSaved({ limited: isLimited, ids: [...ids].sort().join(',') });
    });
    return () => { active = false; };
  }, [courseId, kind, id]);

  if (!batches || batches.length === 0) return null;

  const dirty = limited !== saved.limited || (limited && [...chosen].sort().join(',') !== saved.ids);
  const what = kind === 'lesson' ? 'lesson' : 'assignment';

  const save = async () => {
    setSaving(true);
    try {
      await setContentBatches(kind, id, limited, limited ? [...chosen] : []);
      setSaved({ limited, ids: limited ? [...chosen].sort().join(',') : '' });
      if (!limited) setChosen(new Set());
      toast.success(limited ? `Shown only to the chosen batch${chosen.size === 1 ? '' : 'es'}` : 'Shown to every batch');
      onSaved?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save who can see this.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="rounded-xl border border-slate-200 dark:border-navy-600 px-4 py-3 space-y-2">
      <legend className="px-1 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5"><UsersRound className="w-3.5 h-3.5" /> Who can see this {what}</legend>
      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input type="radio" name={`vis-${id}`} checked={!limited} onChange={() => setLimited(false)} className="accent-sky-600" /> Every batch
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input type="radio" name={`vis-${id}`} checked={limited} onChange={() => setLimited(true)} className="accent-sky-600" /> Only these batches
      </label>
      {limited && (
        <div className="pl-6 space-y-1.5">
          {batches.map(b => (
            <label key={b.id} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={chosen.has(b.id)} className="accent-sky-600"
                onChange={e => setChosen(prev => { const next = new Set(prev); if (e.target.checked) next.add(b.id); else next.delete(b.id); return next; })} />
              {b.name}
            </label>
          ))}
          {chosen.size === 0 && (
            <p className="flex items-center gap-1.5 text-xs text-amber-800"><AlertTriangle className="w-3.5 h-3.5" /> No batch chosen: no student will see this {what}.</p>
          )}
        </div>
      )}
      {dirty && (
        <button type="button" onClick={save} disabled={saving} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 text-white disabled:opacity-60">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save who can see this
        </button>
      )}
    </fieldset>
  );
}
