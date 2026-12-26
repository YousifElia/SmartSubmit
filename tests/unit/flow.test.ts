import { describe, expect, it } from 'vitest';
import { applicationFlow, flowSummary, nodeTitle, percent, pickedJobs, samePick, waitLength, type ApplicationFlow } from '@/core/jobs/flow';
import type { Job, JobStatus } from '@/core/types';

let n = 0;
const job = (status: JobStatus, reached?: Job['reached']): Job => ({
  id: `j${++n}`,
  key: `k${n}`,
  site: 'lever',
  url: 'https://jobs.lever.co/acme/1',
  title: 'Intern',
  company: 'Acme',
  location: '',
  description: '',
  blocks: [],
  capturedAt: 1,
  status,
  appliedAt: 2,
  resumeRef: null,
  notes: '',
  score: null,
  ...(reached ? { reached } : {}),
});
const many = (count: number, make: () => Job) => Array.from({ length: count }, make);
const DAY = 86_400_000;

const node = (flow: ApplicationFlow, id: string) => flow.nodes.find((x) => x.id === id);
const value = (flow: ApplicationFlow, source: string, target: string) => flow.links.find((l) => l.source === source && l.target === target)?.value ?? 0;

const JOBS = [
  ...many(2, () => job('saved')),
  job('started'),
  ...many(5, () => job('applied')),
  ...many(3, () => job('ghosted')),
  ...many(4, () => job('rejected')),
  job('withdrawn'),
  ...many(2, () => job('oa', { oa: 1 })),
  job('rejected', { oa: 1 }),
  job('interviewing', { oa: 1, interviewing: 2 }),
  job('interview2', { interview2: 3 }),
  job('ghosted', { interviewing: 2 }),
  job('offer', { oa: 1, interviewing: 2, interview2: 3, offer: 4 }),
  job('accepted', { interview3: 3, offer: 4 }),
  job('declined', { offer: 4 }),
];

describe('applicationFlow', () => {
  const flow = applicationFlow(JOBS);

  it('counts what was applied to, leaving out saved and started jobs', () => {
    expect(flow.total).toBe(22);
    expect(node(flow, 'applied')!.value).toBe(22);
  });

  it('counts each step, filling in earlier interviews and the offer an answer implies', () => {
    expect(node(flow, 'oa')!.value).toBe(5);
    expect(node(flow, 'interviewing')!.value).toBe(5);
    expect(node(flow, 'interview2')!.value).toBe(3);
    expect(node(flow, 'interview3')!.value).toBe(1);
    expect(node(flow, 'interview4')).toBeUndefined();
    expect(node(flow, 'offer')!.value).toBe(3);
  });

  it('joins each step to the next one an application reached', () => {
    expect(value(flow, 'applied', 'oa')).toBe(5);
    expect(value(flow, 'applied', 'interviewing')).toBe(3);
    expect(value(flow, 'oa', 'interviewing')).toBe(2);
    expect(value(flow, 'interview2', 'offer')).toBe(1);
    expect(value(flow, 'interview3', 'offer')).toBe(1);
    expect(value(flow, 'applied', 'offer')).toBe(1);
  });

  it('ends each one after the step it stopped at, with those that waited weeks for any reply as no answer', () => {
    // Applied to long ago, never marked: they count as no answer.
    expect(value(flow, 'applied', 'ghosted:applied')).toBe(8);
    expect(node(flow, 'ghosted:applied')).toMatchObject({ value: 8, overdue: 5, label: 'No answer', after: 'applied' });
    expect(node(flow, 'waiting:applied')).toBeUndefined();
    expect(value(flow, 'applied', 'rejected:applied')).toBe(4);
    expect(value(flow, 'applied', 'withdrawn:applied')).toBe(1);
    expect(value(flow, 'oa', 'rejected:oa')).toBe(1);
    expect(value(flow, 'interviewing', 'ghosted:interviewing')).toBe(1);
    expect(value(flow, 'offer', 'accepted')).toBe(1);
    expect(value(flow, 'offer', 'declined')).toBe(1);
  });

  it('stops one waiting further along at its step, counted there', () => {
    expect(node(flow, 'oa')!.waiting).toBe(2);
    expect(node(flow, 'interviewing')!.waiting).toBe(1);
    expect(node(flow, 'interview2')!.waiting).toBe(1);
    expect(node(flow, 'offer')!.waiting).toBe(1);
  });

  it('keeps every application: what reaches a step leaves it, ends there, or waits there', () => {
    for (const x of flow.nodes) {
      const into = flow.links.filter((l) => l.target === x.id).reduce((s, l) => s + l.value, 0);
      const out = flow.links.filter((l) => l.source === x.id).reduce((s, l) => s + l.value, 0);
      if (x.id !== 'applied') expect(into, x.id).toBe(x.value);
      if (x.kind === 'step') expect(out + x.waiting, x.id).toBe(x.value);
      else expect(out, x.id).toBe(0);
    }
  });

  it('puts the columns in order with none empty, each step above the endings beside it', () => {
    const columns = flow.nodes.map((x) => [x.id, x.column]);
    expect(columns).toEqual([
      ['applied', 0],
      ['oa', 1],
      ['rejected:applied', 1],
      ['ghosted:applied', 1],
      ['withdrawn:applied', 1],
      ['interviewing', 2],
      ['rejected:oa', 2],
      ['interview2', 3],
      ['ghosted:interviewing', 3],
      ['interview3', 4],
      // No one had a 4th interview, so its column is left out.
      ['offer', 5],
      ['accepted', 6],
      ['declined', 6],
    ]);
  });

  it('is empty with nothing applied to', () => {
    expect(applicationFlow([job('saved'), job('started')])).toEqual({ total: 0, hidden: 0, scope: 'all', noAnswerAfterDays: 28, nodes: [], links: [] });
  });
});

