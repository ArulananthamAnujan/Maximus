import { useDisplayCurrency, type DisplayCurrency } from '../../lib/displayCurrency';

interface Props {
  className?: string;
  /** Use light text, for dark backgrounds. */
  dark?: boolean;
}

const OPTIONS: { value: DisplayCurrency; label: string; name: string }[] = [
  { value: 'AUD', label: 'A$', name: 'Australian dollars' },
  { value: 'BDT', label: '৳', name: 'Bangladeshi Taka' },
];

/** A small switch between Australian dollars and Taka for course prices. */
export default function CurrencyToggle({ className = '', dark = false }: Props) {
  const [currency, setCurrency] = useDisplayCurrency();
  return (
    <div className={`inline-flex items-center gap-2 ${className}`}>
      <span className={`text-xs ${dark ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`} id="currency-toggle-label">Prices in</span>
      <div role="radiogroup" aria-labelledby="currency-toggle-label" className={`inline-flex p-0.5 rounded-lg ${dark ? 'bg-white/10' : 'bg-slate-100 dark:bg-navy-700'}`}>
        {OPTIONS.map(o => {
          const on = currency === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={o.name}
              title={o.name}
              onClick={() => setCurrency(o.value)}
              className={`min-w-[2.25rem] px-2.5 py-0.5 rounded-md text-sm font-bold transition-colors ${
                on
                  ? (dark ? 'bg-white text-slate-900' : 'bg-white dark:bg-navy-900 text-slate-900 dark:text-white shadow-sm')
                  : (dark ? 'text-slate-200 hover:text-white' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800')
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
