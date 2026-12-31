/**
 * Putting a tailored resume's changes into the person's own LaTeX file.
 *
 * Resumes are written in every style of LaTeX, so this changes only what it
 * can find for certain: a bullet whose printed text is exactly one the
 * resume has, or a list of skills written out item by item. Everything else
 * in the file (the layout, the person's own commands, the comments) is left
 * alone, and what couldn't be placed is reported for them to do by hand.
 */
import { dice, norm } from '../autofill/text';
import { mentions } from '../jobs/keywords';
import type { ResumeDoc, ResumeSkillGroup } from '../types';
import { addSkills } from './addSkills';
import { parseResumeText } from './heuristics';
import { latexToText } from './latex';
import { escapeLatex, safeItem } from './toLatex';

export interface LatexEdit {
  tex: string;
  /** What was changed, in a few words each. */
  done: string[];
  /** What the tailored version has that couldn't be put in: for the person to do. */
  todo: string[];
}

interface Span {
  start: number;
  end: number;
}

/** A piece of the source that prints one bullet: the text itself, and the whole command or \item around it. */
interface Unit {
  text: Span;
  whole: Span;
  prints: string;
}

const similar = (a: string, b: string) => dice(norm(a), norm(b));
/** Printed text, for comparing: letters and digits only, since spacing, quotes and dashes vary. */
const key = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}+#%$]+/gu, '');

/** The source with comments and escaped characters blanked out, position for position, so structure can be read safely. */
function skeleton(tex: string): string {
  return tex.replace(/\\[^A-Za-z]|%[^\n]*/g, (m) => (m[0] === '%' ? ' '.repeat(m.length) : m === '\\\\' ? m : `\\${' '.repeat(m.length - 1)}`)).replace(/\\\\/g, '  ');
}

