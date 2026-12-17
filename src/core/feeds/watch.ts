/**
 * Following job lists on GitHub: where a list lives, what counts as new on
 * it, and which postings the person wants to hear about. Pure functions; the
 * background script does the fetching and the storing (see
 * `background/feeds.ts`).
 */
import { canonicalUrl, countriesIn, postingKey, type JobCapture } from '../jobs/extract';
import { siteFromHost } from '../sites';
import type { Feed, FeedFilter, FeedState, Posting } from '../types';
import { CITIZENS_ONLY, NO_SPONSORSHIP, parseListing, parseSimplifyListings } from './parse';

export const RAW_HOST = 'raw.githubusercontent.com';

/** Where a list lives. An empty branch is the repository's default; an empty path, its README. */
export interface FeedSource {
  repo: string;
  branch: string;
  path: string;
  /** From a link to a folder: the README to read is in it. */
  folder?: string;
}

const NAME = /^[A-Za-z0-9_.-]+$/;

/**
 * Read what someone pasted: "owner/name", a github.com link to the
 * repository, a branch, a folder or a file, or a raw.githubusercontent.com link.
 */
export function parseFeedInput(input: string): FeedSource | null {
  let text = input.trim();
  if (!text) return null;
  text = text.replace(/^git@github\.com:/i, 'https://github.com/');
  if (/^(www\.)?github\.com\//i.test(text) || new RegExp(`^${RAW_HOST.replace(/\./g, '\\.')}/`, 'i').test(text)) text = `https://${text}`;

  let parts: string[];
  let raw = false;
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (host === RAW_HOST) raw = true;
    else if (host !== 'github.com' && host !== 'www.github.com') return null;
    parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  } else {
    parts = text.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
  }
  const [owner, name] = parts;
  if (!owner || !name) return null;
  const repo = `${owner}/${name.replace(/\.git$/i, '')}`;
  if (!repo.split('/').every((p) => NAME.test(p) && !/^\.+$/.test(p))) return null;

  let branch = '';
  let path = '';
  let folder = '';
  if (raw) {
    // raw.githubusercontent.com/<owner>/<name>/<branch>/<path>
    branch = parts[2] ?? '';
    path = parts.slice(3).join('/');
    if (branch === 'refs' && parts[3] === 'heads') {
      branch = parts[4] ?? '';
      path = parts.slice(5).join('/');
    }
    if (!path) return null;
  } else if (parts[2] === 'blob' || parts[2] === 'tree' || parts[2] === 'raw') {
    // github.com/<owner>/<name>/blob/<branch>/<path>, or tree/<branch>/<folder>;
    // a branch with a slash in its name can't be told apart from a folder, so
    // the first part is taken.
    branch = parts[3] ?? '';
    const rest = parts.slice(4).join('/');
    if (parts[2] === 'tree') folder = rest;
    else path = rest;
  }
  if (branch === 'HEAD') branch = '';
  return folder ? { repo, branch, path, folder } : { repo, branch, path };
}

/** The file's address on GitHub's raw-content host. */
export function rawUrl(source: FeedSource, path = source.path): string {
  const file = path
    .split('/')
    .map((p) => encodeURIComponent(p))
    .join('/');
  return `https://${RAW_HOST}/${source.repo}/${encodeURIComponent(source.branch || 'HEAD')}/${file}`;
}

/** Where people see the list. */
export function pageUrl(source: FeedSource): string {
  const base = `https://github.com/${source.repo}`;
  if (!source.path) return source.branch ? `${base}/tree/${source.branch}` : base;
  if (/^readme(\.\w+)?$/i.test(source.path) && !source.branch) return base;
  return `${base}/blob/${source.branch || 'HEAD'}/${source.path}`;
}

/** How a list is named on the page: the repository, and the file, or the folder of a README, when it isn't the repository's README. */
export function feedName(source: FeedSource): string {
  const place = source.path.replace(/(^|\/)readme(\.\w+)?$/i, '');
  return place ? `${source.repo} · ${place}` : source.repo;
}

/** README names to try, most common first, when a repository is given without a file. */
export const README_NAMES = ['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README.markdown', 'README'];

