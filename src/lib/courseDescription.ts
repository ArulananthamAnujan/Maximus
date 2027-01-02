/**
 * Turns a course description typed as plain text into structured sections for the public
 * course page. Admins write descriptions like a document: an opening few paragraphs, then
 * headings such as "Course Highlights", "Learning Outcomes" or "Who Should Enrol?", each
 * followed by lines (with or without "-" / "•" bullets), "Label: value" facts, or sub-headings
 * like "Month 1 – …", "Stage 2 – …" or "Listening Module".
 *
 * Nothing is invented: every word shown comes from the description. Text that does not fit a
 * known pattern is kept as a paragraph.
 */

export type SectionKind =
  | 'overview'      // "Course Overview": facts like "Course Duration: 3 Months"
  | 'highlights'
  | 'outcomes'
  | 'content'       // content, curriculum, structure, modules, learning plan
  | 'audience'      // who should enrol / attend
  | 'requirements'
  | 'careers'       // career and educational opportunities, employment sectors
  | 'why'
  | 'important'
  | 'payment'
  | 'other';

export type Block =
  | { kind: 'para'; text: string }
  | { kind: 'list'; items: string[]; ordered: boolean }
  | { kind: 'facts'; items: { label: string; value: string }[] }
  | { kind: 'group'; title: string; blocks: Block[] };   // a sub-heading and what follows it

export interface DescSection {
  id: string;
  kind: SectionKind;
  title: string;
  blocks: Block[];
}

export interface PaymentMethod { name: string; details: { label: string; value: string }[]; notes: string[] }

export interface ParsedDescription {
  /** The opening paragraphs before the first heading */
  intro: Block[];
  sections: DescSection[];
  /** "Payment Instructions", split into methods, when present */
  payment: { lead: string[]; methods: PaymentMethod[] } | null;
}

