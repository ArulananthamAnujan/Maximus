import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';

export interface PickerCourse {
  id: string;
  title: string;
  category?: string | null;
  is_published?: boolean;
  /** Shown under the title, e.g. "Taught by Sarah Thompson". */
  note?: string | null;
}

interface Props {
  courses: PickerCourse[];
  selected: string[];
  onChange: (ids: string[]) => void;
  loading?: boolean;
  placeholder?: string;
  /** Shown when there are no courses at all. */
  emptyText?: string;
  /** Labels the field for screen readers. */
  label: string;
}

/**
 * Type-to-search multi-select for courses. Type part of a course name or category to narrow
 * the list, click a course (or press Enter) to add it, and remove it with its × or Backspace.
 */
export default function CoursePicker({ courses, selected, onChange, loading, placeholder, emptyText, label }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const byId = useMemo(() => new Map(courses.map(c => [c.id, c])), [courses]);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return courses;
    return courses.filter(c => {
      const text = `${c.title} ${c.category ?? ''}`.toLowerCase();
      return words.every(w => text.includes(w));
    });
  }, [courses, query]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  // Close the list after each pick so it does not cover what comes next in the form; typing,
  // the arrow keys or a click on the box open it again.
  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
    setQuery('');
    setOpen(false);
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(a => Math.min(a + 1, Math.max(matches.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      // Never submit the surrounding form from the search box
      e.preventDefault();
      if (open && matches[active]) toggle(matches[active].id);
      else setOpen(true);
    } else if (e.key === 'Escape') {
      if (open) { e.stopPropagation(); setOpen(false); }
    } else if (e.key === 'Backspace' && query === '' && selected.length > 0) {
      onChange(selected.slice(0, -1));
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <div
        onClick={() => { inputRef.current?.focus(); setOpen(true); }}
        className="w-full flex flex-wrap items-center gap-1.5 px-2.5 py-2 border border-gray-200 dark:border-navy-600 rounded-xl bg-white dark:bg-navy-700 focus-within:ring-2 focus-within:ring-sky-500/40 focus-within:border-sky-400 cursor-text"
      >
        {selected.map(id => {
          const c = byId.get(id);
          if (!c) return null;
          return (
            <span key={id} className="inline-flex items-center gap-1 max-w-full pl-2 pr-1 py-0.5 bg-sky-100 dark:bg-sky-900/30 text-sky-800 dark:text-sky-200 text-xs font-medium rounded-full">
              <span className="truncate max-w-[16rem]">{c.title}</span>
              <button
                type="button"
                onClick={e => { e.stopPropagation(); toggle(id); }}
                className="p-0.5 rounded-full text-sky-600 hover:bg-sky-200 dark:hover:bg-sky-800"
                aria-label={`Remove ${c.title}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          );
        })}
        <div className="flex items-center gap-1.5 flex-1 min-w-[10rem]">
          {selected.length === 0 && <Search className="w-4 h-4 text-gray-400 shrink-0" />}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setOpen(true); }}
            onKeyDown={onKeyDown}
            placeholder={selected.length === 0 ? (placeholder ?? 'Type a course name…') : 'Add another course…'}
            className="flex-1 bg-transparent border-0 p-0.5 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-0"
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
          />
        </div>
      </div>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-multiselectable="true"
          aria-label={label}
          className="absolute z-20 mt-1.5 w-full max-h-60 overflow-y-auto rounded-xl border border-gray-200 dark:border-navy-600 bg-white dark:bg-navy-800 shadow-lg py-1"
        >
          {loading ? (
            <li className="px-4 py-3 text-sm text-gray-400">Loading courses…</li>
          ) : courses.length === 0 ? (
            <li className="px-4 py-3 text-sm text-gray-400">{emptyText ?? 'No courses yet.'}</li>
          ) : matches.length === 0 ? (
            <li className="px-4 py-3 text-sm text-gray-400">No course matches “{query}”.</li>
          ) : matches.map((c, i) => {
            const isOn = selected.includes(c.id);
            return (
              <li
                key={c.id}
                id={`${listId}-${c.id}`}
                data-index={i}
                role="option"
                aria-selected={isOn}
                onMouseDown={e => e.preventDefault()}
                onClick={() => toggle(c.id)}
                onMouseEnter={() => setActive(i)}
                className={`flex items-center gap-3 px-3 py-2 cursor-pointer text-sm ${i === active ? 'bg-gray-100 dark:bg-navy-700' : ''}`}
              >
                <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 ${isOn ? 'border-sky-500 bg-sky-500' : 'border-gray-300 dark:border-navy-500'}`}>
                  {isOn && <Check className="w-3 h-3 text-white" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="font-medium text-gray-900 dark:text-white truncate">{c.title}</span>
                    {c.is_published === false && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">Draft</span>
                    )}
                  </span>
                  {(c.category || c.note) && (
                    <span className="block text-xs text-gray-400 truncate">{[c.category, c.note].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
