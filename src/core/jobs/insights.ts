/**
 * What the applications say: how far they got by referral, resume, job site
 * and match score, and how long the steps took.
 */
import { SITE_NAMES, type SiteId } from '../sites';
import type { Job, Referral, ReferralStatus, Resume } from '../types';
import { percent } from './flow';
import { journey, ROUNDS } from './status';

/** What to compare applications by. */
export type Comparison = 'referral' | 'resume' | 'site' | 'match';

export const COMPARISONS: { value: Comparison; label: string }[] = [
  { value: 'referral', label: 'Referral' },
  { value: 'resume', label: 'Resume' },
  { value: 'site', label: 'Job site' },
  { value: 'match', label: 'Match score' },
];

/** Applications that have something in common, and how far they got. */
export interface Group {
  key: string;
  label: string;
  /** Applications sent. */
  total: number;
  /** Of those, how many got an OA, an interview (any round) and an offer. */
  oa: number;
  interview: number;
  offer: number;
  /** The jobs in it. */
  ids: string[];
}

/** Fewer applications than this make a share that says little. */
export const FEW = 5;

export interface CompareContext {
  referrals: Pick<Referral, 'status' | 'jobIds'>[];
  resumes: Pick<Resume, 'id' | 'name'>[];
}

/** How strongly someone backed each job: a referral beats asking, which beats nothing. */
const BACKING: Record<ReferralStatus, number> = { referred: 2, agreed: 2, asked: 1, declined: 1, 'to-ask': 0 };

const REFERRAL_GROUPS = [
  { key: 'referred', label: 'Referred' },
  { key: 'asked', label: 'Asked, not referred' },
  { key: 'none', label: 'No referral' },
];

const MATCH_GROUPS = [
  { key: 'high', label: '70% or more' },
  { key: 'middle', label: '45 to 69%' },
  { key: 'low', label: 'Under 45%' },
  { key: 'none', label: 'Not scored' },
];

/** Which group each application goes in, and the groups in the order they're shown (null: biggest first). */
function grouping(by: Comparison, context: CompareContext): { of: (job: Job) => { key: string; label: string }; order: string[] | null; last?: string } {
  switch (by) {
    case 'referral': {
      const backing = new Map<string, number>();
      for (const referral of context.referrals) {
        for (const id of referral.jobIds) backing.set(id, Math.max(backing.get(id) ?? 0, BACKING[referral.status] ?? 0));
      }
      return {
        of: (job) => REFERRAL_GROUPS[2 - (backing.get(job.id) ?? 0)]!,
        order: REFERRAL_GROUPS.map((g) => g.key),
      };
    }
    case 'resume': {
      const names = new Map(context.resumes.map((r) => [r.id, r.name]));
      return {
        of: (job) => {
          const ref = job.resumeRef;
          if (!ref) return { key: 'none', label: 'No resume noted' };
          if (ref.kind === 'tailored') return { key: 'tailored', label: 'Tailored for the job' };
          return { key: `resume:${ref.id}`, label: names.get(ref.id) ?? 'A deleted resume' };
        },
        order: null,
        last: 'none',
      };
    }
    case 'site':
      return {
        of: (job) => {
          const name = job.site !== 'generic' ? SITE_NAMES[job.site as SiteId] : undefined;
          return name ? { key: job.site, label: name } : { key: 'other', label: 'Other sites' };
        },
        order: null,
        last: 'other',
      };
    case 'match':
      return {
        of: (job) => {
          const score = job.score;
          return MATCH_GROUPS[score === null ? 3 : score >= 70 ? 0 : score >= 45 ? 1 : 2]!;
        },
        order: MATCH_GROUPS.map((g) => g.key),
      };
  }
}

/** The applications sent, in groups by what they have in common, each with how far its applications got. */
export function compare(jobs: Job[], by: Comparison, context: CompareContext): Group[] {
  const { of, order, last } = grouping(by, context);
  const groups = new Map<string, Group>();
  for (const job of jobs) {
    const path = journey(job);
    if (!path) continue;
    const { key, label } = of(job);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, label, total: 0, oa: 0, interview: 0, offer: 0, ids: [] }));
    group.total++;
    group.ids.push(job.id);
    if (path.steps.includes('oa')) group.oa++;
    if (path.steps.some((step) => (ROUNDS as string[]).includes(step))) group.interview++;
    if (path.steps.includes('offer')) group.offer++;
  }
  const list = [...groups.values()];
  if (order) return list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return list.sort((a, b) => Number(a.key === last) - Number(b.key === last) || b.total - a.total || a.label.localeCompare(b.label));
}