describe('waiting for a reply', () => {
  const applied = (at: number | null) => ({ ...job('applied'), appliedAt: at, capturedAt: 1_000 });

  it('counts one with no reply as waiting, until it has waited the weeks given', () => {
    const now = 100 * DAY;
    const flow = applicationFlow([applied(now - 3 * DAY), applied(now - 27 * DAY), applied(now - 28 * DAY), applied(now - 90 * DAY), job('ghosted')], { now });
    expect(node(flow, 'waiting:applied')).toMatchObject({ value: 2, label: 'Waiting', kind: 'outcome', after: 'applied', column: 1 });
    expect(node(flow, 'ghosted:applied')).toMatchObject({ value: 3, overdue: 2 });
    expect(value(flow, 'applied', 'waiting:applied')).toBe(2);
    expect(nodeTitle(node(flow, 'waiting:applied')!)).toBe('Waiting to hear back');
  });

  it('waits as long as asked, or until it is marked', () => {
    const now = 100 * DAY;
    const jobs = [applied(now - 10 * DAY), applied(now - 50 * DAY)];
    expect(node(applicationFlow(jobs, { now, noAnswerAfterDays: 7 }), 'ghosted:applied')!.value).toBe(2);
    expect(node(applicationFlow(jobs, { now, noAnswerAfterDays: 42 }), 'waiting:applied')!.value).toBe(1);
    const never = applicationFlow(jobs, { now, noAnswerAfterDays: 0 });
    expect(node(never, 'waiting:applied')!.value).toBe(2);
    expect(node(never, 'ghosted:applied')).toBeUndefined();
  });

  it('goes by when it was saved if it has no applied date', () => {
    const flow = applicationFlow([applied(null)], { now: 1_000 + 2 * DAY });
    expect(node(flow, 'waiting:applied')!.value).toBe(1);
  });

  it('puts waiting right below the next step, above the endings', () => {
    const now = 100 * DAY;
    const flow = applicationFlow([applied(now), job('oa', { oa: 1 }), job('rejected'), job('ghosted'), job('withdrawn')], { now });
    expect(flow.nodes.map((x) => x.id)).toEqual(['applied', 'oa', 'waiting:applied', 'rejected:applied', 'ghosted:applied', 'withdrawn:applied']);
  });
});

