import { describe, expect, it } from 'vitest';
import { dueReminders, FOLLOW_UP_WINDOW, isQuiet, remember, reminderText, type Reminder } from '@/core/jobs/reminders';
import type { Job, JobStatus, Settings } from '@/core/types';

const DAY = 86_400_000;
/** 10 in the morning, here, on a Wednesday. */
const NOW = new Date(2026, 5, 10, 10, 0).getTime();
const at = (daysAhead: number, hour = 12) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};

let n = 0;
const job = (status: JobStatus, extra: Partial<Job> = {}): Job => ({
  id: `j${++n}`,
  key: `k${n}`,
  site: 'lever',
  url: 'https://jobs.lever.co/acme/1',
  title: 'Software Engineer',
  company: 'Acme',
  location: '',
  description: '',
  blocks: [],
  capturedAt: 1,
  status,
  appliedAt: at(-20),
  resumeRef: null,
  notes: '',
  score: null,
  ...extra,
});

const ON: Settings['reminders'] = { followUp: true, followUpDays: 7, upcoming: true };
const OFF: Settings['reminders'] = { followUp: false, followUpDays: 7, upcoming: false };

describe('when reminders wait', () => {
  it('keeps quiet from 9 at night until 8 in the morning', () => {
    const hour = (h: number, m = 0) => new Date(2026, 5, 10, h, m).getTime();
    expect(isQuiet(hour(7, 59))).toBe(true);
    expect(isQuiet(hour(8))).toBe(false);
    expect(isQuiet(hour(20, 59))).toBe(false);
    expect(isQuiet(hour(21))).toBe(true);
    expect(isQuiet(hour(0))).toBe(true);
  });

  it('shows nothing at night, and nothing that is turned off', () => {
    const jobs = [job('applied', { appliedAt: at(-7, 9) }), job('interviewing', { reached: { interviewing: at(1) } })];
    expect(dueReminders(jobs, ON, {}, at(0, 22)).reminders).toEqual([]);
    expect(dueReminders(jobs, OFF, {}, NOW).reminders).toEqual([]);
    expect(dueReminders(jobs, ON, {}, NOW).reminders).toHaveLength(2);
  });
});

describe('following up', () => {
  it('brings up an application with no reply for the days set, for a few days, once', () => {
    const due = (appliedAt: number, status: JobStatus = 'applied', sent = {}) =>
      dueReminders([job(status, { id: 'x', appliedAt })], { ...ON, upcoming: false }, sent, NOW);
    expect(due(at(-6)).reminders).toEqual([]);
    // Counted in days, whatever the time it was applied.
    expect(due(at(-7, 23)).keys).toEqual(['follow:x']);
    expect(due(at(-(7 + FOLLOW_UP_WINDOW - 1))).keys).toEqual(['follow:x']);
    // Long past it: turning reminders on doesn't bring up every old one.
    expect(due(at(-(7 + FOLLOW_UP_WINDOW))).reminders).toEqual([]);
    // Heard back, or ended.
    expect(due(at(-7), 'oa').reminders).toEqual([]);
    expect(due(at(-7), 'rejected').reminders).toEqual([]);
    // Shown already.
    expect(due(at(-7), 'applied', { 'follow:x': NOW - DAY }).reminders).toEqual([]);
  });

  it('puts several due at once in one reminder', () => {
    const jobs = [job('applied', { appliedAt: at(-7) }), job('applied', { appliedAt: at(-8), company: 'Globex' }), job('applied', { appliedAt: at(-2) })];
    const { reminders, keys } = dueReminders(jobs, ON, {}, NOW);
    expect(reminders).toHaveLength(1);
    const [reminder] = reminders;
    expect(reminder?.kind === 'followUp' && reminder.jobs.map((j) => j.company)).toEqual(['Acme', 'Globex']);
    expect(keys).toEqual([`follow:${jobs[0]!.id}`, `follow:${jobs[1]!.id}`]);
  });

  it('leaves out an application with no day it was sent', () => {
    expect(dueReminders([job('applied', { appliedAt: null })], ON, {}, NOW).reminders).toEqual([]);
  });
});

