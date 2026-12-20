/**
 * Where applications went, as a flow from "Applications" through the steps
 * after it to how each one ended: the data behind the Sankey diagram on the
 * Applications page.
 */
import type { Job, JobStage } from '../types';
import { journey, type Outcome } from './status';

/** A step after applying, or the application itself. */
export type FlowStep = 'applied' | JobStage;

export interface FlowNode {
  id: string;
  /** A step reached, or a way of ending. */
  kind: 'step' | 'outcome';
  key: FlowStep | Outcome;
  /** For an ending: the step it came after. */
  after?: FlowStep;
  label: string;
  /** Column in the chart, 0 for the applications. */
  column: number;
  /** Applications that reached it. */
  value: number;
  /**
   * Of those, the ones still waiting to hear back there. For "No answer"
   * after applying: the ones still waiting, counted there.
   */
  waiting: number;
}

export interface FlowLink {
  source: string;
  target: string;
  value: number;
}

export interface ApplicationFlow {
  /** Applications sent. */
  total: number;
  /** In column order, and within a column top to bottom. */
  nodes: FlowNode[];
  links: FlowLink[];
}

const STEP_LABELS: Record<FlowStep, string> = {
  applied: 'Applications',
  oa: 'OA',
  interviewing: '1st interview',
  interview2: '2nd interview',
  interview3: '3rd interview',
  interview4: '4th interview',
  offer: 'Offer received',
};

const OUTCOME_LABELS: Record<Outcome, string> = {
  accepted: 'Accepted',
  declined: 'Declined',
  rejected: 'Rejected',
  ghosted: 'No answer',
  withdrawn: 'Withdrawn',
};

const STEP_COLUMN: Record<FlowStep, number> = { applied: 0, oa: 1, interviewing: 2, interview2: 3, interview3: 4, interview4: 5, offer: 6 };

/** Within a column, endings sit below the step, in this order. */
const OUTCOME_ORDER: Outcome[] = ['accepted', 'declined', 'rejected', 'ghosted', 'withdrawn'];

/** An offer's answer is a step of its own; any other ending is drawn right after the step it ended. */
const outcomeId = (outcome: Outcome, after: FlowStep) => (outcome === 'accepted' || outcome === 'declined' ? outcome : `${outcome}:${after}`);

/**
 * Applications sent, step by step. Each application flows from
 * "Applications" through every step it reached to how it ended. One still
 * waiting for any reply counts as "No answer"; one waiting further along
 * stops at its step, counted there as waiting.
 */
export function applicationFlow(jobs: Job[]): ApplicationFlow {
  const nodes = new Map<string, FlowNode>();
  const links = new Map<string, FlowLink>();
  let total = 0;

  const step = (key: FlowStep): FlowNode => {
    let node = nodes.get(key);
    if (!node) nodes.set(key, (node = { id: key, kind: 'step', key, label: STEP_LABELS[key], column: STEP_COLUMN[key], value: 0, waiting: 0 }));
    return node;
  };
  const outcome = (key: Outcome, after: FlowStep): FlowNode => {
    const id = outcomeId(key, after);
    let node = nodes.get(id);
    if (!node) {
      const column = key === 'accepted' || key === 'declined' ? STEP_COLUMN.offer + 1 : STEP_COLUMN[after] + 1;
      nodes.set(id, (node = { id, kind: 'outcome', key, after, label: OUTCOME_LABELS[key], column, value: 0, waiting: 0 }));
    }
    return node;
  };
  const link = (source: FlowNode, target: FlowNode) => {
    const id = `${source.id}>${target.id}`;
    const existing = links.get(id);
    if (existing) existing.value++;
    else links.set(id, { source: source.id, target: target.id, value: 1 });
  };

  for (const job of jobs) {
    const path = journey(job);
    if (!path) continue;
    total++;
    const steps = path.steps.map(step);
    for (const node of steps) node.value++;
    for (let i = 1; i < steps.length; i++) link(steps[i - 1]!, steps[i]!);
    const last = steps.at(-1)!;
    if (path.outcome) {
      const end = outcome(path.outcome, last.key as FlowStep);
      end.value++;
      link(last, end);
    } else if (last.key === 'applied') {
      const end = outcome('ghosted', 'applied');
      end.value++;
      end.waiting++;
      link(last, end);
    } else last.waiting++;
  }

  // Columns no step or ending landed in are left out.
  const used = [...new Set([...nodes.values()].map((n) => n.column))].sort((a, b) => a - b);
  const ordered = [...nodes.values()]
    .map((n) => ({ ...n, column: used.indexOf(n.column) }))
    .sort(
      (a, b) =>
        a.column - b.column ||
        Number(a.kind === 'outcome') - Number(b.kind === 'outcome') ||
        OUTCOME_ORDER.indexOf(a.key as Outcome) - OUTCOME_ORDER.indexOf(b.key as Outcome),
    );
  return { total, nodes: ordered, links: [...links.values()] };
}

/** A step as the end of "after …" or "of those at …". */
export const STEP_PHRASE: Record<FlowStep, string> = {
  applied: 'applying',
  oa: 'the OA',
  interviewing: 'the 1st interview',
  interview2: 'the 2nd interview',
  interview3: 'the 3rd interview',
  interview4: 'the 4th interview',
  offer: 'the offer',
};

/** What a node stands for, in full: "Rejected after the OA", "Accepted the offer". */
export function nodeTitle(node: FlowNode): string {
  if (node.key === 'accepted') return 'Accepted the offer';
  if (node.key === 'declined') return 'Declined the offer';
  if (node.kind === 'step' || !node.after) return node.label;
  return `${node.label} after ${STEP_PHRASE[node.after]}`;
}

/** A share as a whole percentage, with "<1%" for a sliver rather than "0%". */
export function percent(value: number, of: number): string {
  if (of <= 0) return '0%';
  const p = (value / of) * 100;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

/** "1 application", "12 applications". */
export const applications = (n: number) => `${n} ${n === 1 ? 'application' : 'applications'}`;

/** One sentence on how far applications got: "40 applications so far: 6 got an OA, 4 an interview and 1 an offer." */
export function flowSummary(flow: ApplicationFlow): string {
  if (flow.total === 0) return 'No applications sent yet.';
  const reached = (key: FlowStep) => flow.nodes.find((n) => n.id === key)?.value ?? 0;
  const parts = [
    [reached('oa'), 'an OA'],
    [reached('interviewing'), 'an interview'],
    [reached('offer'), 'an offer'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, what], i) => `${n} ${i === 0 ? 'got ' : ''}${what}`);
  const start = `${applications(flow.total)} so far`;
  if (parts.length === 0) return `${start}, with no OA, interview or offer yet.`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `${start}: ${list}.`;
}
