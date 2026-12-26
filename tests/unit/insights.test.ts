import { describe, expect, it } from 'vitest';
import { compare, groupJobs, headline, timing, type CompareContext } from '@/core/jobs/insights';
import type { Job, JobStatus } from '@/core/types';

let n = 0;
const job = (status: JobStatus, more: Partial<Job> = {}): Job => ({
  id: `j${++n}`,
  key: `k${n}`,
  site: 'greenhouse',
  url: 'https://boards.greenhouse.io/acme/jobs/1',
  title: 'Intern',
  company: 'Acme',
  location: '',
  description: '',
  blocks: [],
  capturedAt: 1,
  status,
  appliedAt: 1,
  resumeRef: null,
  notes: '',
  score: null,
  ...more,
});
const DAY = 86_400_000;
const none: CompareContext = { referrals: [], resumes: [] };
const rows = (groups: ReturnType<typeof compare>) => groups.map((g) => [g.label, g.total, g.oa, g.interview, g.offer]);

describe('what works', () => {
  it('counts how far each group got, leaving out jobs not applied to', () => {
    const jobs = [
      job('saved'),
      job('applied'),
      job('rejected', { reached: { oa: 5 } }),
      job('interview2', { reached: { interview2: 5 } }),
      job('accepted', { reached: { oa: 1, interviewing: 2, offer: 3 } }),
    ];
    expect(rows(compare(jobs, 'site', none))).toEqual([['Greenhouse', 4, 2, 2, 1]]);
  });

  it('groups by the strongest referral for each job', () => {
    const [referred, asked, toAsk, alone] = [job('interviewing'), job('rejected'), job('applied'), job('applied')];
    const context: CompareContext = {
      referrals: [
        { status: 'asked', jobIds: [referred!.id, asked!.id] },
        { status: 'agreed', jobIds: [referred!.id] },
        { status: 'declined', jobIds: [asked!.id] },
        { status: 'to-ask', jobIds: [toAsk!.id] },
      ],
      resumes: [],
    };
    const groups = compare([referred!, asked!, toAsk!, alone!], 'referral', context);
    expect(rows(groups)).toEqual([
      ['Referred', 1, 0, 1, 0],
      ['Asked, not referred', 1, 0, 0, 0],
      ['No referral', 2, 0, 0, 0],
    ]);
    expect(groups[0]!.ids).toEqual([referred!.id]);
  });

  it('groups by resume, tailored or by name, the biggest first and none noted last', () => {
    const context: CompareContext = { referrals: [], resumes: [{ id: 'r1', name: 'Software' }, { id: 'r2', name: 'Data' }] };
    const jobs = [
      job('applied', { resumeRef: { kind: 'resume', id: 'r2' } }),
      job('applied'),
      job('applied'),
      job('applied'),
      job('oa', { resumeRef: { kind: 'tailored', id: 't1' } }),
      job('oa', { resumeRef: { kind: 'tailored', id: 't2' } }),
      job('applied', { resumeRef: { kind: 'resume', id: 'gone' } }),
    ];
    expect(rows(compare(jobs, 'resume', context))).toEqual([
      ['Tailored for the job', 2, 2, 0, 0],
      ['A deleted resume', 1, 0, 0, 0],
      ['Data', 1, 0, 0, 0],
      ['No resume noted', 3, 0, 0, 0],
    ]);
  });

  it('groups by job site, with the rest together last, and by match score', () => {
    const jobs = [job('applied', { site: 'lever' }), job('applied', { site: 'generic' }), job('applied', { site: 'lever' }), job('applied')];
    expect(rows(compare(jobs, 'site', none)).map((r) => r[0])).toEqual(['Lever', 'Greenhouse', 'Other sites']);
    const scored = [job('applied', { score: 82 }), job('applied', { score: 45 }), job('applied', { score: 44 }), job('applied'), job('applied', { score: 70 })];
    expect(rows(compare(scored, 'match', none)).map((r) => [r[0], r[1]])).toEqual([
      ['70% or more', 2],
      ['45 to 69%', 1],
      ['Under 45%', 1],
      ['Not scored', 1],
    ]);
  });

  it('says which group got interviews most and least often, of those big enough', () => {
    const jobs = [
      ...Array.from({ length: 5 }, (_, i) => job(i < 2 ? 'interviewing' : 'applied', { site: 'lever' })),
      ...Array.from({ length: 10 }, (_, i) => job(i < 1 ? 'interviewing' : 'applied')),
      ...Array.from({ length: 2 }, () => job('interviewing', { site: 'ashby' })),
    ];
    expect(headline(compare(jobs, 'site', none), 'site')).toBe('Best interview rate: Lever, 40%. Lowest: Greenhouse, 10%.');
    expect(headline(compare(jobs.slice(0, 5), 'site', none), 'site')).toBeNull();
    // Not having a resume noted, or a score, isn't something that works or doesn't.
    expect(headline(compare(jobs, 'resume', none), 'resume')).toBeNull();
    const even = Array.from({ length: 10 }, (_, i) => job('applied', { site: i < 5 ? 'lever' : 'greenhouse' }));
    expect(headline(compare(even, 'site', none), 'site')).toBe('The same share got an interview in each group: 0%.');
  });

  it('finds the applications in a group picked, and what to call them', () => {
    const jobs = [job('applied', { site: 'lever' }), job('oa')];
    expect(groupJobs(jobs, { by: 'site', group: 'lever' }, none)).toEqual({ label: 'Job site: Lever', ids: [jobs[0]!.id] });
    expect(groupJobs(jobs, { by: 'site', group: 'ashby' }, none)).toBeNull();
  });
});

