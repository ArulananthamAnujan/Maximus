import { useState } from 'react';
import {
  Award, Briefcase, Check, ClipboardCheck, Copy, CreditCard, Info, Layers, ListChecks,
  Sparkles, Target, UserCheck, BookOpen, Landmark, Smartphone, type LucideIcon,
} from 'lucide-react';
import type { Block, DescSection, ParsedDescription, SectionKind } from '../../lib/courseDescription';

/* ------------------------------------------------------------------------------------------
 * The "about" part of the public course page: the description, laid out section by section.
 * Everything shown comes from the course's own description (see lib/courseDescription.ts).
 * ---------------------------------------------------------------------------------------- */

const SECTION_ICON: Record<SectionKind | 'intro' | 'lessons' | 'instructor', LucideIcon> = {
  intro: BookOpen, overview: ListChecks, highlights: Sparkles, outcomes: Target, content: Layers,
  audience: UserCheck, requirements: ClipboardCheck, careers: Briefcase, why: Award,
  important: Info, payment: CreditCard, other: BookOpen, lessons: Layers, instructor: UserCheck,
};

/* ---------- Building blocks */

function Para({ text, lead }: { text: string; lead?: boolean }) {
  return <p className={lead ? 'text-lg leading-8 text-slate-700' : 'leading-7 text-slate-600'}>{text}</p>;
}

function Bullet({ tone = 'navy' }: { tone?: 'navy' | 'gold' }) {
  return <span aria-hidden="true" className={`mt-[0.6rem] w-1.5 h-1.5 rounded-full shrink-0 ${tone === 'gold' ? 'bg-gold-500' : 'bg-navy-700'}`} />;
}

function PlainList({ items, columns = true }: { items: string[]; columns?: boolean }) {
  return (
    <ul className={columns && items.length > 4 ? 'sm:columns-2 gap-x-8' : ''}>
      {items.map((t, i) => (
        <li key={i} className="flex gap-3 text-slate-700 leading-7 break-inside-avoid pb-2.5"><Bullet />{t}</li>
      ))}
    </ul>
  );
}

function Blocks({ blocks, list: List = PlainList }: { blocks: Block[]; list?: (p: { items: string[] }) => JSX.Element }) {
  return (
    <div className="space-y-4">
      {blocks.map((b, i) => {
        if (b.kind === 'para') return <Para key={i} text={b.text} />;
        if (b.kind === 'list') return b.ordered ? <NumberedList key={i} items={b.items} /> : <List key={i} items={b.items} />;
        if (b.kind === 'facts') return <Facts key={i} items={b.items} />;
        return <Stage key={i} title={b.title} blocks={b.blocks} />;
      })}
    </div>
  );
}

function NumberedList({ items }: { items: string[] }) {
  return (
    <ol className={`grid gap-x-8 gap-y-4 ${items.length > 4 ? 'md:grid-cols-2' : ''}`}>
      {items.map((t, i) => (
        <li key={i} className="flex gap-3.5">
          <span className="w-7 h-7 rounded-full bg-navy-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">{i + 1}</span>
          <span className="text-slate-700 leading-7">{t}</span>
        </li>
      ))}
    </ol>
  );
}