export const comparisonName = (by: Comparison) => COMPARISONS.find((c) => c.value === by)?.label ?? by;

/** A group of applications picked to list: which comparison, and which group in it. */
export interface GroupPick {
  by: Comparison;
  group: string;
}

/** The applications in a picked group, and what to call them; null once there's no such group. */
export function groupJobs(jobs: Job[], pick: GroupPick, context: CompareContext): { label: string; ids: string[] } | null {
  const group = compare(jobs, pick.by, context).find((g) => g.key === pick.group);
  return group ? { label: `${comparisonName(pick.by)}: ${group.label}`, ids: group.ids } : null;
}

const rate = (n: number, of: number) => (of ? n / of : 0);

/** Which group did best and worst at getting interviews, of those big enough to say. Null with fewer than two. */
export function headline(groups: Group[], by: Comparison): string | null {
  // "No resume noted" and "Not scored" say nothing about what works; no referral does.
  const sizable = groups.filter((g) => g.total >= FEW && (g.key !== 'none' || by === 'referral'));
  if (sizable.length < 2) return null;
  const sorted = [...sizable].sort((a, b) => rate(b.interview, b.total) - rate(a.interview, a.total));
  const best = sorted[0]!;
  const worst = sorted.at(-1)!;
  if (rate(best.interview, best.total) === rate(worst.interview, worst.total)) return `The same share got an interview in each group: ${percent(best.interview, best.total)}.`;
  return `Best interview rate: ${best.label}, ${percent(best.interview, best.total)}. Lowest: ${worst.label}, ${percent(worst.interview, worst.total)}.`;
}

// ───────────────────────────── Timing ─────────────────────────────

const DAY = 86_400_000;

/** How long something took, over the applications it can be told for. */
export interface Span {
  /** The middle value, in days; null with nothing to go by. */
  median: number | null;
  shortest: number;
  longest: number;
  /** Applications it was told from. */
  count: number;
}

export interface Timing {
  /** From applying to the first reply: a step or a rejection. */
  firstReply: Span;
  /** From the 1st interview to an offer. */
  interviewToOffer: Span;
  /** From applying to an offer. */
  applyToOffer: Span;
}

function span(days: number[]): Span {
  if (days.length === 0) return { median: null, shortest: 0, longest: 0, count: 0 };
  const sorted = [...days].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
  return { median, shortest: sorted[0]!, longest: sorted.at(-1)!, count: sorted.length };
}

/** Whole days from one time to another, or null unless both are known and in order (and not ahead). */
function daysBetween(from: number | null | undefined, to: number | null | undefined, now: number): number | null {
  if (!from || !to || to > now || to < from) return null;
  return Math.round((to - from) / DAY);
}

/** How long the steps took, from the days noted for them. Days not known, or still ahead, are left out. */
export function timing(jobs: Job[], now = Date.now()): Timing {
  const reply: number[] = [];
  const toOffer: number[] = [];
  const applyOffer: number[] = [];
  for (const job of jobs) {
    if (!journey(job)) continue;
    const reached = job.reached ?? {};
    const dates = Object.values(reached).filter((at): at is number => typeof at === 'number' && at > 0 && at <= now);
    // A rejection is a reply too; a status marked "no answer" or withdrawn isn't.
    if (job.status === 'rejected' && job.endedAt) dates.push(job.endedAt);
    const first = dates.length ? Math.min(...dates) : null;
    const replied = daysBetween(job.appliedAt, first, now);
    if (replied !== null) reply.push(replied);
    const offered = daysBetween(reached.interviewing, reached.offer, now);
    if (offered !== null) toOffer.push(offered);
    const whole = daysBetween(job.appliedAt, reached.offer, now);
    if (whole !== null) applyOffer.push(whole);
  }
  return { firstReply: span(reply), interviewToOffer: span(toOffer), applyToOffer: span(applyOffer) };
}

/** "1 day", "12 days". */
export const dayCount = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