describe('timing', () => {
  const now = 1000 * DAY;
  const applied = 900 * DAY;

  it('takes the typical days to a first reply, a rejection included', () => {
    const jobs = [
      job('oa', { appliedAt: applied, reached: { oa: applied + 4 * DAY } }),
      job('interviewing', { appliedAt: applied, reached: { oa: applied + 10 * DAY, interviewing: applied + 2 * DAY } }),
      job('rejected', { appliedAt: applied, endedAt: applied + 20 * DAY }),
      // Marked no answer, or withdrawn: not a reply.
      job('ghosted', { appliedAt: applied, endedAt: applied + 30 * DAY }),
      // Days not known, or still ahead, don't count.
      job('oa', { appliedAt: applied, reached: { oa: 0 } }),
      job('interviewing', { appliedAt: applied, reached: { interviewing: now + DAY } }),
      job('rejected', { appliedAt: null, endedAt: applied }),
    ];
    expect(timing(jobs, now).firstReply).toEqual({ median: 4, shortest: 2, longest: 20, count: 3 });
  });

  it('takes the middle of an even count as halfway between the two', () => {
    const jobs = [2, 3, 9, 30].map((days) => job('oa', { appliedAt: applied, reached: { oa: applied + days * DAY } }));
    expect(timing(jobs, now).firstReply.median).toBe(6);
  });

  it('takes the days from the 1st interview to an offer, and from applying', () => {
    const jobs = [
      job('offer', { appliedAt: applied, reached: { interviewing: applied + 10 * DAY, offer: applied + 31 * DAY } }),
      job('accepted', { appliedAt: applied, reached: { offer: applied + 40 * DAY } }),
      job('declined', { appliedAt: applied, reached: { interviewing: applied + 50 * DAY, offer: applied + 45 * DAY } }),
    ];
    const t = timing(jobs, now);
    expect(t.interviewToOffer).toEqual({ median: 21, shortest: 21, longest: 21, count: 1 });
    expect(t.applyToOffer).toMatchObject({ median: 40, count: 3 });
    expect(timing([], now).firstReply).toEqual({ median: null, shortest: 0, longest: 0, count: 0 });
  });
});
