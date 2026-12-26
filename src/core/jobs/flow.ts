/**
 * Where applications went, as a flow from "Applications" through the steps
 * after it to how each one ended: the data behind the Sankey diagram on the
 * Applications page.
 */
import type { Job, JobStage } from '../types';
import { journey, type Outcome } from './status';

/** A step after applying, or the application itself. */
export type FlowStep = 'applied' | JobStage;

/** Where an application stopped: a way of ending, or still waiting for a first reply. */
export type FlowEnd = Outcome | 'waiting';

export interface FlowNode {
  id: string;
  /** A step reached, or where an application stopped. */
  kind: 'step' | 'outcome';
  key: FlowStep | FlowEnd;
  /** For an ending: the step it came after. */
  after?: FlowStep;
  label: string;
  /** Column in the chart, 0 for the applications. */
  column: number;
  /** Applications that reached it. */
  value: number;
  /** For a step: of those, the ones still waiting to hear back there. */
  waiting: number;
  /**
   * For "No answer" after applying: of those, the ones not marked so but
   * counted as no answer, having gone too long without a reply.
   */
  overdue: number;
  /** The jobs that reached it. */
  ids: string[];
}

export interface FlowLink {
  source: string;
  target: string;
  value: number;
  /** The jobs that went this way. */
  ids: string[];
}

export interface FlowOptions {
  /** When it is, to tell how long an application has waited. */
  now?: number;
  /** Days with no reply after which an application counts as no answer; 0 for only once it's marked. */
  noAnswerAfterDays?: number;
  /** Leave out applications that haven't heard back: still waiting, no answer, or withdrawn before any reply. */
  hideUnanswered?: boolean;
}

export interface ApplicationFlow {
  /** Applications in the flow. */
  total: number;
  /** Applications left out for not having heard back (see `hideUnanswered`). */
  hidden: number;
  /** What the shares are of: every application sent, or only those that heard back. */
  scope: 'all' | 'replied';
  noAnswerAfterDays: number;
  /** In column order, and within a column top to bottom. */
  nodes: FlowNode[];
  links: FlowLink[];
}

/** How long an application waits for a reply before it counts as no answer, unless set otherwise. */
export const NO_ANSWER_AFTER_DAYS = 28;

const DAY = 86_400_000;

const STEP_LABELS: Record<FlowStep, string> = {
  applied: 'Applications',
  oa: 'OA',
  screen: 'Recruiter screen',
  interviewing: '1st interview',
  interview2: '2nd interview',
  interview3: '3rd interview',
  interview4: '4th interview',
  offer: 'Offer received',
};

const END_LABELS: Record<FlowEnd, string> = {
  accepted: 'Accepted',
  declined: 'Declined',
  waiting: 'Waiting',
  rejected: 'Rejected',
  ghosted: 'No answer',
  withdrawn: 'Withdrawn',
};

// One with both an OA and a recruiter screen is drawn going through the OA first, whichever came first.
const STEP_COLUMN: Record<FlowStep, number> = { applied: 0, oa: 1, screen: 2, interviewing: 3, interview2: 4, interview3: 5, interview4: 6, offer: 7 };

/** Within a column, these sit below the step, in this order: still open first, then the endings. */
const END_ORDER: FlowEnd[] = ['accepted', 'declined', 'waiting', 'rejected', 'ghosted', 'withdrawn'];

/** An offer's answer is a step of its own; any other ending is drawn right after the step it ended. */
const endId = (end: FlowEnd, after: FlowStep) => (end === 'accepted' || end === 'declined' ? end : `${end}:${after}`);

/**
 * Applications sent, step by step. Each application flows from
 * "Applications" through every step it reached to how it ended. One with no
 * reply yet is waiting, until it has waited `noAnswerAfterDays`, when it
 * counts as no answer; one waiting further along stops at its step, counted
 * there as waiting.
 */