describe('leaving out the unanswered', () => {
  const flow = applicationFlow(JOBS, { hideUnanswered: true });

  it('leaves out those with no reply after applying, keeping those turned down', () => {
    // 5 never marked, 3 marked no answer, 1 withdrawn before hearing back.
    expect(flow.hidden).toBe(9);
    expect(flow.total).toBe(13);
    expect(flow.scope).toBe('replied');
    expect(node(flow, 'applied')).toMatchObject({ value: 13, label: 'Heard back' });
    expect(node(flow, 'rejected:applied')!.value).toBe(4);
    expect(node(flow, 'ghosted:applied')).toBeUndefined();
    expect(node(flow, 'waiting:applied')).toBeUndefined();
    expect(node(flow, 'withdrawn:applied')).toBeUndefined();
  });

  it('keeps every step after applying as it was', () => {
    const all = applicationFlow(JOBS);
    for (const id of ['oa', 'interviewing', 'interview2', 'interview3', 'offer', 'accepted', 'declined', 'ghosted:interviewing']) {
      expect(node(flow, id)!.value, id).toBe(node(all, id)!.value);
    }
  });

  it('hides nothing when everything heard back', () => {
    const replied = applicationFlow([job('rejected'), job('oa', { oa: 1 })], { hideUnanswered: true });
    expect(replied).toMatchObject({ total: 2, hidden: 0 });
  });
});

describe('words for the chart', () => {
  const flow = applicationFlow(JOBS);

  it('titles each node in full', () => {
    expect(nodeTitle(node(flow, 'rejected:oa')!)).toBe('Rejected after the OA');
    expect(nodeTitle(node(flow, 'ghosted:applied')!)).toBe('No answer after applying');
    expect(nodeTitle(node(flow, 'accepted')!)).toBe('Accepted the offer');
    expect(nodeTitle(node(flow, 'interview2')!)).toBe('2nd interview');
  });

  it('says how long in weeks when it can', () => {
    expect(waitLength(28)).toBe('4 weeks');
    expect(waitLength(7)).toBe('1 week');
    expect(waitLength(10)).toBe('10 days');
    expect(waitLength(1)).toBe('1 day');
  });

  it('rounds shares, never showing a sliver as nothing', () => {
    expect(percent(1, 3)).toBe('33%');
    expect(percent(1, 400)).toBe('<1%');
    expect(percent(0, 4)).toBe('0%');
    expect(percent(1, 0)).toBe('0%');
  });

  it('sums up how far applications got', () => {
    expect(flowSummary(flow)).toBe('22 applications so far: 5 got an OA, 5 an interview and 3 an offer.');
    expect(flowSummary(applicationFlow([job('interviewing')]))).toBe('1 application so far: 1 got an interview.');
    expect(flowSummary(applicationFlow([job('applied'), job('rejected')]))).toBe('2 applications so far, with no OA, interview or offer yet.');
    expect(flowSummary(applicationFlow([]))).toBe('No applications sent yet.');
    expect(flowSummary(applicationFlow([]), 'in the last 30 days')).toBe('No applications sent in the last 30 days.');
    expect(flowSummary(applicationFlow([job('oa', { oa: 1 })]), 'since Aug 1, 2026')).toBe('1 application since Aug 1, 2026: 1 got an OA.');
  });
});

