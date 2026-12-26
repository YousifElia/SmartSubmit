/**
 * Spans of time back from today, to look at the applications sent in them:
 * the last 30 days, a few months, a recruiting season, or since a given day.
 */
import type { Job, TimeRange } from '../types';

const DAY = 86_400_000;

/** The choices, in the order they're offered. */
export const TIME_RANGES: TimeRange[] = ['all', '30d', '3m', '6m', '12m', 'season', 'since'];

/** Midnight at the start of a day, here. */
function startOfDay(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The day that many months before, at midnight: Mar 31 less a month is the last day of February. */
function monthsBack(now: number, months: number): number {
  const d = new Date(startOfDay(now));
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d.getTime();
}

/** August 1st of this recruiting season: this year's once it has come, else last year's. */
export function seasonStart(now: number): number {
  const year = new Date(now).getFullYear();
  const august = new Date(year, 7, 1).getTime();
  return now >= august ? august : new Date(year - 1, 7, 1).getTime();
}

/** When the range starts, or null for all of time (and for "since" with no day picked). */
export function rangeStart(range: TimeRange, since: number | null, now = Date.now()): number | null {
  switch (range) {
    case '30d':
      return startOfDay(now - 29 * DAY);
    case '3m':
      return monthsBack(now, 3);
    case '6m':
      return monthsBack(now, 6);
    case '12m':
      return monthsBack(now, 12);
    case 'season':
      return seasonStart(now);
    case 'since':
      return typeof since === 'number' && Number.isFinite(since) ? startOfDay(since) : null;
    default:
      return null;
  }
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** The range's name in a list of choices: "Last 3 months", "This season, since Aug 1". */
export function rangeLabel(range: TimeRange, now = Date.now()): string {
  switch (range) {
    case '30d':
      return 'Last 30 days';
    case '3m':
      return 'Last 3 months';
    case '6m':
      return 'Last 6 months';
    case '12m':
      return 'Last 12 months';
    case 'season':
      return `This season, since ${new Date(seasonStart(now)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
    case 'since':
      return 'Since a date';
    default:
      return 'All time';
  }
}

/** The range as the end of a sentence: "so far", "in the last 3 months", "since Aug 1, 2026". */
export function rangePhrase(range: TimeRange, since: number | null, now = Date.now()): string {
  const start = rangeStart(range, since, now);
  if (start === null) return 'so far';
  if (range === 'season' || range === 'since') return `since ${day(start)}`;
  return `in the ${rangeLabel(range, now).toLowerCase()}`;
}

/** When an application was sent, or saved if it has no applied date. */
export const sentAt = (job: Pick<Job, 'appliedAt' | 'capturedAt'>) => job.appliedAt ?? job.capturedAt;

/** The jobs sent from the start on (all of them for no start). */
export function withinRange<T extends Pick<Job, 'appliedAt' | 'capturedAt'>>(jobs: T[], start: number | null): T[] {
  return start === null ? jobs : jobs.filter((job) => sentAt(job) >= start);
}