export function applicationFlow(jobs: Job[], options: FlowOptions = {}): ApplicationFlow {
  const now = options.now ?? Date.now();
  const days = options.noAnswerAfterDays ?? NO_ANSWER_AFTER_DAYS;
  const scope = options.hideUnanswered ? 'replied' : 'all';
  const nodes = new Map<string, FlowNode>();
  const links = new Map<string, FlowLink>();
  let total = 0;
  let hidden = 0;

  const step = (key: FlowStep): FlowNode => {
    let node = nodes.get(key);
    if (!node) {
      const label = key === 'applied' && scope === 'replied' ? 'Heard back' : STEP_LABELS[key];
      nodes.set(key, (node = { id: key, kind: 'step', key, label, column: STEP_COLUMN[key], value: 0, waiting: 0, overdue: 0, ids: [] }));
    }
    return node;
  };
  const end = (key: FlowEnd, after: FlowStep): FlowNode => {
    const id = endId(key, after);
    let node = nodes.get(id);
    if (!node) {
      const column = key === 'accepted' || key === 'declined' ? STEP_COLUMN.offer + 1 : STEP_COLUMN[after] + 1;
      nodes.set(id, (node = { id, kind: 'outcome', key, after, label: END_LABELS[key], column, value: 0, waiting: 0, overdue: 0, ids: [] }));
    }
    return node;
  };
  const link = (source: FlowNode, target: FlowNode, job: string) => {
    const id = `${source.id}>${target.id}`;
    const existing = links.get(id);
    if (existing) {
      existing.value++;
      existing.ids.push(job);
    } else links.set(id, { source: source.id, target: target.id, value: 1, ids: [job] });
  };
  const reach = (node: FlowNode, job: string) => {
    node.value++;
    node.ids.push(job);
  };

  for (const job of jobs) {
    const path = journey(job);
    if (!path) continue;
    // Never heard back, as far as anyone marked: no step after applying, and not turned down.
    if (options.hideUnanswered && path.steps.length === 1 && path.outcome !== 'rejected') {
      hidden++;
      continue;
    }
    total++;
    const steps = path.steps.map(step);
    for (const node of steps) reach(node, job.id);
    for (let i = 1; i < steps.length; i++) link(steps[i - 1]!, steps[i]!, job.id);
    const last = steps.at(-1)!;
    if (path.outcome) {
      const stop = end(path.outcome, last.key as FlowStep);
      reach(stop, job.id);
      link(last, stop, job.id);
    } else if (last.key === 'applied') {
      const overdue = days > 0 && now - (job.appliedAt ?? job.capturedAt) >= days * DAY;
      const stop = end(overdue ? 'ghosted' : 'waiting', 'applied');
      reach(stop, job.id);
      if (overdue) stop.overdue++;
      link(last, stop, job.id);
    } else last.waiting++;
  }

  // An ending sits beside the next step anyone reached after the one it came after, or in a column of its own.
  const stepColumns = [...nodes.values()].filter((n) => n.kind === 'step').map((n) => n.column);
  for (const node of nodes.values()) {
    if (node.kind !== 'outcome' || node.key === 'accepted' || node.key === 'declined') continue;
    const after = STEP_COLUMN[node.after!];
    const later = stepColumns.filter((c) => c > after);
    node.column = later.length ? Math.min(...later) : after + 1;
  }
  // Columns no step or ending landed in are left out.
  const used = [...new Set([...nodes.values()].map((n) => n.column))].sort((a, b) => a - b);
  const ordered = [...nodes.values()]
    .map((n) => ({ ...n, column: used.indexOf(n.column) }))
    .sort(
      (a, b) =>
        a.column - b.column ||
        Number(a.kind === 'outcome') - Number(b.kind === 'outcome') ||
        END_ORDER.indexOf(a.key as FlowEnd) - END_ORDER.indexOf(b.key as FlowEnd),
    );
  return { total, hidden, scope, noAnswerAfterDays: days, nodes: ordered, links: [...links.values()] };
}

/** A step as the end of "after …" or "of those at …". */
export const STEP_PHRASE: Record<FlowStep, string> = {
  applied: 'applying',
  oa: 'the OA',
  screen: 'the recruiter screen',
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
  if (node.key === 'waiting') return 'Waiting to hear back';
  if (node.kind === 'step' || !node.after) return node.label;
  return `${node.label} after ${STEP_PHRASE[node.after]}`;
}

