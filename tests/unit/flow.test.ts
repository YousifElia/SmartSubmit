import { describe, expect, it } from 'vitest';
import { applicationFlow, flowSummary, nodeTitle, percent, type ApplicationFlow } from '@/core/jobs/flow';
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

  it('ends each one after the step it stopped at, with those still waiting for any reply as no answer', () => {
    expect(value(flow, 'applied', 'ghosted:applied')).toBe(8);
    expect(node(flow, 'ghosted:applied')).toMatchObject({ value: 8, waiting: 5, label: 'No answer', after: 'applied' });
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
    expect(applicationFlow([job('saved'), job('started')])).toEqual({ total: 0, nodes: [], links: [] });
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
  });
});
