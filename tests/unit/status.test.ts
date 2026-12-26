import { describe, expect, it } from 'vitest';
import { isApplied, journey, rankOf, reachedOf, STATUS_GROUPS, statusLabel, stepsReached, withStatus } from '@/core/jobs/status';
import type { Job, JobStatus } from '@/core/types';

const job = (status: JobStatus, reached?: Job['reached']): Job => ({
  id: 'j1',
  key: 'k',
  site: 'lever',
  url: 'https://jobs.lever.co/acme/1',
  title: 'Intern',
  company: 'Acme',
  location: '',
  description: '',
  blocks: [],
  capturedAt: 1,
  status,
  appliedAt: null,
  resumeRef: null,
  notes: '',
  score: null,
  ...(reached ? { reached } : {}),
});

describe('statuses', () => {
  it('names each one, and passes one from a newer version through', () => {
    expect(statusLabel('interviewing')).toBe('1st interview');
    expect(statusLabel('interview3')).toBe('3rd interview');
    expect(statusLabel('ghosted')).toBe('No answer');
    expect(statusLabel('offer')).toBe('Offer received');
    expect(statusLabel('callback' as JobStatus)).toBe('callback');
  });

  it('ranks the steps in order, with every ending last', () => {
    const steps: JobStatus[] = ['saved', 'started', 'applied', 'oa', 'interviewing', 'interview2', 'interview3', 'interview4', 'offer', 'accepted'];
    expect(steps.map(rankOf)).toEqual([...steps.map(rankOf)].sort((a, b) => a - b));
    expect(new Set(steps.map(rankOf)).size).toBe(steps.length);
    for (const ending of ['declined', 'rejected', 'ghosted', 'withdrawn', 'unknown'] as JobStatus[]) expect(rankOf(ending)).toBe(rankOf('accepted'));
    expect(isApplied('started')).toBe(false);
    expect(isApplied('ghosted')).toBe(true);
  });

  it('groups every status once for the picker', () => {
    const all = STATUS_GROUPS.flatMap((g) => g.statuses.map((s) => s.value));
    expect(new Set(all).size).toBe(15);
    expect(STATUS_GROUPS.map((g) => g.label)).toEqual(['Not applied yet', 'In progress', 'Closed']);
  });
});

describe('withStatus', () => {
  it('notes when each step after applying was reached', () => {
    let j = withStatus(job('applied'), 'oa', 100);
    expect(j).toMatchObject({ status: 'oa', reached: { oa: 100 } });
    j = withStatus(j, 'interview2', 200);
    expect(j.reached).toEqual({ oa: 100, interview2: 200 });
    // Reaching a step again keeps the first date.
    j = withStatus(withStatus(j, 'rejected', 300), 'interview2', 400);
    expect(j.reached).toEqual({ oa: 100, interview2: 200 });
  });

  it('takes going back as a correction, dropping the steps after', () => {
    const j = withStatus(job('interview3', { oa: 1, interviewing: 2, interview3: 3 }), 'interviewing', 9);
    expect(j.reached).toEqual({ oa: 1, interviewing: 2 });
    expect(withStatus(j, 'applied', 9).reached).toEqual({});
    expect(withStatus(j, 'saved', 9).reached).toEqual({});
  });

  it('keeps the steps that led to an ending, and an answered offer means there was one', () => {
    expect(withStatus(job('interviewing', { interviewing: 5 }), 'rejected', 9).reached).toEqual({ interviewing: 5 });
    expect(withStatus(job('offer', { offer: 5 }), 'accepted', 9).reached).toEqual({ offer: 5 });
    expect(withStatus(job('interview2', { interview2: 5 }), 'declined', 9).reached).toEqual({ interview2: 5, offer: 9 });
  });

  it('keeps an OA and a recruiter screen whichever came first', () => {
    const screened = withStatus(withStatus(job('applied'), 'screen', 10), 'oa', 20);
    expect(screened.reached).toEqual({ screen: 10, oa: 20 });
    expect(withStatus(screened, 'screen', 30).reached).toEqual({ screen: 10, oa: 20 });
    expect(stepsReached(screened).map((s) => s.stage)).toEqual(['oa', 'screen']);
    expect(journey(screened)!.steps).toEqual(['applied', 'oa', 'screen']);
    expect(journey(withStatus(screened, 'interview2', 40))!.steps).toEqual(['applied', 'oa', 'screen', 'interviewing', 'interview2']);
    // Going back to applied is still a correction.
    expect(withStatus(screened, 'applied', 50).reached).toEqual({});
    expect(statusLabel('screen')).toBe('Recruiter screen');
  });

  it('notes when an application ended, and forgets it once it opens again', () => {
    const rejected = withStatus(job('oa', { oa: 5 }), 'rejected', 9);
    expect(rejected.endedAt).toBe(9);
    expect(withStatus(rejected, 'withdrawn', 12).endedAt).toBe(12);
    const reopened = withStatus(rejected, 'interviewing', 20);
    expect(reopened).not.toHaveProperty('endedAt');
    expect(withStatus(job('applied'), 'oa', 5)).not.toHaveProperty('endedAt');
  });

  it('works from what a job tracked before the steps were kept implies', () => {
    expect(reachedOf(job('interviewing'))).toEqual({ interviewing: 0 });
    expect(reachedOf(job('accepted'))).toEqual({ offer: 0 });
    expect(reachedOf(job('rejected'))).toEqual({});
    expect(withStatus(job('interviewing'), 'interview2', 7).reached).toEqual({ interviewing: 0, interview2: 7 });
  });
});

describe('stepsReached', () => {
  it('lists the steps in order with their dates, counting the current one', () => {
    expect(stepsReached(job('interview2', { interviewing: 4, oa: 2 }))).toEqual([
      { stage: 'oa', at: 2 },
      { stage: 'interviewing', at: 4 },
      { stage: 'interview2', at: 0 },
    ]);
    expect(stepsReached(job('declined', { interviewing: 4 }))).toEqual([
      { stage: 'interviewing', at: 4 },
      { stage: 'offer', at: 0 },
    ]);
  });

  it('leaves out steps past the current one, and has none before applying', () => {
    // Moved back by a version that didn't keep the steps.
    expect(stepsReached(job('oa', { oa: 1, interviewing: 2 }))).toEqual([{ stage: 'oa', at: 1 }]);
    expect(stepsReached(job('applied', { oa: 1 }))).toEqual([]);
    expect(stepsReached(job('started', { oa: 1 }))).toEqual([]);
  });
});

describe('journey', () => {
  it('is null for a job not applied to', () => {
    expect(journey(job('saved'))).toBeNull();
    expect(journey(job('started'))).toBeNull();
  });

  it('fills in the interviews before the latest one', () => {
    expect(journey(job('interview3', { oa: 1, interview3: 3 }))).toEqual({ steps: ['applied', 'oa', 'interviewing', 'interview2', 'interview3'], outcome: null });
    expect(journey(job('interviewing'))).toEqual({ steps: ['applied', 'interviewing'], outcome: null });
  });

  it('ends with how it ended', () => {
    expect(journey(job('rejected', { oa: 1 }))).toEqual({ steps: ['applied', 'oa'], outcome: 'rejected' });
    expect(journey(job('ghosted'))).toEqual({ steps: ['applied'], outcome: 'ghosted' });
    expect(journey(job('accepted', { interview2: 1 }))).toEqual({ steps: ['applied', 'interviewing', 'interview2', 'offer'], outcome: 'accepted' });
    expect(journey(job('accepted'))).toEqual({ steps: ['applied', 'offer'], outcome: 'accepted' });
  });
});