/** What the shares in a flow are of. */
export const scopeName = (flow: Pick<ApplicationFlow, 'scope'>) => (flow.scope === 'all' ? 'all applications' : 'those that heard back');

/** "4 weeks", "10 days". */
export function waitLength(days: number): string {
  if (days % 7 === 0) return days === 7 ? '1 week' : `${days / 7} weeks`;
  return days === 1 ? '1 day' : `${days} days`;
}

/** A share as a whole percentage, with "<1%" for a sliver rather than "0%". */
export function percent(value: number, of: number): string {
  if (of <= 0) return '0%';
  const p = (value / of) * 100;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

/** "1 application", "12 applications". */
export const applications = (n: number) => `${n} ${n === 1 ? 'application' : 'applications'}`;

/**
 * One sentence on how far applications got: "40 applications so far: 6 got
 * an OA, 4 an interview and 1 an offer." `when` says which: "so far", "in
 * the last 3 months".
 */
export function flowSummary(flow: ApplicationFlow, when = 'so far'): string {
  if (flow.total === 0) return when === 'so far' ? 'No applications sent yet.' : `No applications sent ${when}.`;
  const reached = (key: FlowStep) => flow.nodes.find((n) => n.id === key)?.value ?? 0;
  const parts = [
    [reached('oa'), 'an OA'],
    [reached('screen'), 'a recruiter screen'],
    [reached('interviewing'), 'an interview'],
    [reached('offer'), 'an offer'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, what], i) => `${n} ${i === 0 ? 'got ' : ''}${what}`);
  const start = `${applications(flow.total)} ${when}`;
  if (parts.length === 0) return `${start}, with no OA, interview or offer yet.`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `${start}: ${list}.`;
}

// ───────────────────────────── Picking ─────────────────────────────

/** A band's id: where it comes from and goes to, "oa>interviewing". */
export const linkId = (link: Pick<FlowLink, 'source' | 'target'>) => `${link.source}>${link.target}`;

/** Part of the chart picked to list its applications: a step or ending, a band between two, or the ones still waiting at a step. */
export type FlowPick = { node: string } | { link: string } | { waiting: string };

export const samePick = (a: FlowPick | null, b: FlowPick) => JSON.stringify(a) === JSON.stringify(b);

/** What a node's applications are, as a heading for the list of them: "Reached the OA", "Rejected after the OA". */
function nodeHeading(node: FlowNode, flow: ApplicationFlow): string {
  if (node.id === 'applied') return flow.scope === 'all' ? 'All applications' : 'Heard back';
  return node.kind === 'step' ? `Reached ${STEP_PHRASE[node.key as FlowStep]}` : nodeTitle(node);
}

/** The applications in what's picked, and what to call them; null once it's no longer in the chart. */
export function pickedJobs(flow: ApplicationFlow, pick: FlowPick): { label: string; ids: string[] } | null {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  if ('node' in pick) {
    const node = byId.get(pick.node);
    return node ? { label: nodeHeading(node, flow), ids: node.ids } : null;
  }
  if ('link' in pick) {
    const link = flow.links.find((l) => linkId(l) === pick.link);
    const source = link && byId.get(link.source);
    const target = link && byId.get(link.target);
    if (!link || !source || !target) return null;
    const label = target.kind === 'step' ? `From ${STEP_PHRASE[source.key as FlowStep]} to ${STEP_PHRASE[target.key as FlowStep]}` : nodeTitle(target);
    return { label, ids: link.ids };
  }
  // Those still waiting at a step: the ones that reached it and went nowhere from it yet.
  const step = byId.get(pick.waiting);
  if (!step || step.kind !== 'step') return null;
  const moved = new Set(flow.links.filter((l) => l.source === step.id).flatMap((l) => l.ids));
  const ids = step.ids.filter((id) => !moved.has(id));
  return ids.length ? { label: `Waiting to hear back after ${STEP_PHRASE[step.key as FlowStep]}`, ids } : null;
}
