import { describe, expect, it } from 'vitest';
import { rangeLabel, rangePhrase, rangeStart, seasonStart, sentAt, withinRange } from '@/core/jobs/range';

const at = (year: number, month: number, day: number, hour = 0) => new Date(year, month - 1, day, hour).getTime();

describe('time ranges', () => {
  const now = at(2026, 12, 26, 15);

  it('starts each range at midnight, a day or some months back', () => {
    expect(rangeStart('all', null, now)).toBeNull();
    expect(rangeStart('30d', null, now)).toBe(at(2026, 11, 27));
    expect(rangeStart('3m', null, now)).toBe(at(2026, 9, 26));
    expect(rangeStart('6m', null, now)).toBe(at(2026, 6, 26));
    expect(rangeStart('12m', null, now)).toBe(at(2025, 12, 26));
  });

  it('keeps to the end of a shorter month', () => {
    expect(rangeStart('3m', null, at(2026, 5, 31, 9))).toBe(at(2026, 2, 28));
    expect(rangeStart('6m', null, at(2028, 8, 31, 9))).toBe(at(2028, 2, 29));
  });

  it('takes a season from August 1st, last year’s until this year’s comes', () => {
    expect(seasonStart(now)).toBe(at(2026, 8, 1));
    expect(seasonStart(at(2026, 7, 31, 23))).toBe(at(2025, 8, 1));
    expect(seasonStart(at(2026, 8, 1))).toBe(at(2026, 8, 1));
    expect(rangeStart('season', null, now)).toBe(at(2026, 8, 1));
  });

  it('starts "since" on the day picked, and covers everything until one is', () => {
    expect(rangeStart('since', at(2026, 10, 3, 12), now)).toBe(at(2026, 10, 3));
    expect(rangeStart('since', null, now)).toBeNull();
  });

  it('names each range, in a list and in a sentence', () => {
    expect(rangeLabel('3m', now)).toBe('Last 3 months');
    expect(rangeLabel('season', now)).toMatch(/^This season, since Aug 1$/);
    expect(rangePhrase('all', null, now)).toBe('so far');
    expect(rangePhrase('30d', null, now)).toBe('in the last 30 days');
    expect(rangePhrase('season', null, now)).toMatch(/^since Aug 1, 2026$/);
    expect(rangePhrase('since', null, now)).toBe('so far');
  });

  it('picks the applications sent from the start on, or saved if never sent', () => {
    const jobs = [
      { id: 'a', appliedAt: at(2026, 12, 1), capturedAt: at(2026, 6, 1) },
      { id: 'b', appliedAt: null, capturedAt: at(2026, 12, 2) },
      { id: 'c', appliedAt: at(2026, 6, 1), capturedAt: at(2026, 6, 1) },
    ];
    expect(sentAt(jobs[1]!)).toBe(at(2026, 12, 2));
    expect(withinRange(jobs, at(2026, 11, 27)).map((j) => j.id)).toEqual(['a', 'b']);
    expect(withinRange(jobs, null)).toBe(jobs);
  });
});
