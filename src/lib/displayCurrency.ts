import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatTaka, loadBdSettings, type BdSettings } from './bdPayments';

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

// The school's bKash / Nagad / Rocket numbers, loaded once per visit
let bdSettingsPromise: Promise<BdSettings | null> | null = null;
export function useBdSettings() {
  const [s, setS] = useState<BdSettings | null>(null);
  useEffect(() => {
    bdSettingsPromise ??= loadBdSettings().catch(() => null);
    let live = true;
    bdSettingsPromise.then(v => { if (live) setS(v); });
    return () => { live = false; };
  }, []);
  return s;
}

/** Whether Taka payment is switched on at all (at least one wallet number is set). */
export const takaEnabled = (s: BdSettings | null) => !!s && s.accounts.length > 0;

interface PricedCourse {
  is_free?: boolean | null;
  price?: number | null;
  price_amount?: number | null;
  price_bdt?: number | null;
}

/**
 * A course's price for a card or list, in the visitor's currency. Falls back to AUD when the
 * course has no Taka price or Taka payment is not set up, so nobody sees a price they cannot pay.
 */
export function coursePriceLabel(course: PricedCourse, currency: DisplayCurrency, taka: boolean, discountPercent = 0) {
  const aud = Number(course.price_amount ?? course.price ?? 0);
  if (course.is_free || !(aud > 0)) return { text: 'Free', inTaka: false };
  const bdt = Number(course.price_bdt ?? 0);
  const factor = (100 - discountPercent) / 100;
  if (currency === 'BDT' && taka && bdt > 0) return { text: formatTaka(Math.round(bdt * factor)), inTaka: true };
  return { text: `A$${(aud * factor).toFixed(2)}`, inTaka: false };
}
