import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Smartphone, X } from 'lucide-react';
import { toast as sonnerToast } from 'sonner';
import {
  BD_METHODS, formatTaka, methodInfo, paymentReference, submitManualPayment,
  type BdMethod, type BdSettings,
} from '../../lib/bdPayments';

interface Props {
  course: { id: string; title: string; price_bdt: number };
  userId: string;
  settings: BdSettings;
  /** Promo code already accepted on the course page, and its percentage. */
  promo?: { code: string; percent: number } | null;
  onClose: () => void;
  onSubmitted: () => void;
}

/**
 * Pay a course's Taka price with bKash, Nagad or Rocket: the student sends money to the
 * school's number, then enters the transaction ID. Staff check it and the course opens.
 */
export default function BdPayModal({ course, userId, settings, promo, onClose, onSubmitted }: Props) {
  const [method, setMethod] = useState<BdMethod>(settings.accounts[0]?.method ?? 'bkash');
  const [sender, setSender] = useState('');
  const [trx, setTrx] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Escape closes the window wherever the focus is; focus moves into the window when it opens
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const account = settings.accounts.find(a => a.method === method);
  const info = methodInfo(method)!;
  const percent = promo?.percent ?? 0;
  const amount = Math.round(course.price_bdt * (100 - percent) / 100);
  const reference = paymentReference(userId);

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(() => sonnerToast.success(`${what} copied`), () => sonnerToast.error('Could not copy. Select it and copy instead.'));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await submitManualPayment({ courseId: course.id, method, sender, trx, promo: promo?.code });
      setDone(true);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    }
    setSaving(false);
  };

  const CopyButton = ({ text, what }: { text: string; what: string }) => (
    <button type="button" onClick={() => copy(text, what)} className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 align-middle" aria-label={`Copy ${what.toLowerCase()}`}>
      <Copy className="w-3 h-3" /> Copy
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !saving && onClose()} />
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="bd-pay-title" className="outline-none relative bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h3 id="bd-pay-title" className="text-xl font-bold text-slate-900">{done ? 'Payment sent for checking' : 'Pay in Taka'}</h3>
            <p className="text-sm text-slate-500 mt-0.5">{course.title}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        {done ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 flex gap-3">
              <Check className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="text-sm text-emerald-800">
                <p className="font-semibold">Thank you. We are checking your {info.label} payment of {formatTaka(amount)}.</p>
                <p className="mt-1">The course opens in My Courses as soon as our team confirms it. If there is a problem, you will see why on this page.</p>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="px-6 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-semibold rounded-xl">Done</button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-baseline justify-between gap-3">
              <span className="text-sm text-slate-600">Amount to send</span>
              <span className="text-right">
                <span className="text-2xl font-bold text-slate-900">{formatTaka(amount)}</span>
                {percent > 0 && <span className="block text-xs text-emerald-700">{percent}% off with {promo?.code} (was {formatTaka(course.price_bdt)})</span>}
              </span>
            </div>

            <fieldset>
              <legend className="text-sm font-semibold text-slate-800 mb-2">1. Choose how you will pay</legend>
              <div className="grid grid-cols-3 gap-2">
                {BD_METHODS.filter(m => settings.accounts.some(a => a.method === m.id)).map(m => (
                  <label key={m.id} className="cursor-pointer">
                    <input type="radio" name="bd-method" value={m.id} checked={method === m.id} onChange={() => { setMethod(m.id); setError(''); }} className="sr-only peer" />
                    <span
                      className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl border-2 text-sm font-bold transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400"
                      style={method === m.id ? { borderColor: m.color, color: m.color, background: `${m.color}0D` } : { borderColor: '#e2e8f0', color: '#475569' }}
                    >
                      <Smartphone className="w-4 h-4" /> {m.label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {account && (
              <div>
                <p className="text-sm font-semibold text-slate-800 mb-2">2. Send the money</p>
                <ol className="text-sm text-slate-700 space-y-2 list-decimal pl-5">
                  <li>Open your {info.label} app and choose <strong>{info.action[account.type]}</strong>.</li>
                  <li>
                    Send exactly <strong>{formatTaka(amount)}</strong> to <strong className="font-mono">{account.number}</strong>
                    <CopyButton text={account.number} what="Number" />
                    <span className="block text-xs text-slate-500">{account.type === 'merchant' ? 'This is a merchant account.' : 'This is a personal account.'}</span>
                  </li>
                  <li>
                    In <strong>Reference</strong>, write <strong className="font-mono">{reference}</strong>
                    <CopyButton text={reference} what="Reference" />
                  </li>
                  <li>You will get a message with a <strong>Transaction ID</strong> (TrxID). Keep it for the next step.</li>
                </ol>
                {settings.note && <p className="mt-2 text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 whitespace-pre-line">{settings.note}</p>}
              </div>
            )}

            <div>
              <p className="text-sm font-semibold text-slate-800 mb-2">3. Tell us about the payment</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bd-sender" className="block text-xs font-medium text-slate-600 mb-1">Your {info.label} number</label>
                  <input id="bd-sender" type="tel" inputMode="tel" value={sender} onChange={e => setSender(e.target.value)} className="input-field font-mono" placeholder="01XXXXXXXXX" required autoComplete="tel" />
                </div>
                <div>
                  <label htmlFor="bd-trx" className="block text-xs font-medium text-slate-600 mb-1">Transaction ID (TrxID)</label>
                  <input id="bd-trx" type="text" value={trx} onChange={e => setTrx(e.target.value.toUpperCase())} className="input-field font-mono" placeholder="e.g. 9A1B2C3D4E" required autoComplete="off" spellCheck={false} />
                </div>
              </div>
            </div>

            {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2" role="alert">{error}</p>}

            <div className="flex gap-3 justify-end pt-1">
              <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 rounded-xl hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="px-5 py-2.5 text-sm font-bold text-white rounded-xl disabled:opacity-60 flex items-center gap-2" style={{ background: info.color }}>
                {saving ? <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Sending…</> : <>I have paid, send for checking</>}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
