/**
 * Where an application stands, and the steps it went through: applied, an
 * online assessment and a recruiter screen, up to four interviews, an offer,
 * and how it ended.
 */
import type { Job, JobStage, JobStatus } from '../types';

export interface StatusInfo {
  value: JobStatus;
  label: string;
}

/** Every status, in the order the steps happen. */
export const JOB_STATUSES: StatusInfo[] = [
  { value: 'saved', label: 'Saved' },
  { value: 'started', label: 'Started' },
  { value: 'applied', label: 'Applied' },
  { value: 'oa', label: 'OA' },
  { value: 'screen', label: 'Recruiter screen' },
  { value: 'interviewing', label: '1st interview' },
  { value: 'interview2', label: '2nd interview' },
  { value: 'interview3', label: '3rd interview' },
  { value: 'interview4', label: '4th interview' },
  { value: 'offer', label: 'Offer received' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'ghosted', label: 'No answer' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

const LABELS = Object.fromEntries(JOB_STATUSES.map((s) => [s.value, s.label])) as Record<JobStatus, string>;

/** The status's name, or the value itself for one from a newer version. */
export function statusLabel(status: JobStatus): string {
  return LABELS[status] ?? String(status);
}

/** The steps after applying, in order. */
export const STAGES: JobStage[] = ['oa', 'screen', 'interviewing', 'interview2', 'interview3', 'interview4', 'offer'];

/** The interviews, first to fourth. */
export const ROUNDS: JobStage[] = ['interviewing', 'interview2', 'interview3', 'interview4'];

/** How an application ended. Accepted and declined follow an offer. */
export type Outcome = 'accepted' | 'declined' | 'rejected' | 'ghosted' | 'withdrawn';

const CLOSED: ReadonlySet<JobStatus> = new Set<JobStatus>(['accepted', 'declined', 'rejected', 'ghosted', 'withdrawn']);

/**
 * How far along an application is. Every way of ending it ranks last. An OA
 * and a recruiter screen rank the same: either can come first, and going from
 * one to the other keeps both.
 */
export const RANK: Record<JobStatus, number> = {
  saved: 0,
  started: 1,
  applied: 2,
  oa: 3,
  screen: 3,
  interviewing: 4,
  interview2: 5,
  interview3: 6,
  interview4: 7,
  offer: 8,
  accepted: 9,
  declined: 9,
  rejected: 9,
  ghosted: 9,
  withdrawn: 9,
};

/** Rank of a status, with one from a newer version taken as an ending. */
export const rankOf = (status: JobStatus): number => RANK[status] ?? RANK.withdrawn;

export const isStage = (status: JobStatus): status is JobStage => (STAGES as string[]).includes(status);

/** Applied and waiting, or at one of the steps after. */
export const isStep = (status: JobStatus): boolean => status === 'applied' || isStage(status);

export const isClosed = (status: JobStatus): status is Outcome => CLOSED.has(status);

/** Sent: anything from applied on, however it ended. */
export const isApplied = (status: JobStatus): boolean => rankOf(status) >= RANK.applied;

/** The statuses by where they leave an application, for a picker. */
export const STATUS_GROUPS: { label: string; statuses: StatusInfo[] }[] = [
  { label: 'Not applied yet', statuses: JOB_STATUSES.filter((s) => s.value === 'saved' || s.value === 'started') },
  { label: 'In progress', statuses: JOB_STATUSES.filter((s) => isStep(s.value)) },
  { label: 'Closed', statuses: JOB_STATUSES.filter((s) => isClosed(s.value)) },
];

/**
 * The steps a job reached after applying, and when. Jobs tracked before the
 * steps were kept have only their status to go by, with no date (0).
 */
export function reachedOf(job: Pick<Job, 'status' | 'reached'>): Partial<Record<JobStage, number>> {
  if (job.reached) return { ...job.reached };
  if (isStage(job.status)) return { [job.status]: 0 };
  if (job.status === 'accepted' || job.status === 'declined') return { offer: 0 };
  return {};
}

/**
 * The job with a new status, and the steps it reached kept up to date. Going
 * back to an earlier step is taken as a correction: the later ones are
 * dropped. An ending keeps the steps that led to it, and notes when it ended.
 */
export function withStatus(job: Job, status: JobStatus, now = Date.now()): Job {
  let reached = reachedOf(job);
  if (rankOf(status) <= RANK.applied) reached = {};
  else if (isStage(status)) {
    reached = Object.fromEntries(Object.entries(reached).filter(([stage]) => rankOf(stage as JobStage) <= rankOf(status)));
    reached[status] ??= now;
  } else if (status === 'accepted' || status === 'declined') reached.offer ??= now;
  const { endedAt: _ended, ...open } = job;
  return isClosed(status) ? { ...open, status, reached, endedAt: now } : { ...open, status, reached };
}

/**
 * The steps after applying that a job reached, in order, and when (0 where
 * that isn't known). Its current step counts even if it wasn't noted, and an
 * accepted or declined offer means there was an offer. Steps past the current
 * one don't: they were undone by a version that didn't keep track of them.
 */
export function stepsReached(job: Pick<Job, 'status' | 'reached'>): { stage: JobStage; at: number }[] {
  if (!isApplied(job.status)) return [];
  const reached = reachedOf(job);
  if (isStage(job.status)) reached[job.status] ??= 0;
  if (job.status === 'accepted' || job.status === 'declined') reached.offer ??= 0;
  const ceiling = isStep(job.status) ? rankOf(job.status) : Infinity;
  return STAGES.filter((stage) => typeof reached[stage] === 'number' && rankOf(stage) <= ceiling).map((stage) => ({ stage, at: reached[stage]! }));
}

export interface Journey {
  /** From "applied" through each step reached, in order. */
  steps: ('applied' | JobStage)[];
  /** How it ended, or null while it's still open. */
  outcome: Outcome | null;
}

/**
 * The path an application took, for the flow chart. A later interview means
 * the earlier ones happened, whether or not they were marked. Null for a job
 * not applied to.
 */
export function journey(job: Pick<Job, 'status' | 'reached'>): Journey | null {
  if (!isApplied(job.status)) return null;
  const reached = new Set(stepsReached(job).map((s) => s.stage));
  const steps: Journey['steps'] = ['applied'];
  if (reached.has('oa')) steps.push('oa');
  if (reached.has('screen')) steps.push('screen');
  const rounds = ROUNDS.reduce((n, round, i) => (reached.has(round) ? i + 1 : n), 0);
  steps.push(...ROUNDS.slice(0, rounds));
  if (reached.has('offer')) steps.push('offer');
  return { steps, outcome: isClosed(job.status) ? job.status : null };
}
