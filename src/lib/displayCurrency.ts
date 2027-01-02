import { useEffect, useSyncExternalStore } from 'react';
import { formatTaka, loadBdSettings, takaPriceOf, type BdSettings } from './bdPayments';
import { supabase } from './supabase';

/**
 * Which currency course prices are shown in: Taka for visitors in Bangladesh, Australian
 * dollars for everyone else. Card payments are always charged in AUD; Taka prices are paid
 * with bKash, Nagad or Rocket.
 *
 * Bangladesh is worked out on the device itself, with no outside lookup service: its clock's
 * time zone (Bangladesh has one, Asia/Dhaka) or a Bangladeshi language setting (bn-BD, en-BD).
 * Anyone can switch, and their choice is remembered on that device.
 */
export type DisplayCurrency = 'AUD' | 'BDT';

const KEY = 'mx_display_currency';

export function detectCurrency(): DisplayCurrency {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz === 'Asia/Dhaka' || tz === 'Asia/Dacca') return 'BDT';
    const langs = typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : [];
    if (langs.some(l => /^(bn|en)-BD$/i.test(l ?? ''))) return 'BDT';
  } catch { /* fall back to AUD */ }
  return 'AUD';
}

function readChoice(): DisplayCurrency | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'AUD' || v === 'BDT' ? v : null;
  } catch { return null; }
}

let current: DisplayCurrency = readChoice() ?? detectCurrency();
const listeners = new Set<() => void>();

export function setDisplayCurrency(c: DisplayCurrency) {
  current = c;
  try { localStorage.setItem(KEY, c); } catch { /* private mode: keep it for this visit */ }
  listeners.forEach(l => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  // Keep other open tabs in step
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { current = readChoice() ?? detectCurrency(); l(); } };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage); };
};

export function useDisplayCurrency(): [DisplayCurrency, (c: DisplayCurrency) => void] {
  const c = useSyncExternalStore(subscribe, () => current, () => 'AUD' as DisplayCurrency);
  return [c, setDisplayCurrency];
}

// The school's bKash / Nagad / Rocket numbers and the exchange rate, loaded once per visit
let bdSettings: BdSettings | null = null;
let bdLoading: Promise<void> | null = null;
const bdListeners = new Set<() => void>();
const bdNotify = () => bdListeners.forEach(l => l());

const RATE_STALE_MS = 20 * 60 * 60 * 1000;

/** Asks the server to fetch today's rate if the saved one is more than about a day old. */
async function refreshRateIfStale(s: BdSettings) {
  if (s.accounts.length === 0) return;   // Taka payment is not set up
  const last = Date.parse(s.rateDate ?? '');
  if (Number.isFinite(last) && Date.now() - last < RATE_STALE_MS) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;   // only signed-in visits ask; the server checks again and fetches at most daily
  const { data } = await supabase.functions.invoke('bd-exchange-rate', { body: {} });
  if (data?.refreshed && bdSettings) {
    bdSettings = { ...bdSettings, rate: Number(data.rate) || bdSettings.rate, rateAuto: Number(data.rate_auto) || null, rateDate: data.date ?? null };
    bdNotify();
  }
}

export function reloadBdSettings() {
  bdLoading = loadBdSettings()
    .then(s => { bdSettings = s; bdNotify(); refreshRateIfStale(s).catch(() => { /* keep the last rate */ }); })
    .catch(() => { /* leave Taka off */ });
  return bdLoading;
}

export function useBdSettings() {
  useEffect(() => { if (!bdLoading) reloadBdSettings(); }, []);
  return useSyncExternalStore(
    l => { bdListeners.add(l); return () => { bdListeners.delete(l); }; },
    () => bdSettings,
    () => null,
  );
}

/** Whether Taka payment is switched on at all (at least one wallet number is set). */
export const takaEnabled = (s: BdSettings | null) => !!s && s.accounts.length > 0;

interface PricedCourse {
  is_free?: boolean | null;
  price?: number | null;
  price_amount?: number | null;
  price_bdt?: number | null;
}

/** A course's Taka price when Taka payment is set up (its own price, or worked out from AUD). */
export function courseTaka(course: PricedCourse, bd: BdSettings | null): number | null {
  if (!takaEnabled(bd)) return null;
  return takaPriceOf(course, bd!.rate);
}

/**
 * A course's price for a card or list, in the visitor's currency. Falls back to AUD when the
 * course has no Taka price or Taka payment is not set up, so nobody sees a price they cannot pay.
 */
export function coursePriceLabel(course: PricedCourse, currency: DisplayCurrency, bd: BdSettings | null, discountPercent = 0) {
  const aud = Number(course.price_amount || course.price || 0);
  if (course.is_free || !(aud > 0)) return { text: 'Free', inTaka: false };
  const factor = (100 - discountPercent) / 100;
  const bdt = currency === 'BDT' ? courseTaka(course, bd) : null;
  if (bdt) return { text: formatTaka(Math.round(bdt * factor)), inTaka: true };
  return { text: `A$${(aud * factor).toFixed(2)}`, inTaka: false };
}
