/**
 * Reading the job lists people keep on GitHub (Simplify's internship and
 * new-grad lists and the many like them): a table of postings in a README,
 * written in HTML or Markdown, or Simplify's own listings.json.
 *
 * It runs in the background script, which has no DOM, so the tables are read
 * with plain string handling. Rows marked closed (🔒, or struck through) are
 * left out; "↳" repeats the company of the row above.
 */
import type { Posting } from '../types';

export type { Posting };

export const NO_SPONSORSHIP = 'No sponsorship';
export const CITIZENS_ONLY = 'U.S. citizenship required';

type Role = 'company' | 'title' | 'location' | 'link' | 'posted';

const ROLES: [Role, RegExp][] = [
  ['company', /^(company|companies|employer|name|organi[sz]ation|firm)$/],
  ['title', /^(role|roles|position|positions|title|job|job title|opening|openings|notes|program|description)$/],
  ['location', /^(location|locations|where|city|office)$/],
  ['link', /^(application|application link|apply|link|links|url|posting|job link)$/],
  ['posted', /^(date posted|posted|date|date added|added|age|opened|since)$/],
];

const MARKERS: [RegExp, string][] = [
  [/🛂/u, NO_SPONSORSHIP],
  [/🇺🇸/u, CITIZENS_ONLY],
  [/🎓/u, 'Advanced degree required'],
];

const CLOSED = /🔒|\bclosed\b/iu;

// ───────────────────────────── Text ─────────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const point = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      // A malformed one ("&#99999999;") stays as written rather than stopping the whole read.
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** The readable text of a cell, Markdown or HTML: locations folded behind "<details>" listed with "; ". */
export function cellText(cell: string): string {
  return decode(
    cell
      .replace(/<summary[\s\S]*?<\/summary>/gi, '')
      .replace(/<br\s*\/?>|<\/br>/gi, '; ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|~~|`/g, '')
      .replace(/(^|\s)~([^~]+)~(?=\s|$)/g, '$1$2'),
  )
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*;\s*/g, '; ')
    .replace(/^[\s;]+|[\s;]+$/g, '')
    .trim();
}

/** Only web addresses: a list is someone else's text, and its links end up on a page. */
const isWebAddress = (url: string) => /^https?:\/\//i.test(url.trim());

/** Links in a cell, in order. */
function linksIn(cell: string): string[] {
  const out: string[] = [];
  for (const m of cell.matchAll(/href\s*=\s*"([^"]+)"|href\s*=\s*'([^']+)'|\]\((https?:\/\/[^)\s]+)\)/gi)) out.push(decode(m[1] ?? m[2] ?? m[3] ?? ''));
  return out.filter(isWebAddress);
}

/** An application address without the list's tracking parameters. */
export function cleanUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    for (const name of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(name) || (/^(ref|src|source)$/i.test(name) && /simplify|github|ghlist/i.test(url.searchParams.get(name) ?? ''))) url.searchParams.delete(name);
    }
    url.hash = url.hash.replace(/^#utm_source=.*$/i, '');
    return url.toString();
  } catch {
    return raw.trim();
  }
}

/** Is this a link to the list maker's own page about the posting, rather than the application? */
const AGGREGATOR = /(^|\.)simplify\.jobs$|(^|\.)github\.com$|(^|\.)imgur\.com$/i;

function bestLink(...cells: string[]): string {
  const all = cells.flatMap(linksIn);
  const direct = all.find((u) => {
    try {
      return !AGGREGATOR.test(new URL(u).hostname);
    } catch {
      return false;
    }
  });
  return cleanUrl(direct ?? all[0] ?? '');
}