describe('a recruiter screen', () => {
  const flow = applicationFlow(
    [
      job('screen', { screen: 1 }),
      job('rejected', { oa: 1, screen: 2 }),
      job('interviewing', { screen: 1, interviewing: 2 }),
      job('rejected', { oa: 1 }),
      job('rejected'),
    ],
    { now: 100 * DAY },
  );

  it('is a step of its own, after the OA', () => {
    expect(node(flow, 'screen')).toMatchObject({ label: 'Recruiter screen', value: 3, waiting: 1, column: 2 });
    expect(value(flow, 'applied', 'screen')).toBe(2);
    expect(value(flow, 'oa', 'screen')).toBe(1);
    expect(value(flow, 'screen', 'interviewing')).toBe(1);
    expect(nodeTitle(node(flow, 'rejected:screen')!)).toBe('Rejected after the recruiter screen');
    expect(flowSummary(flow)).toBe('5 applications so far: 2 got an OA, 3 a recruiter screen and 1 an interview.');
  });

  it('puts the endings after the OA beside it, and the ones after it beside the 1st interview', () => {
    expect(node(flow, 'rejected:applied')!.column).toBe(1);
    expect(node(flow, 'rejected:oa')!.column).toBe(2);
    expect(node(flow, 'rejected:screen')!.column).toBe(3);
    expect(node(flow, 'interviewing')!.column).toBe(3);
  });

  it('leaves no column empty when no one had one', () => {
    const plain = applicationFlow([job('rejected', { oa: 1 }), job('interviewing', { oa: 1, interviewing: 2 })]);
    expect(node(plain, 'rejected:oa')!.column).toBe(node(plain, 'interviewing')!.column);
  });
});

describe('picking part of the chart', () => {
  const rejected = job('rejected', { oa: 1 });
  const moved = job('interviewing', { oa: 1, interviewing: 2 });
  const waiting = job('oa', { oa: 1 });
  const plain = job('applied');
  const flow = applicationFlow([rejected, moved, waiting, plain, job('saved')], { now: 100 * DAY });

  it('keeps which applications reached each step and went each way', () => {
    expect(node(flow, 'applied')!.ids).toEqual([rejected.id, moved.id, waiting.id, plain.id]);
    expect(node(flow, 'oa')!.ids).toEqual([rejected.id, moved.id, waiting.id]);
    expect(flow.links.find((l) => l.source === 'oa' && l.target === 'rejected:oa')!.ids).toEqual([rejected.id]);
    expect(flow.links.find((l) => l.source === 'applied' && l.target === 'ghosted:applied')!.ids).toEqual([plain.id]);
    // Every link has as many as its value, and every node too.
    for (const item of [...flow.nodes, ...flow.links]) expect(item.ids).toHaveLength(item.value);
  });

  it('lists the applications at a step or an ending, with a heading for them', () => {
    expect(pickedJobs(flow, { node: 'oa' })).toEqual({ label: 'Reached the OA', ids: [rejected.id, moved.id, waiting.id] });
    expect(pickedJobs(flow, { node: 'rejected:oa' })).toEqual({ label: 'Rejected after the OA', ids: [rejected.id] });
    expect(pickedJobs(flow, { node: 'applied' })!.label).toBe('All applications');
    expect(pickedJobs(applicationFlow([rejected, plain], { hideUnanswered: true }), { node: 'applied' })!.label).toBe('Heard back');
  });

  it('lists those that went from one step to the next, and those still waiting at one', () => {
    expect(pickedJobs(flow, { link: 'oa>interviewing' })).toEqual({ label: 'From the OA to the 1st interview', ids: [moved.id] });
    expect(pickedJobs(flow, { link: 'applied>ghosted:applied' })).toEqual({ label: 'No answer after applying', ids: [plain.id] });
    expect(pickedJobs(flow, { waiting: 'oa' })).toEqual({ label: 'Waiting to hear back after the OA', ids: [waiting.id] });
    expect(pickedJobs(flow, { waiting: 'interviewing' })!.ids).toEqual([moved.id]);
  });

  it('finds nothing once what was picked is gone', () => {
    expect(pickedJobs(flow, { node: 'offer' })).toBeNull();
    expect(pickedJobs(flow, { link: 'oa>offer' })).toBeNull();
    expect(pickedJobs(flow, { waiting: 'offer' })).toBeNull();
    expect(pickedJobs(flow, { waiting: 'rejected:oa' })).toBeNull();
    // A step everyone moved on from has no one waiting.
    expect(pickedJobs(flow, { waiting: 'applied' })).toBeNull();
  });

  it('tells picks apart', () => {
    expect(samePick({ node: 'oa' }, { node: 'oa' })).toBe(true);
    expect(samePick({ node: 'oa' }, { waiting: 'oa' })).toBe(false);
    expect(samePick(null, { node: 'oa' })).toBe(false);
  });
});