describe('a step coming up', () => {
  const due = (reached: Job['reached'], status: JobStatus = 'interviewing', now = NOW, sent = {}) =>
    dueReminders([job(status, { id: 'x', reached })], { ...ON, followUp: false }, sent, now);

  it('is brought up the day before, once', () => {
    const { reminders, keys } = due({ interviewing: at(1) });
    expect(reminders).toEqual([expect.objectContaining({ kind: 'upcoming', stage: 'interviewing', today: false })]);
    expect(keys).toHaveLength(1);
    expect(due({ interviewing: at(1) }, 'interviewing', NOW, { [keys[0]!]: NOW }).reminders).toEqual([]);
    // The same key the next morning, so it isn't shown again then.
    expect(due({ interviewing: at(1) }, 'interviewing', at(1, 9)).keys).toEqual(keys);
  });

  it('is brought up that morning when the day before was missed', () => {
    expect(due({ screen: at(0) }, 'screen').reminders).toEqual([expect.objectContaining({ stage: 'screen', today: true })]);
    // Not once the day's half over, when it's likely happened.
    expect(due({ screen: at(0) }, 'screen', at(0, 13)).reminders).toEqual([]);
  });

  it('waits for one further ahead, and passes over one already noted', () => {
    expect(due({ interviewing: at(2) }).reminders).toEqual([]);
    // Noted when the status changed, an hour ago.
    expect(due({ interviewing: NOW - 3_600_000 }).reminders).toEqual([]);
  });

  it('covers an OA and every interview, but not an offer or an application that ended', () => {
    expect(due({ oa: at(1), interview3: at(1) }, 'interview3').reminders.map((r) => r.kind === 'upcoming' && r.stage)).toEqual(['oa', 'interview3']);
    expect(due({ offer: at(1) }, 'offer').reminders).toEqual([]);
    expect(due({ interviewing: at(1) }, 'withdrawn').reminders).toEqual([]);
  });
});

describe('remembering what was shown', () => {
  it('adds the new ones and forgets the ones long past', () => {
    const sent = { old: NOW - 61 * DAY, recent: NOW - 10 * DAY };
    expect(remember(sent, ['follow:a'], NOW)).toEqual({ recent: NOW - 10 * DAY, 'follow:a': NOW });
  });
});

describe('what a reminder says', () => {
  const follow = (jobs: Job[], days = 7): Reminder => ({ kind: 'followUp', jobs, days });

  it('names the company and the job to follow up on', () => {
    const one = job('applied', { id: 'a' });
    expect(reminderText(follow([one]))).toEqual({
      title: 'No reply from Acme yet',
      message: 'It’s been 1 week since you applied for Software Engineer. A short note to the recruiter can help.',
      jobId: 'a',
    });
    expect(reminderText(follow([job('applied', { company: '', title: '' })], 10)).title).toBe('No reply yet');
    expect(reminderText(follow([job('applied', { company: '', title: '' })], 10)).message).toBe('It’s been 10 days since you applied. A short note to the recruiter can help.');
  });

  it('lists several, and opens the list rather than one of them', () => {
    const names = ['Acme', 'Globex', 'Initech', 'Umbrella', 'Hooli'];
    const jobs = names.map((company) => job('applied', { company }));
    expect(reminderText(follow(jobs.slice(0, 2), 14))).toEqual({
      title: '2 applications with no reply for 2 weeks',
      message: 'Acme and Globex. A short note to each recruiter can help.',
      jobId: null,
    });
    expect(reminderText(follow(jobs.slice(0, 3))).message).toBe('Acme, Globex and Initech. A short note to each recruiter can help.');
    expect(reminderText(follow(jobs)).message).toBe('Acme, Globex, Initech and 2 more. A short note to each recruiter can help.');
  });

  it('says which step, where and when', () => {
    const one = job('interviewing', { id: 'b' });
    expect(reminderText({ kind: 'upcoming', job: one, stage: 'interviewing', at: at(1), today: false })).toEqual({
      title: 'Tomorrow: 1st interview at Acme',
      message: 'Software Engineer',
      jobId: 'b',
    });
    expect(reminderText({ kind: 'upcoming', job: one, stage: 'screen', at: at(0), today: true }).title).toBe('Today: Recruiter screen at Acme');
  });
});