/** The postings in a list file. */
export function readList(path: string, text: string, now = Date.now()): Posting[] {
  if (/\.json$/i.test(path) || /^\s*\[\s*\{/.test(text)) {
    try {
      return parseSimplifyListings(JSON.parse(text));
    } catch {
      return [];
    }
  }
  return parseListing(text, now);
}

/** A quick fingerprint of a whole file, to tell when it changed. */
export function textHash(text: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${text.length.toString(36)}-${h.toString(36)}`;
}

// ───────────────────────────── New postings ─────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
/** A posting that left the list is remembered this long, so its return isn't news. */
const REMEMBER_MS = 120 * DAY;

export const emptyFeedState = (): FeedState => ({ postings: [], seen: {}, goneAt: {}, baselineAt: null });

/**
 * Take in what a check found. The first time a list is read, everything on
 * it is the baseline: only postings added after that are new.
 */
export function mergeCheck(state: FeedState, postings: Posting[], now: number): { state: FeedState; added: Posting[] } {
  const baseline = state.baselineAt === null;
  const before = state.goneAt ?? {};
  const seen: Record<string, number> = {};
  const goneAt: Record<string, number> = {};
  const added: Posting[] = [];
  for (const posting of postings) {
    const at = state.seen[posting.key];
    if (at !== undefined) {
      seen[posting.key] = at;
      continue;
    }
    seen[posting.key] = now;
    if (!baseline) added.push(posting);
  }
  // Remember what left the list for a while: lists drop and restore rows.
  for (const [key, at] of Object.entries(state.seen)) {
    if (key in seen) continue;
    const left = before[key] ?? now;
    if (now - left >= REMEMBER_MS) continue;
    seen[key] = at;
    goneAt[key] = left;
  }
  return { state: { postings, seen, goneAt, baselineAt: state.baselineAt ?? now }, added };
}

/** Postings still waiting to be looked at: those that were fresh and are still listed, then the new ones. */
export function stillFresh(fresh: string[], postings: Posting[], added: Posting[]): string[] {
  const listed = new Set(postings.map((p) => p.key));
  return [...new Set([...fresh.filter((key) => listed.has(key)), ...added.map((p) => p.key)])];
}

// ───────────────────────────── Filters ─────────────────────────────

export const emptyFilter = (): FeedFilter => ({ roles: '', locations: '', exclude: '', hideCitizenOnly: false, hideNoSponsorship: false });

export function filterIsSet(filter: FeedFilter): boolean {
  return !!(filter.roles.trim() || filter.locations.trim() || filter.exclude.trim() || filter.hideCitizenOnly || filter.hideNoSponsorship);
}

/** The terms in a filter field: separated by commas, semicolons or lines. */
export function terms(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A term at the start of a word ("engineer" finds "Engineering"); short ones only as whole words ("ML", "QA"). */
function mentions(text: string, term: string): boolean {
  const end = term.replace(/\s+/g, ' ').length <= 3 ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(term).replace(/\s+/g, '\\s+')}${end}`, 'iu').test(text);
}

/** A place in a location: by name, or by country ("Canada" finds "Toronto, ON"). */
function inPlace(location: string, term: string): boolean {
  if (mentions(location, term)) return true;
  const countries = countriesIn(` ${term} `);
  if (countries.size === 0) return false;
  const there = countriesIn(location);
  return [...countries].some((c) => there.has(c));
}

/** Whether a posting passes a list's filter. */
export function matches(posting: Posting, filter: FeedFilter): boolean {
  const roles = terms(filter.roles);
  if (roles.length > 0 && !roles.some((t) => mentions(`${posting.title} · ${posting.category}`, t))) return false;
  const places = terms(filter.locations);
  if (places.length > 0 && !places.some((t) => inPlace(posting.location, t))) return false;
  const skip = terms(filter.exclude);
  if (skip.some((t) => mentions(`${posting.title} · ${posting.company} · ${posting.location} · ${posting.category}`, t))) return false;
  if (filter.hideCitizenOnly && posting.notes.includes(CITIZENS_ONLY)) return false;
  if (filter.hideNoSponsorship && posting.notes.includes(NO_SPONSORSHIP)) return false;
  return true;
}

/** How many postings on a list are fresh and pass its filter. */
export function countFresh(feed: Feed, postings: Posting[], fresh: string[]): number {
  if (fresh.length === 0) return 0;
  const waiting = new Set(fresh);
  return postings.filter((p) => waiting.has(p.key) && matches(p, feed.filter)).length;
}

// ───────────────────────────── Tracking ─────────────────────────────

/**
 * A posting as an application to track. Its key is the one the posting's own
 * page gives, so opening it later fills in the same record.
 */
export function postingJob(posting: Posting): JobCapture {
  let url: URL | null = null;
  try {
    url = new URL(posting.url);
  } catch {
    // A list can name a company without a link.
  }
  const site = url ? siteFromHost(url.hostname) : 'generic';
  return {
    key: url ? postingKey(site, url) : `list:${posting.key}`,
    site,
    url: url ? canonicalUrl(url) : '',
    title: posting.title,
    company: posting.company,
    location: posting.location,
    description: '',
    blocks: [],
  };
}
