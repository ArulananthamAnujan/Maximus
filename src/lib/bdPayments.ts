import { supabase } from './supabase';

/** Bangladesh mobile wallets the school can be paid with. Staff check each payment by hand. */
export type BdMethod = 'bkash' | 'nagad' | 'rocket';
export type BdAccountType = 'personal' | 'merchant';

export interface BdMethodInfo {
  id: BdMethod;
  label: string;
  /** Brand colour, for the method buttons. */
  color: string;
  /** The app menu item to use for each kind of receiving account. */
  action: Record<BdAccountType, string>;
}

export const BD_METHODS: BdMethodInfo[] = [
  { id: 'bkash', label: 'bKash', color: '#E2136E', action: { personal: 'Send Money', merchant: 'Payment' } },
  { id: 'nagad', label: 'Nagad', color: '#EC1C24', action: { personal: 'Send Money', merchant: 'Merchant Pay' } },
  { id: 'rocket', label: 'Rocket', color: '#8C3494', action: { personal: 'Send Money', merchant: 'Merchant Pay' } },
];

export const methodInfo = (m: string) => BD_METHODS.find(x => x.id === m);

export interface BdAccount { method: BdMethod; number: string; type: BdAccountType }
export interface BdSettings {
  accounts: BdAccount[];
  note: string;
  /** Taka per A$ used for automatic prices (2 decimals), or null when not set yet */
  rate: number | null;
  rateMode: 'auto' | 'fixed';
  /** % added on top of the market rate in automatic mode */
  rateMarkup: number;
  rateFixed: number | null;
  /** The latest market rate and when it was fetched */
  rateAuto: number | null;
  rateDate: string | null;
}

export const BD_SETTING_KEYS = [
  'bd_bkash_number', 'bd_bkash_type', 'bd_nagad_number', 'bd_nagad_type',
  'bd_rocket_number', 'bd_rocket_type', 'bd_payment_note',
] as const;

export const BD_RATE_KEYS = ['bd_rate', 'bd_rate_mode', 'bd_rate_markup', 'bd_rate_fixed', 'bd_rate_auto', 'bd_rate_auto_date'] as const;

const num = (v: string | undefined) => {
  const n = Number((v ?? '').trim());
  return (v ?? '').trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/** The school's receiving numbers. Only methods with a number are offered to students. */
export async function loadBdSettings(): Promise<BdSettings> {
  const { data } = await supabase.from('site_settings').select('key, value').in('key', [...BD_SETTING_KEYS, ...BD_RATE_KEYS]);
  const map = new Map((data ?? []).map(r => [r.key as string, (r.value as string | null) ?? '']));
  const accounts: BdAccount[] = [];
  for (const m of BD_METHODS) {
    const number = (map.get(`bd_${m.id}_number`) ?? '').trim();
    if (number) accounts.push({ method: m.id, number, type: map.get(`bd_${m.id}_type`) === 'merchant' ? 'merchant' : 'personal' });
  }
  return {
    accounts,
    note: (map.get('bd_payment_note') ?? '').trim(),
    rate: num(map.get('bd_rate')),
    rateMode: map.get('bd_rate_mode') === 'fixed' ? 'fixed' : 'auto',
    rateMarkup: Math.max(0, Math.min(50, Number(map.get('bd_rate_markup')) || 0)),
    rateFixed: num(map.get('bd_rate_fixed')),
    rateAuto: num(map.get('bd_rate_auto')),
    rateDate: (map.get('bd_rate_auto_date') ?? '').trim() || null,
  };
}

/**
 * Taka from an AUD amount at a rate, rounded to the nearest ৳10. Worked out in whole cents and
 * hundredths of a Taka so it always matches the database (course_taka_price in update 066).
 */
export function audToTaka(aud: number, rate: number): number {
  const cents = Math.round(aud * 100);
  const rateHundredths = Math.round(rate * 100);
  return Math.round((cents * rateHundredths) / 100000) * 10;
}

/**
 * A course's Taka price: its own Taka price when one is set, otherwise its AUD price at the
 * current rate. Null for free courses, or when there is no Taka price and no rate yet.
 */
export function takaPriceOf(
  course: { is_free?: boolean | null; price?: number | null; price_amount?: number | null; price_bdt?: number | null },
  rate: number | null,
): number | null {
  const own = Number(course.price_bdt ?? 0);
  if (own > 0) return own;
  const aud = Number(course.price_amount || course.price || 0);
  if (course.is_free || !(aud > 0) || !rate) return null;
  return audToTaka(aud, rate);
}

/** ৳15,000 */
export const formatTaka = (n: number) => `৳${Math.round(n).toLocaleString('en-IN')}`;

/** Amount in the payment's own currency: A$420.00 or ৳15,000. */
export function formatMoney(amount: number, currency?: string | null) {
  return (currency ?? '').toUpperCase() === 'BDT' ? formatTaka(amount) : `A$${Number(amount).toFixed(2)}`;
}

export const isTaka = (currency?: string | null) => (currency ?? '').toUpperCase() === 'BDT';

/** A short code students write in the payment's reference box, so staff can match it. */
export const paymentReference = (userId: string) => `MX-${userId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;

export interface ManualPayment {
  id: string;
  user_id: string;
  course_id: string;
  method: BdMethod;
  amount: number;
  currency: string;
  promo_code: string | null;
  discount_percent: number;
  sender_number: string;
  transaction_id: string;
  pay_to_number: string | null;
  status: 'pending' | 'approved' | 'rejected';
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

function cleanError(message?: string) {
  // Messages raised by the database functions are written for people; keep those
  return message && !/^(new row|permission denied|violates|duplicate key)/i.test(message)
    ? message.replace(/^Not allowed$/, 'You do not have permission to do that.')
    : 'Something went wrong. Please try again.';
}

export async function submitManualPayment(input: { courseId: string; method: BdMethod; sender: string; trx: string; promo?: string }) {
  const { data, error } = await supabase.rpc('submit_manual_payment', {
    p_course: input.courseId, p_method: input.method, p_sender: input.sender, p_trx: input.trx, p_promo: input.promo || null,
  });
  if (error) throw new Error(cleanError(error.message));
  return data as string;
}

export async function reviewManualPayment(id: string, approve: boolean, note?: string) {
  const { data, error } = await supabase.rpc('review_manual_payment', { p_id: id, p_approve: approve, p_note: note || null });
  if (error) throw new Error(cleanError(error.message));
  return data as 'approved' | 'rejected';
}

/** The student's latest Taka payment for a course, if any. */
export async function myLatestManualPayment(courseId: string, userId: string) {
  const { data } = await supabase.from('manual_payments')
    .select('*').eq('course_id', courseId).eq('user_id', userId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return (data as ManualPayment | null) ?? null;
}