/** Where the group opened at `open` closes, or -1. */
function closing(bones: string, open: number): number {
  let depth = 0;
  for (let i = open; i < bones.length; i++) {
    if (bones[i] === '{') depth++;
    else if (bones[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

function trimmed(tex: string, start: number, end: number): Span {
  while (start < end && /\s/.test(tex[start]!)) start++;
  while (end > start && /\s/.test(tex[end - 1]!)) end--;
  return { start, end };
}

class Source {
  readonly bones: string;
  readonly from: number;
  readonly to: number;
  private readonly preamble: string;
  /** What the file prints before any body: CV classes set the name and contact details from the preamble. */
  private readonly header: string;
  private readonly units: Unit[];

  constructor(readonly tex: string) {
    this.bones = skeleton(tex);
    const begin = this.bones.indexOf('\\begin{document}');
    const end = this.bones.lastIndexOf('\\end{document}');
    this.from = begin < 0 ? 0 : begin + '\\begin{document}'.length;
    this.to = end < this.from ? tex.length : end;
    this.preamble = begin < 0 ? '' : tex.slice(0, begin);
    this.header = '';
    this.header = this.prints('');
    this.units = this.findUnits();
  }

  /** What a piece of the body prints, with the person's own commands in force. */
  prints(piece: string): string {
    try {
      const text = latexToText(this.preamble ? `${this.preamble}\\begin{document}\n${piece}\n\\end{document}` : piece);
      return this.header && text.startsWith(this.header) ? text.slice(this.header.length).trim() : text;
    } catch {
      return '';
    }
  }

  private findUnits(): Unit[] {
    const found: { text: Span; whole: Span }[] = [];
    const body = this.bones.slice(this.from, this.to);
    // \command{text}
    for (const m of body.matchAll(/\\[A-Za-z]+\*?\s*\{/g)) {
      const open = this.from + m.index + m[0].length - 1;
      const close = closing(this.bones, open);
      if (close < 0 || close > this.to || /^\\(begin|end|section|subsection)\b/.test(m[0])) continue;
      found.push({ text: trimmed(this.tex, open + 1, close), whole: { start: this.from + m.index, end: close + 1 } });
    }
    // \item text, up to the next item or the end of the list
    for (const m of body.matchAll(/\\item\b(\s*\[[^\]]*\])?/g)) {
      const start = this.from + m.index;
      const textStart = start + m[0].length;
      let end = textStart;
      for (let depth = 0; end < this.to; end++) {
        const c = this.bones[end];
        if (c === '{') depth++;
        else if (c === '}' && --depth < 0) break;
        else if (c === '\\' && depth === 0 && /^\\(item\b|begin\b|end\b|[A-Za-z]*(End|end|Stop)\b)/.test(this.bones.slice(end, end + 40))) break;
      }
      const text = trimmed(this.tex, textStart, end);
      if (text.end > text.start) found.push({ text, whole: { start, end: text.end } });
    }
    // The text of a section on its own, as a summary is written
    for (const m of body.matchAll(/\\section\*?\s*\{/g)) {
      const close = closing(this.bones, this.from + m.index + m[0].length - 1);
      if (close < 0) continue;
      const next = this.bones.indexOf('\\section', close);
      const text = trimmed(this.tex, close + 1, next < 0 || next > this.to ? this.to : next);
      if (text.end > text.start) found.push({ text, whole: text });
    }
    return found
      .filter((f) => f.text.end - f.text.start >= 12 && f.text.end - f.text.start <= 2500)
      .map((f) => ({ ...f, prints: key(this.prints(this.tex.slice(f.text.start, f.text.end))) }))
      .filter((f) => f.prints.length >= 8);
  }

  /** The piece that prints exactly this text and nothing else: the innermost text, in the outermost command. */
  find(text: string, taken: ReadonlySet<number>): Unit | null {
    const wanted = key(text);
    if (!wanted) return null;
    const same = this.units.filter((u) => u.prints === wanted && !taken.has(u.whole.start));
    if (same.length === 0) return null;
    const first = Math.min(...same.map((u) => u.whole.start));
    // Copies of the same words elsewhere are a different place in the file.
    const here = same.filter((u) => u.whole.start === first || (u.whole.start > first && u.whole.end <= Math.max(...same.filter((x) => x.whole.start === first).map((x) => x.whole.end))));
    const inner = here.reduce((a, b) => (b.text.end - b.text.start < a.text.end - a.text.start ? b : a));
    const outer = here.reduce((a, b) => (b.whole.end - b.whole.start > a.whole.end - a.whole.start ? b : a));
    return { text: inner.text, whole: outer.whole, prints: wanted };
  }
}

/** New wording for an old bullet, keeping what was bold in bold where the words are still there. */
function reword(source: Source, old: string, next: string): string {
  let out = safeItem(escapeLatex(next));
  for (const m of old.matchAll(/\\(textbf|textit|emph)\{([^{}\\]+)\}/g)) {
    const words = m[2]!.trim();
    const at = words.length > 1 ? out.search(new RegExp(`(?<![A-Za-z{])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z}])`)) : -1;
    if (at >= 0) out = `${out.slice(0, at)}\\${m[1]}{${words}}${out.slice(at + words.length)}`;
  }
  return key(source.prints(out)) === key(next) ? out : safeItem(escapeLatex(next));
}

interface Change extends Span {
  text: string;
}

/** Pair the bullets of one entry: which original each new one came from, if any. */
function trace(before: string[], after: string[]): (number | null)[] {
  const used = new Set<number>();
  const from: (number | null)[] = after.map((b) => {
    const i = before.findIndex((o, n) => !used.has(n) && key(o) === key(b));
    if (i < 0) return null;
    used.add(i);
    return i;
  });
  after.forEach((b, n) => {
    if (from[n] !== null) return;
    let best = -1;
    let score = 0.25;
    before.forEach((o, i) => {
      const s = used.has(i) ? 0 : similar(o, b);
      if (s > score) [best, score] = [i, s];
    });
    if (best >= 0) {
      used.add(best);
      from[n] = best;
    }
  });
  return from;
}

/** Rewrite one entry's bullets in place: reworded, reordered, dropped. Null when they can't all be found. */
function changeBullets(source: Source, bullets: string[], after: string[], taken: Set<number>): Change[] | null {
  const units = bullets.map((b) => {
    const unit = source.find(b, taken);
    if (unit) taken.add(unit.whole.start);
    return unit;
  });
  if (bullets.length === after.length && bullets.every((b, i) => key(b) === key(after[i]!))) return [];
  // A "bullet" that is no bullet in the file (a city on a line of its own) matters only if the new version uses it.
  const lost = new Set(units.flatMap((u, i) => (u ? [] : [i])));
  if (trace(bullets, after).some((f) => f === null || lost.has(f))) return null;
  const before = bullets.filter((_, i) => !lost.has(i));
  const known = units.filter((u) => u !== null);
  if (after.length === 0 || after.length > known.length) return null;
  const from = trace(before, after);
  if (from.some((f) => f === null)) return null;
  const written = after.map((b, n) => {
    const i = from[n]!;
    const unit = known[i]!;
    const whole = source.tex.slice(unit.whole.start, unit.whole.end);
    if (key(before[i]!) === key(b)) return whole;
    const old = source.tex.slice(unit.text.start, unit.text.end);
    return source.tex.slice(unit.whole.start, unit.text.start) + reword(source, old, b) + source.tex.slice(unit.text.end, unit.whole.end);
  });
  const slots = [...known].sort((a, b) => a.whole.start - b.whole.start);
  // Between bullets there should be nothing but space and comments; if there is more, only reword.
  const between = slots.slice(1).map((s, i) => source.bones.slice(slots[i]!.whole.end, s.whole.start));
  if (between.some((gap) => gap.trim())) {
    const inOrder = from.every((f, n) => f === n) && after.length === before.length;
    return inOrder ? known.map((u, i) => ({ ...u.whole, text: written[i]! })) : null;
  }
  return slots.map((slot, i): Change => {
    if (i < written.length) return { ...slot.whole, text: written[i]! };
    // One fewer bullet: take out the slot and the space before it.
    return { start: slots[i - 1]!.whole.end, end: slot.whole.end, text: '' };
  });
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const SEPARATOR = '\\s*(?:,|;|\\||\\$\\|\\$|\\$\\\\cdot\\$|\\\\textbullet(?:\\{\\})?|•|·)\\s*';

/** Where a list of skills is written out, one after another. */
function skillList(source: Source, items: string[]): (Span & { separator: string }) | null {
  const one = (item: string) => `(?:${[...new Set([escapeLatex(item), item])].map(literal).join('|')})`;
  const body = source.tex.slice(source.from, source.to);
  // The whole list, else the end of it: a line break command in the middle is common.
  for (let skip = 0; skip <= Math.max(0, items.length - 2); skip++) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${items.slice(skip).map(one).join(`(${SEPARATOR})`)}(?![A-Za-z0-9])`, 'g');
    const hits = [...body.matchAll(pattern)].filter((m) => source.bones[source.from + m.index] !== ' ');
    if (hits.length !== 1) continue;
    const hit = hits[0]!;
    const separator = hit[1] ?? ', ';
    return { start: skip === 0 ? source.from + hit.index : -1, end: source.from + hit.index + hit[0].length, separator: /\n/.test(separator) ? ', ' : separator };
  }
  return null;
}

function changeSkills(source: Source, before: ResumeSkillGroup[], after: ResumeSkillGroup[], base: ResumeDoc): { changes: Change[]; done: string[]; todo: string[] } {
  const out = { changes: [] as Change[], done: [] as string[], todo: [] as string[] };
  const had = before.map((g) => g.items.join(', ')).join('\n');
  const isNew = (skill: string) => !mentions(skill, had) && !key(had).includes(key(skill));
  const fresh = [...new Set(after.flatMap((g) => g.items).filter(isNew))];
  const sameGroups = before.length === after.length && before.every((g) => after.some((a) => norm(a.category) === norm(g.category)));
  // Regrouped skills would mean rewriting the section's layout: keep the person's groups, and add to them.
  const target = sameGroups ? after : addSkills(base, fresh).doc.skills;
  for (const group of before) {
    const next = target.find((g) => norm(g.category) === norm(group.category));
    if (!next || next.items.join('|') === group.items.join('|')) continue;
    const added = next.items.filter(isNew);
    const place = skillList(source, group.items);
    if (!place) {
      if (added.length) out.todo.push(`Add ${added.join(', ')} to your skills${group.category ? `, under ${group.category}` : ''}.`);
      continue;
    }
    if (place.start >= 0) out.changes.push({ start: place.start, end: place.end, text: next.items.map(escapeLatex).join(place.separator) });
    else if (added.length) out.changes.push({ start: place.end, end: place.end, text: added.map((s) => place.separator + escapeLatex(s)).join('') });
    if (added.length) out.done.push(`Added ${added.join(', ')} to your skills${group.category ? ` under ${group.category}` : ''}`);
    else if (place.start >= 0) out.done.push(`Reordered ${group.category || 'your skills'}`);
  }
  const placed = new Set(before.flatMap((g) => target.find((t) => norm(t.category) === norm(g.category))?.items ?? []));
  const homeless = fresh.filter((s) => !placed.has(s));
  if (homeless.length) out.todo.push(`Add ${homeless.join(', ')} to your skills.`);
  return out;
}

/** The person's own LaTeX with a tailored resume's changes in it, or null when the file can't be edited safely. */
export function editLatex(tex: string, next: ResumeDoc): LatexEdit | null {
  const base = parseResumeText(latexToText(tex));
  const source = new Source(tex);
  const changes: Change[] = [];
  const done: string[] = [];
  const todo: string[] = [];
  const taken = new Set<number>();

  type Entry = { name: string; bullets: string[] };
  const entries = (doc: ResumeDoc): Entry[] => [
    ...doc.experience.map((x) => ({ name: [x.title, x.company].filter(Boolean).join(' at '), bullets: x.bullets })),
    ...doc.projects.map((x) => ({ name: x.name, bullets: x.bullets })),
  ];
  const after = entries(next);
  const used = new Set<Entry>();
  let reworded = 0;
  for (const entry of entries(base)) {
    const match = after.filter((a) => !used.has(a)).map((a) => ({ a, s: similar(a.name, entry.name) })).sort((a, b) => b.s - a.s)[0];
    if (!match || match.s < 0.6) {
      todo.push(`Your tailored version leaves out “${entry.name}”. It is still in this file.`);
      // Its bullets are spoken for, so the same words elsewhere aren't mixed up with them.
      changeBullets(source, entry.bullets, entry.bullets, taken);
      continue;
    }
    used.add(match.a);
    const edits = changeBullets(source, entry.bullets, match.a.bullets, taken);
    if (!edits) {
      todo.push(`Update the bullets under “${entry.name}” by hand: they couldn’t be matched line for line.`);
      continue;
    }
    const real = edits.filter((c) => c.text !== tex.slice(c.start, c.end));
    if (real.length) reworded++;
    changes.push(...real);
  }
  if (reworded) done.push(`Updated the bullets under ${reworded} ${reworded === 1 ? 'entry' : 'entries'}`);

  const [was, now] = [base.summary.trim(), next.summary.trim()];
  if (now && key(now) !== key(was)) {
    const unit = was ? source.find(was, taken) : null;
    if (unit) {
      changes.push({ ...unit.text, text: escapeLatex(now) });
      done.push('Updated the summary');
    } else {
      todo.push(`Add this summary if you want it: “${now}”`);
    }
  }

  const skills = changeSkills(source, base.skills, next.skills, base);
  changes.push(...skills.changes);
  done.push(...skills.done);
  todo.push(...skills.todo);

  // Last edit first, so earlier positions stay right. Edits never overlap: each bullet and list is used once.
  changes.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = tex;
  let limit = Infinity;
  for (const c of changes) {
    if (c.end > limit) return null;
    out = out.slice(0, c.start) + c.text + out.slice(c.end);
    limit = c.start;
  }

  // Read the result back: it has to print what was meant, with every brace closed.
  const braces = (s: string) => [...skeleton(s)].reduce((n, c) => n + (c === '{' ? 1 : c === '}' ? -1 : 0), 0);
  if (braces(out) !== braces(tex)) return null;
  const printed = key(latexToText(out));
  if (changes.some((c) => c.text && !printed.includes(key(source.prints(c.text))))) return null;
  return { tex: out, done, todo };
}