const HEADINGS: { kind: SectionKind; re: RegExp }[] = [
  { kind: 'overview', re: /^(course|programme|program) (overview|at a glance|summary|details|information)$/i },
  { kind: 'highlights', re: /^((course|programme|program|key) )?(highlights|features)$/i },
  { kind: 'outcomes', re: /^(learning outcomes|course outcomes|what you('|’)?ll learn|what you will learn|course objectives|learning objectives)$/i },
  { kind: 'content', re: /^((course|programme|program) )?(content|contents|curriculum|structure|modules|outline|syllabus)$/i },
  { kind: 'content', re: /^([\w-]+ )?(week|weekly|month|monthly)?\s*(learning|study|training) (plan|schedule|pathway)$/i },
  { kind: 'content', re: /^(class|course) (schedule|timetable)$/i },
  { kind: 'audience', re: /^who (should|can|is this course for|is it for|this course is for)( (enrol|enroll|attend|apply|join|take this course))?\??$/i },
  { kind: 'audience', re: /^(target audience|ideal (for|candidates))$/i },
  { kind: 'requirements', re: /^((entry|admission|course) )?(requirements|prerequisites?)$/i },
  { kind: 'careers', re: /^(career|employment|educational|further study|future)[\w\s&,-]*(opportunities|pathways|prospects|sectors)$/i },
  { kind: 'careers', re: /^potential [\w\s&,-]*(sectors|opportunities|industries|roles)$/i },
  { kind: 'why', re: /^why (choose|study|join|learn|maximus)/i },
  { kind: 'important', re: /^(important (information|notes?|notice)|please note|disclaimer|terms( and conditions)?)$/i },
  { kind: 'payment', re: /^payment (instructions|information|details|methods|options)$/i },
];

// "Month 1 – …", "Weeks 3–4: …", "Stage 2 - …", "Module 3", "Listening Module", "Part A"
const SUBHEADING = /^((weeks?|months?|stages?|phases?|levels?|terms?|parts?|units?|modules?|days?|sessions?|semesters?)\s+(\d+|[A-Z])(\s*[–—-]\s*\d+)?(?=[\s:–—-]|$)|([A-Z][\w-]*\s){1,2}(module|stage|phase|component)s?$)/i;

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
const BULLET = /^(?:[-•*·▪●◦–]|\d+[.)])\s+/;

function clean(line: string) {
  return line.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
    .replace(/^#{1,6}\s+/, '')                       // markdown heading marks
    .replace(/^\*\*(.+)\*\*:?$/, '$1');              // **Heading**
}

function headingOf(line: string): { kind: SectionKind; title: string } | null {
  if (line.length > 70 || BULLET.test(line)) return null;
  const bare = line.replace(/[:?]\s*$/, '').trim();
  for (const h of HEADINGS) if (h.re.test(bare)) return { kind: h.kind, title: line.replace(/:\s*$/, '') };
  return null;
}

/** A short Title Case line with no full stop, like "Eight-Week Learning Plan". */
function looksLikeHeading(line: string) {
  if (line.length > 60 || /[.;,]$/.test(line) || BULLET.test(line) || line.includes(': ')) return false;
  const words = line.replace(/\([^)]*\)/g, '').replace(/[?:]$/, '').split(/\s+/).filter(w => w.replace(/[^A-Za-z]/g, '').length >= 4);
  return words.length >= 2 && words.length <= 7 && words.every(w => /^[A-Z]/.test(w.replace(/^[^A-Za-z]+/, '')));
}

const FACT = /^([A-Z][A-Za-z0-9 /&()'’-]{1,34}):\s+(.{1,200})$/;

/** Groups lines (already cleaned, no blanks) into paragraphs, lists and facts. */
function toBlocks(lines: string[], kind: SectionKind | 'intro'): Block[] {
  const blocks: Block[] = [];
  const listy = !['intro', 'important', 'other'].includes(kind);
  // In a list of short phrases, a full sentence ending in "." is a note, not an item
  const plain = lines.filter(l => !BULLET.test(l));
  const mostlyPhrases = plain.length >= 3 && plain.filter(l => /\.$/.test(l)).length / plain.length < 0.4;

  const push = (b: Block) => {
    const last = blocks[blocks.length - 1];
    if (b.kind === 'list' && last?.kind === 'list' && last.ordered === b.ordered) last.items.push(...b.items);
    else if (b.kind === 'facts' && last?.kind === 'facts') last.items.push(...b.items);
    else blocks.push(b);
  };

  // A line is a list item when it is a short phrase next to other short phrases; a sentence on
  // its own, a lead-in ending in ":" or several sentences on one line stay paragraphs.
  const multiSentence = (l: string) => /[.!?]\s+[A-Z]/.test(l);
  const candidate = lines.map(l => {
    if (BULLET.test(l) || l.endsWith(':') || multiSentence(l)) return false;
    if (listy) return l.length <= 180 && !(mostlyPhrases && /\.$/.test(l) && l.length > 80);
    return l.length <= 100 && !/[.!]$/.test(l);
  });

  lines.forEach((line, i) => {
    const bullet = line.match(BULLET);
    if (bullet) {
      const text = line.slice(bullet[0].length).trim();
      const fact = kind === 'overview' || kind === 'payment' ? text.match(FACT) : null;
      if (fact) push({ kind: 'facts', items: [{ label: fact[1].trim(), value: fact[2].trim() }] });
      else if (text) push({ kind: 'list', items: [text], ordered: /^\d/.test(bullet[0]) });
      return;
    }
    const fact = line.match(FACT);
    if (fact && (kind === 'overview' || kind === 'payment')) { push({ kind: 'facts', items: [{ label: fact[1].trim(), value: fact[2].trim() }] }); return; }
    const inRun = candidate[i] && (candidate[i - 1] || candidate[i + 1] || BULLET.test(lines[i - 1] ?? '') || BULLET.test(lines[i + 1] ?? ''));
    if (inRun) push({ kind: 'list', items: [line], ordered: false });
    else push({ kind: 'para', text: line });
  });

  // Two loose sentences after an ordinary paragraph are closing remarks, not a list
  blocks.forEach((b, i) => {
    const prev = blocks[i - 1];
    if (b.kind === 'list' && !b.ordered && b.items.length < 3 && prev?.kind === 'para' && !prev.text.endsWith(':')
        && b.items.every(t => lines.includes(t))) {
      blocks.splice(i, 1, ...b.items.map(text => ({ kind: 'para' as const, text })));
    }
  });
  return blocks;
}

/** Splits a section's lines at sub-headings ("Month 1 – …") into groups. */
function sectionBlocks(lines: string[], kind: SectionKind): Block[] {
  const subIdx = lines.map((l, i) => (SUBHEADING.test(l) && l.length <= 90 && !/\.$/.test(l) ? i : -1)).filter(i => i >= 0);
  if (subIdx.length < 2 || kind === 'overview' || kind === 'payment') return toBlocks(lines, kind);
  const out: Block[] = [];
  if (subIdx[0] > 0) out.push(...toBlocks(lines.slice(0, subIdx[0]), kind));
  subIdx.forEach((start, n) => {
    const end = n + 1 < subIdx.length ? subIdx[n + 1] : lines.length;
    const title = lines[start].replace(/:\s*$/, '');
    const body = lines.slice(start + 1, end);
    // One sentence under a stage reads better as a paragraph than a one-item list
    const blocks = body.length === 1 && body[0].length > 60 ? [{ kind: 'para' as const, text: body[0] }] : toBlocks(body, kind);
    out.push({ kind: 'group', title, blocks });
  });
  return out;
}

function parsePayment(lines: string[]): ParsedDescription['payment'] {
  const lead: string[] = [];
  const methods: PaymentMethod[] = [];
  for (const raw of lines) {
    const numbered = raw.match(/^\d+[.)]\s+(.+)$/);
    if (numbered && !FACT.test(numbered[1])) { methods.push({ name: numbered[1].replace(/^BKash\b/i, 'bKash'), details: [], notes: [] }); continue; }
    const text = raw.replace(BULLET, '').trim();
    const fact = text.match(FACT);
    const cur = methods[methods.length - 1];
    if (cur && fact) cur.details.push({ label: fact[1].trim(), value: fact[2].trim() });
    else if (cur) cur.notes.push(text);
    else lead.push(text);
  }
  return methods.length || lead.length ? { lead, methods } : null;
}

export function parseCourseDescription(text: string | null | undefined): ParsedDescription {
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n').map(clean).filter(Boolean);
  const intro: string[] = [];
  const raw: { kind: SectionKind; title: string; lines: string[] }[] = [];
  lines.forEach((line, i) => {
    const h = headingOf(line) ?? (i + 1 < lines.length && looksLikeHeading(line) && raw.length + intro.length > 0 && !SUBHEADING.test(line)
      ? { kind: 'other' as SectionKind, title: line.replace(/:\s*$/, '') } : null);
    if (h) raw.push({ ...h, lines: [] });
    else if (raw.length) raw[raw.length - 1].lines.push(line);
    else intro.push(line);
  });

  // A stray "Other" heading inside a list section (e.g. an item in Title Case) stays in that list
  const merged: typeof raw = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (s.kind === 'other' && prev && prev.kind !== 'other' && prev.kind !== 'important' && s.lines.length === 0) prev.lines.push(s.title);
    else merged.push(s);
  }

  let payment: ParsedDescription['payment'] = null;
  const used = new Map<string, number>();
  const sections: DescSection[] = [];
  for (const s of merged) {
    if (s.kind === 'payment') { payment = parsePayment(s.lines); continue; }
    if (!s.lines.length) continue;
    const base = s.kind === 'other' ? s.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section' : s.kind;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    sections.push({ id: n > 1 ? `${base}-${n}` : base, kind: s.kind, title: s.title, blocks: sectionBlocks(s.lines, s.kind) });
  }
  return { intro: toBlocks(intro, 'intro'), sections, payment };
}

/* ---------- Helpers for the course page */

const NAV_LABEL: Partial<Record<SectionKind, string>> = {
  overview: 'At a glance', highlights: 'Highlights', outcomes: 'Outcomes', content: 'Curriculum',
  audience: 'Who it is for', requirements: 'Requirements', careers: 'Opportunities', why: 'Why us',
  important: 'Important', payment: 'Payment',
};
/** A heading short enough for the section links: the part before a dash, cut at a whole word. */
function shortTitle(title: string) {
  const head = title.split(/\s[–—-]\s/)[0].replace(/[?:]$/, '');
  if (head.length <= 26) return head;
  let out = '';
  for (const w of head.split(' ')) { if ((out + ' ' + w).trim().length > 26) break; out = (out + ' ' + w).trim(); }
  return out || head.slice(0, 26);
}
export const navLabel = (s: DescSection) => (s.kind === 'content' && /plan|schedule|timetable/i.test(s.title) ? 'Learning plan' : NAV_LABEL[s.kind]) ?? shortTitle(s.title);

/** Closing lines ("Enrol today and …") are lifted out of the sections into the final call to action. */

const SHORT_SENTENCES = (t: string) => {
  const parts = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.length >= 2 && parts.every(p => p.split(/\s+/).length <= 6);
};
export function isClosingLine(t: string) {
  return t.endsWith('!') || SHORT_SENTENCES(t)
    || /^(start|take|enrol|enroll|learn|join|begin|prepare|turn|master|don['’]t|your|two|one|make|unlock|achieve|build|discover|step)\b/i.test(t);
}

/** Moves trailing closing lines out of each section. Returns the sections and the lines. */
export function liftClosingLines(sections: DescSection[]): { sections: DescSection[]; closing: string[] } {
  const closing: string[] = [];
  const out = sections.map(s => {
    if (s.kind === 'overview') return s;
    const blocks = [...s.blocks];
    const taken: string[] = [];
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      if (last.kind !== 'para' || !isClosingLine(last.text)) break;
      taken.unshift(last.text);
      blocks.pop();
    }
    closing.push(...taken);
    return { ...s, blocks };
  });
  return { sections: out.filter(s => s.blocks.length), closing };
}
