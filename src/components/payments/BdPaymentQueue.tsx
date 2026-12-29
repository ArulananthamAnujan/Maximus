import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../lib/supabase';
import { formatTaka, methodInfo, paymentReference, reviewManualPayment, type ManualPayment } from '../../lib/bdPayments';

type Row = ManualPayment & {
  student: { full_name: string | null; email: string | null } | null;
  course: { title: string | null } | null;
};

type Filter = 'pending' | 'approved' | 'rejected' | 'all';

interface Props {
  /** Told how many payments are waiting, for a badge on the page's tab. */
  onPendingCount?: (n: number) => void;
  /** Called after a payment is approved, so the page can reload its payments list. */
  onApproved?: () => void;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Bangladesh payments (bKash, Nagad, Rocket) waiting to be checked. Staff look for the
 * transaction in the wallet app, then approve (the student is enrolled) or reject with a reason.
 */
export default function BdPaymentQueue({ onPendingCount, onApproved }: Props) {
  const [filter, setFilter] = useState<Filter>('pending');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('manual_payments')
      .select('*, student:profiles!user_id(full_name, email), course:courses(title)')
      .order('created_at', { ascending: filter === 'pending' })
      .limit(200);
    if (filter !== 'all') q = q.eq('status', filter);
    const [{ data, error }, pending] = await Promise.all([
      q,
      supabase.from('manual_payments').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);
    if (error) {
      // The table only exists after database update 065
      if (/manual_payments|PGRST205|42P01/i.test(`${error.code} ${error.message}`)) setMissing(true);
      else toast.error('Could not load Bangladesh payments.');
    } else {
      setMissing(false);
      setRows((data ?? []) as Row[]);
    }
    onPendingCount?.(pending.count ?? 0);
    setLoading(false);
  }, [filter, onPendingCount]);

  useEffect(() => { load(); }, [load]);

  const approve = async (row: Row) => {
    setBusy(row.id);
    try {
      await reviewManualPayment(row.id, true);
      toast.success(`Approved. ${row.student?.full_name || 'The student'} is now enrolled in ${row.course?.title || 'the course'}.`);
      setConfirming(null);
      onApproved?.();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not approve the payment.');
    }
    setBusy(null);
  };