function Facts({ items }: { items: { label: string; value: string }[] }) {
  return (
    <dl className="grid sm:grid-cols-2 gap-px bg-slate-200 rounded-2xl overflow-hidden border border-slate-200">
      {items.map((f, i) => (
        <div key={i} className={`bg-white px-5 py-4 ${items.length % 2 === 1 && i === items.length - 1 ? 'sm:col-span-2' : ''}`}>
          <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{f.label}</dt>
          <dd className="mt-1 text-slate-900 font-medium leading-6">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Month 1 – Essential Korean" → eyebrow "Month 1", title "Essential Korean" */
function splitStage(title: string) {
  const m = title.match(/^(.{2,24}?\d+(?:\s*[–—-]\s*\d+)?|[A-Z][\w-]*)\s*[–—:-]\s+(.+)$/);
  return m && /\d/.test(m[1]) ? { eyebrow: m[1], title: m[2] } : { eyebrow: '', title };
}

function Stage({ title, blocks }: { title: string; blocks: Block[] }) {
  const t = splitStage(title);
  return (
    <div>
      {t.eyebrow && <p className="text-xs font-bold uppercase tracking-[0.14em] text-gold-700">{t.eyebrow}</p>}
      <h3 className="font-semibold text-slate-900 text-lg leading-snug mt-0.5 mb-3">{t.title}</h3>
      <Blocks blocks={blocks} />
    </div>
  );
}

function CheckItem({ text }: { text: string }) {
  return (
    <li className="flex gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-[0_1px_0_rgba(15,23,42,0.03)]">
      <span className="w-6 h-6 rounded-full bg-gold-50 ring-1 ring-gold-200 text-gold-700 flex items-center justify-center shrink-0 mt-0.5">
        <Check className="w-3.5 h-3.5" strokeWidth={3} />
      </span>
      <span className="text-slate-700 leading-6">{text}</span>
    </li>
  );
}
function CheckCards({ items }: { items: string[] }) {
  return <ul className="grid sm:grid-cols-2 gap-3">{items.map((t, i) => <CheckItem key={i} text={t} />)}</ul>;
}

function AudienceList({ items }: { items: string[] }) {
  return (
    <ul className="grid sm:grid-cols-2 gap-3">
      {items.map((t, i) => (
        <li key={i} className="flex gap-3 items-start rounded-xl bg-sky-25 border border-sky-100 px-4 py-3.5">
          <UserCheck className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          <span className="text-slate-700 leading-6">{t}</span>
        </li>
      ))}
    </ul>
  );
}

function Chips({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2.5">
      {items.map((t, i) => (
        <li key={i} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700 shadow-sm">
          <Briefcase className="w-3.5 h-3.5 text-navy-700" />{t}
        </li>
      ))}
    </ul>
  );
}

/* ---------- Sections */

export function SectionHeading({ icon: Icon, title, eyebrow }: { icon: LucideIcon; title: string; eyebrow?: string }) {
  return (
    <div className="flex items-center gap-3.5 mb-6">
      <span className="w-11 h-11 rounded-xl bg-navy-900 text-gold-400 flex items-center justify-center shrink-0 shadow-sm">
        <Icon className="w-5 h-5" />
      </span>
      <div>
        {eyebrow && <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-700">{eyebrow}</p>}
        <h2 className="font-playfair text-2xl sm:text-[1.75rem] font-bold text-slate-900 tracking-tight leading-tight">{title}</h2>
      </div>
    </div>
  );
}

export function SectionShell({ id, children }: { id: string; children: React.ReactNode }) {
  return <section id={id} className="scroll-mt-40 py-10 border-t border-slate-200 first:border-t-0 first:pt-2">{children}</section>;
}

export function DescSectionView({ section }: { section: DescSection }) {
  const Icon = SECTION_ICON[section.kind];
  const { kind, blocks } = section;
  let body: JSX.Element;
  switch (kind) {
    case 'overview':
      body = <Blocks blocks={blocks} />;
      break;
    case 'highlights':
      body = <Blocks blocks={blocks} list={CheckCards} />;
      break;
    case 'outcomes':
      body = <Blocks blocks={blocks.map(b => (b.kind === 'list' ? { ...b, ordered: true } : b))} />;
      break;
    case 'content': {
      const groups = blocks.filter(b => b.kind === 'group');
      body = groups.length ? (
        <div className="space-y-5">
          {blocks.filter(b => b.kind !== 'group').length > 0 && <Blocks blocks={blocks.filter(b => b.kind !== 'group')} />}
          <ol className="relative ml-3 border-l-2 border-navy-100 space-y-9">
            {groups.map((g, i) => g.kind === 'group' && (
              <li key={i} className="relative pl-8">
                <span aria-hidden="true" className="absolute -left-[11px] top-1 w-5 h-5 rounded-full bg-white border-[5px] border-gold-500" />
                <Stage title={g.title} blocks={g.blocks} />
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 sm:p-7"><Blocks blocks={blocks} /></div>
      );
      break;
    }
    case 'audience':
      body = <Blocks blocks={blocks} list={AudienceList} />;
      break;
    case 'careers':
      body = <Blocks blocks={blocks} list={Chips} />;
      break;
    case 'requirements':
      body = <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><Blocks blocks={blocks} /></div>;
      break;
    case 'why':
      body = (
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-7 sm:p-9 text-slate-200">
          <div aria-hidden="true" className="absolute -right-16 -top-16 w-56 h-56 rounded-full bg-gold-500/10 blur-2xl" />
          <div className="relative space-y-4">
            {blocks.map((b, i) => b.kind === 'para'
              ? <p key={i} className="leading-7 text-slate-200">{b.text}</p>
              : b.kind === 'list'
                ? (
                  <ul key={i} className="grid sm:grid-cols-2 gap-x-8 gap-y-3">
                    {b.items.map((t, j) => (
                      <li key={j} className="flex gap-3 leading-6"><Check className="w-5 h-5 text-gold-400 shrink-0 mt-0.5" strokeWidth={2.5} /><span className="text-white/90">{t}</span></li>
                    ))}
                  </ul>
                )
                : <Blocks key={i} blocks={[b]} />)}
          </div>
        </div>
      );
      break;
    case 'important':
      body = (
        <div className="flex gap-4 rounded-2xl border border-amber-200 bg-amber-50/70 p-6">
          <Info className="w-5 h-5 text-amber-600 shrink-0 mt-1" />
          <div className="space-y-3 text-amber-950/80 leading-7">
            {blocks.map((b, i) => b.kind === 'para' ? <p key={i}>{b.text}</p> : <Blocks key={i} blocks={[b]} />)}
          </div>
        </div>
      );
      break;
    default:
      body = <Blocks blocks={blocks} />;
  }
  return (
    <SectionShell id={section.id}>
      <SectionHeading icon={Icon} title={section.title} />
      {body}
    </SectionShell>
  );
}

/* ---------- Payment instructions from the description */

const METHOD_STYLE: { re: RegExp; color: string; icon: LucideIcon }[] = [
  { re: /bkash/i, color: '#E2136E', icon: Smartphone },
  { re: /nagad/i, color: '#EC1C24', icon: Smartphone },
  { re: /rocket/i, color: '#8C3494', icon: Smartphone },
  { re: /.*/, color: '#122266', icon: Landmark },
];

function CopyValue({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  const copy = () => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {});
  return (
    <button type="button" onClick={copy} className="ml-2 inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-50" aria-label={`Copy ${value}`}>
      {done ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}{done ? 'Copied' : 'Copy'}
    </button>
  );
}

export function PaymentSectionView({ payment, inAppNote }: { payment: NonNullable<ParsedDescription['payment']>; inAppNote?: string }) {
  return (
    <SectionShell id="payment">
      <SectionHeading icon={CreditCard} title="Payment Options" />
      {payment.lead.map((t, i) => <p key={i} className="leading-7 text-slate-600 mb-5">{t}</p>)}
      {inAppNote && (
        <p className="mb-5 flex gap-2.5 rounded-xl bg-sky-25 border border-sky-100 px-4 py-3 text-sm text-sky-900 leading-6">
          <Info className="w-4 h-4 text-sky-600 shrink-0 mt-1" />{inAppNote}
        </p>
      )}
      <div className="grid md:grid-cols-2 gap-4">
        {payment.methods.map((m, i) => {
          const style = METHOD_STYLE.find(s => s.re.test(m.name))!;
          const Icon = style.icon;
          const wide = m.details.length > 3;
          return (
            <div key={i} className={`rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm ${wide ? 'md:col-span-2' : ''}`}>
              <div className="flex items-center gap-3 px-5 py-3.5 border-b border-slate-100" style={{ boxShadow: `inset 4px 0 0 ${style.color}` }}>
                <Icon className="w-4 h-4" style={{ color: style.color }} />
                <h3 className="font-semibold text-slate-900">{m.name}</h3>
              </div>
              <dl className={`px-5 py-4 grid gap-x-8 gap-y-3 ${wide ? 'sm:grid-cols-2' : ''}`}>
                {m.details.map((d, j) => (
                  <div key={j}>
                    <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{d.label}</dt>
                    <dd className="mt-0.5 text-slate-900 font-medium font-mono text-[0.95rem] flex items-center flex-wrap">
                      {d.value}{/\d{6,}/.test(d.value.replace(/\s/g, '')) && <CopyValue value={d.value.replace(/\s/g, '')} />}
                    </dd>
                  </div>
                ))}
                {m.notes.map((t, j) => <p key={`n${j}`} className="text-sm text-slate-600">{t}</p>)}
              </dl>
            </div>
          );
        })}
      </div>
    </SectionShell>
  );
}