/** A short stable key: FNV-1a over two seeds. */
export function keyOf(...parts: string[]): string {
  const text = parts.map((p) => p.toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
  const hash = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return `${hash(2166136261)}${hash(0x9747b28c)}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = 24 * 60 * 60 * 1000;

/** "Mar 03", "Mar 03, 2026", "2026-03-03", "5d", "2w", "1mo": when it was posted. */
export function postedTime(text: string, now = Date.now()): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const age = /^(\d+)\s*(d|day|days|w|wk|week|weeks|mo|month|months|h|hr|hour|hours)$/.exec(t);
  if (age) {
    const n = Number(age[1]);
    const unit = age[2]!;
    const span = unit.startsWith('h') ? DAY / 24 : unit.startsWith('w') ? 7 * DAY : unit.startsWith('mo') ? 30 * DAY : DAY;
    return now - n * span;
  }
  const monthDay = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t);
  if (monthDay) {
    const month = MONTHS.indexOf(monthDay[1]!);
    if (month < 0) return null;
    const today = new Date(now);
    let year = monthDay[3] ? Number(monthDay[3]) : today.getFullYear();
    let at = Date.UTC(year, month, Number(monthDay[2]));
    // No year written: the most recent such date, never one in the future.
    if (!monthDay[3] && at > now + DAY) at = Date.UTC(--year, month, Number(monthDay[2]));
    return at;
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
}

// ───────────────────────────── Tables ─────────────────────────────

function roleOf(header: string): Role | null {
  const name = cellText(header)
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [role, pattern] of ROLES) if (pattern.test(name)) return role;
  return null;
}

/** A row of cells (raw HTML or Markdown) into a posting, or null when it isn't one or is closed. */
function toPosting(cells: string[], columns: Partial<Record<Role, number>>, previous: string, category: string, now: number): Posting | null {
  const cell = (role: Role) => (columns[role] !== undefined ? (cells[columns[role]!] ?? '') : '');
  const rawCompany = cell('company');
  const rawTitle = cell('title');
  // Struck through, or marked with a lock: closed.
  if (/~~[^~]+~~|(^|\s)~[^~\s][^~]*~(\s|$)|<(s|del|strike)>/i.test(`${rawCompany} ${rawTitle}`)) return null;
  if (CLOSED.test(cell('link')) || /🔒/u.test(cells.join(' '))) return null;

  let company = cellText(rawCompany);
  if (/^↳|^[-–—]?\s*↳/.test(company) || company === '↳') company = previous;
  const title = cellText(rawTitle);
  const url = bestLink(cell('link'), rawTitle, rawCompany);
  if (!company || (!title && !url)) return null;
  const posted = cellText(cell('posted'));
  const notes = MARKERS.filter(([pattern]) => pattern.test(cells.join(' '))).map(([, note]) => note);
  return {
    key: keyOf(company, title, url.replace(/[?#].*$/, '')),
    company,
    title: title || 'Open roles',
    location: cellText(cell('location')),
    url,
    category,
    posted,
    postedAt: postedTime(posted, now),
    notes,
  };
}

/** Headings that say nothing about the postings under them. */
const NOT_A_SECTION = /^(legend|the list|see (the )?full list|table of contents|contents|jobs?|postings?|open roles|list)$/i;

interface Section {
  at: number;
  name: string;
}

/** The telling headings in a list, in order, without their emoji and "Roles". */
function sectionsOf(text: string): Section[] {
  const out: Section[] = [];
  for (const heading of text.matchAll(/^#{2,4}\s+(.+)$|<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gim)) {
    const name = cellText(heading[1] ?? heading[2] ?? '')
      .replace(/\b(internship|new grad|job)?\s*roles?$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (name && !NOT_A_SECTION.test(name)) out.push({ at: heading.index ?? 0, name });
  }
  return out;
}

/** The section a table at this position sits under. */
function sectionAt(sections: Section[], at: number): string {
  let name = '';
  for (const section of sections) {
    if (section.at > at) break;
    name = section.name;
  }
  return name;
}

function htmlTables(text: string, sections: Section[], now: number): Posting[] {
  const out: Posting[] = [];
  for (const table of text.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => [...r[1]!.matchAll(/<t([hd])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((c) => c[2]!));
    if (rows.length < 2) continue;
    const columns: Partial<Record<Role, number>> = {};
    rows[0]!.forEach((header, i) => {
      const role = roleOf(header);
      if (role && columns[role] === undefined) columns[role] = i;
    });
    if (columns.company === undefined || (columns.title === undefined && columns.link === undefined)) continue;
    const category = sectionAt(sections, table.index ?? 0);
    let previous = '';
    for (const cells of rows.slice(1)) {
      const posting = toPosting(cells, columns, previous, category, now);
      const company = cellText(cells[columns.company] ?? '');
      if (company && company !== '↳') previous = company;
      if (posting) out.push(posting);
    }
  }
  return out;
}

function splitRow(line: string): string[] {
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return body.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

function markdownTables(text: string, sections: Section[], now: number): Posting[] {
  const out: Posting[] = [];
  // Where each line starts in the text, counting Windows line endings, so a
  // table is matched with the heading above it.
  const lines: string[] = [];
  const starts: number[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    starts.push(offset);
    offset += line.length + 1;
    lines.push(line.replace(/\r$/, ''));
  }
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|/.test(lines[i]!) || !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1]!)) continue;
    const columns: Partial<Record<Role, number>> = {};
    splitRow(lines[i]!).forEach((header, n) => {
      const role = roleOf(header);
      if (role && columns[role] === undefined) columns[role] = n;
    });
    let j = i + 2;
    if (columns.company !== undefined && (columns.title !== undefined || columns.link !== undefined)) {
      const category = sectionAt(sections, starts[i]!);
      let previous = '';
      for (; j < lines.length && /^\s*\|/.test(lines[j]!); j++) {
        const cells = splitRow(lines[j]!);
        const posting = toPosting(cells, columns, previous, category, now);
        const company = cellText(cells[columns.company] ?? '');
        if (company && company !== '↳') previous = company;
        if (posting) out.push(posting);
      }
    }
    i = j - 1;
  }
  return out;
}

/** Every open posting in a README's tables, HTML or Markdown, without repeats. */
export function parseListing(text: string, now = Date.now()): Posting[] {
  const seen = new Set<string>();
  const sections = sectionsOf(text);
  return [...htmlTables(text, sections, now), ...markdownTables(text, sections, now)].filter((p) => !seen.has(p.key) && seen.add(p.key));
}

// ───────────────────────────── listings.json ─────────────────────────────

interface SimplifyListing {
  id?: string;
  company_name?: string;
  title?: string;
  locations?: string[];
  url?: string;
  date_posted?: number;
  active?: boolean;
  is_visible?: boolean;
  sponsorship?: string;
  category?: string;
}

/** Simplify's listings.json: the open, visible postings. */
export function parseSimplifyListings(data: unknown): Posting[] {
  if (!Array.isArray(data)) return [];
  const out: Posting[] = [];
  for (const raw of data as SimplifyListing[]) {
    if (!raw || raw.active === false || raw.is_visible === false) continue;
    const company = (raw.company_name ?? '').trim();
    const title = (raw.title ?? '').trim();
    const url = isWebAddress(raw.url ?? '') ? cleanUrl(raw.url!) : '';
    if (!company || !title || !url) continue;
    const postedAt = typeof raw.date_posted === 'number' ? raw.date_posted * 1000 : null;
    const notes: string[] = [];
    if (/does not offer/i.test(raw.sponsorship ?? '')) notes.push(NO_SPONSORSHIP);
    if (/citizenship/i.test(raw.sponsorship ?? '')) notes.push(CITIZENS_ONLY);
    out.push({
      key: raw.id ? `s${keyOf(raw.id)}` : keyOf(company, title, url.replace(/[?#].*$/, '')),
      company,
      title,
      location: (raw.locations ?? []).join('; '),
      url,
      category: raw.category ?? '',
      posted: postedAt ? new Date(postedAt).toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' }) : '',
      postedAt,
      notes,
    });
  }
  return out;
}