  const reject = async (row: Row) => {
    if (!reason.trim()) { toast.error('Say why, so the student knows what to fix.'); return; }
    setBusy(row.id);
    try {
      await reviewManualPayment(row.id, false, reason.trim());
      toast.success('Marked as not accepted. The student will see your reason on the course page.');
      setRejecting(null);
      setReason('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the payment.');
    }
    setBusy(null);
  };

  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success('Copied'), () => {});

  if (missing) {
    return (
      <div className="card p-6 text-sm text-gray-600 dark:text-gray-300">
        Bangladesh payments need database update 065. Run <code className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-navy-700">npx supabase db push --remote</code>, then reload this page.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div className="flex gap-1 p-1 bg-gray-100 dark:bg-navy-800 rounded-xl" role="tablist" aria-label="Which payments">
          {(['pending', 'approved', 'rejected', 'all'] as Filter[]).map(f => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${filter === f ? 'bg-white dark:bg-navy-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400'}`}>
              {f === 'pending' ? 'To check' : f === 'approved' ? 'Approved' : f === 'rejected' ? 'Not accepted' : 'All'}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md">
          Find the transaction ID in your wallet app's statement and check the amount before approving. Approving enrols the student straight away.
        </p>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">{[1, 2].map(i => <div key={i} className="h-16 bg-gray-100 dark:bg-navy-700 rounded-xl animate-pulse" />)}</div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center">
            <Smartphone className="w-8 h-8 text-gray-300 dark:text-navy-600 mx-auto mb-2" />
            <p className="text-gray-500 dark:text-gray-400 text-sm">{filter === 'pending' ? 'No payments waiting to be checked' : 'No payments here'}</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-navy-700">
            {rows.map(row => {
              const m = methodInfo(row.method);
              return (
                <li key={row.id} className="px-5 py-4">
                  <div className="flex flex-col lg:flex-row lg:items-start gap-3 lg:gap-6">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <p className="font-semibold text-gray-900 dark:text-white">{row.student?.full_name || '—'}</p>
                        <span className="text-xs text-gray-400">{row.student?.email}</span>
                      </div>
                      <p className="text-sm text-gray-600 dark:text-gray-300 truncate">{row.course?.title || '—'}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span className="text-lg font-bold text-gray-900 dark:text-white">{formatTaka(row.amount)}</span>
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ color: m?.color, background: `${m?.color}14` }}>{m?.label}</span>
                        {row.discount_percent > 0 && <span className="text-xs text-emerald-600">{row.discount_percent}% off ({row.promo_code})</span>}
                        <span className="text-xs text-gray-400">{when(row.created_at)}</span>
                      </div>
                      <dl className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                        <div className="flex gap-1.5"><dt className="text-gray-500">TrxID</dt><dd className="font-mono font-semibold text-gray-900 dark:text-white">{row.transaction_id}</dd>
                          <button type="button" onClick={() => copy(row.transaction_id)} className="text-gray-400 hover:text-gray-600" aria-label="Copy transaction ID"><Copy className="w-3.5 h-3.5" /></button></div>
                        <div className="flex gap-1.5"><dt className="text-gray-500">From</dt><dd className="font-mono text-gray-800 dark:text-gray-200">{row.sender_number}</dd></div>
                        <div className="flex gap-1.5"><dt className="text-gray-500">Sent to</dt><dd className="font-mono text-gray-800 dark:text-gray-200">{row.pay_to_number || '—'}</dd></div>
                        <div className="flex gap-1.5"><dt className="text-gray-500">Reference</dt><dd className="font-mono text-gray-800 dark:text-gray-200">{paymentReference(row.user_id)}</dd></div>
                      </dl>
                      {row.status !== 'pending' && (
                        <p className={`mt-2 text-xs ${row.status === 'approved' ? 'text-emerald-700' : 'text-red-600'}`}>
                          {row.status === 'approved' ? 'Approved' : 'Not accepted'}{row.reviewed_at ? ` · ${when(row.reviewed_at)}` : ''}{row.review_note ? ` · ${row.review_note}` : ''}
                        </p>
                      )}
                    </div>

                    {row.status === 'pending' && (
                      <div className="lg:w-72 shrink-0">
                        {rejecting === row.id ? (
                          <div className="space-y-2">
                            <label htmlFor={`reason-${row.id}`} className="block text-xs font-medium text-gray-600 dark:text-gray-300">Why is it not accepted? The student sees this.</label>
                            <input id={`reason-${row.id}`} value={reason} onChange={e => setReason(e.target.value)} maxLength={300} autoFocus className="input-field text-sm py-2" placeholder="e.g. No payment with this TrxID" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); reject(row); } }} />
                            <div className="flex gap-2 justify-end">
                              <button type="button" onClick={() => { setRejecting(null); setReason(''); }} disabled={busy === row.id} className="px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-navy-600 rounded-lg text-gray-600 dark:text-gray-300">Cancel</button>
                              <button type="button" onClick={() => reject(row)} disabled={busy === row.id} className="px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 flex items-center gap-1">
                                {busy === row.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Not accepted
                              </button>
                            </div>
                          </div>
                        ) : confirming === row.id ? (
                          <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/10 p-3">
                            <p className="text-xs text-emerald-800 dark:text-emerald-300">
                              Did <strong>{formatTaka(row.amount)}</strong> arrive with TrxID <strong className="font-mono">{row.transaction_id}</strong>? {row.student?.full_name || 'The student'} will be enrolled straight away.
                            </p>
                            <div className="flex gap-2 justify-end">
                              <button type="button" onClick={() => setConfirming(null)} disabled={busy === row.id} className="px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-navy-600 rounded-lg text-gray-600 dark:text-gray-300 bg-white dark:bg-navy-800">Back</button>
                              <button type="button" onClick={() => approve(row)} disabled={busy === row.id} className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 flex items-center gap-1">
                                {busy === row.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Yes, approve and enrol
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex gap-2 lg:justify-end">
                            <button type="button" onClick={() => { setConfirming(row.id); setRejecting(null); }} disabled={!!busy} className="flex items-center gap-1 text-xs font-semibold px-3 py-2 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 rounded-lg disabled:opacity-50">
                              <Check className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button type="button" onClick={() => { setRejecting(row.id); setConfirming(null); setReason(''); }} disabled={!!busy} className="flex items-center gap-1 text-xs font-semibold px-3 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 hover:bg-red-100 rounded-lg disabled:opacity-50">
                              <X className="w-3.5 h-3.5" /> Not accepted
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
