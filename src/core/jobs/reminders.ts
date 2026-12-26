/**
 * Which reminders are due: a nudge to follow up on an application that has
 * had no reply for a while, and a heads-up the day before a step dated
 * ahead, such as an interview. Worked out here; the background shows them.
 */
import type { Job, JobStage, RemindersSent, Settings } from '../types';
import { waitLength } from './flow';
import { isClosed, statusLabel } from './status';

const DAY = 86_400_000;

/** Reminders wait for the day: none from 9 at night until 8 in the morning. */
export const QUIET_FROM = 21;
export const QUIET_UNTIL = 8;

/**
 * Days after its follow-up day that an application can still be brought
 * up. Ones that passed it long ago aren't, so turning reminders on doesn't
 * bring up every old application at once.
 */
export const FOLLOW_UP_WINDOW = 3;

/** How long a reminder shown is remembered: long after it could come up again. */
export const REMEMBER_DAYS = 60;

/** The steps that can be dated ahead to be reminded of. An offer isn't arranged ahead. */
const UPCOMING: JobStage[] = ['oa', 'screen', 'interviewing', 'interview2', 'interview3', 'interview4'];

export type Reminder =
  /** Applications that have had no reply for the days set, together. */
  | { kind: 'followUp'; jobs: Job[]; days: number }
  /** A step dated today or tomorrow. */
  | { kind: 'upcoming'; job: Job; stage: JobStage; at: number; today: boolean };

export interface Due {
  reminders: Reminder[];
  /** What to note as shown, in `RemindersSent`. */
  keys: string[];
}

function startOfDay(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Days from one day to another, here: midnight to midnight, whatever the time. */
const daysFrom = (from: number, to: number) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);

const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Too late at night, or too early in the morning, for a reminder. */
export function isQuiet(now: number): boolean {
  const hour = new Date(now).getHours();
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

/** The reminders due now that haven't been shown: none at night. */
export function dueReminders(jobs: Job[], settings: Settings['reminders'], sent: RemindersSent, now = Date.now()): Due {
  const due: Due = { reminders: [], keys: [] };
  if (isQuiet(now)) return due;

  if (settings.followUp && settings.followUpDays > 0) {
    const waiting = jobs.filter((job) => {
      if (job.status !== 'applied' || !job.appliedAt) return false;
      const days = daysFrom(job.appliedAt, now);
      return days >= settings.followUpDays && days < settings.followUpDays + FOLLOW_UP_WINDOW && !sent[`follow:${job.id}`];
    });
    if (waiting.length > 0) {
      due.reminders.push({ kind: 'followUp', jobs: waiting, days: settings.followUpDays });
      due.keys.push(...waiting.map((job) => `follow:${job.id}`));
    }
  }

  if (settings.upcoming) {
    for (const job of jobs) {
      if (isClosed(job.status)) continue;
      for (const stage of UPCOMING) {
        // Only a day still ahead: one noted when the status changed is already past.
        const at = job.reached?.[stage];
        if (typeof at !== 'number' || at <= now || daysFrom(now, at) > 1) continue;
        const key = `step:${job.id}:${stage}:${dayKey(at)}`;
        if (sent[key]) continue;
        due.reminders.push({ kind: 'upcoming', job, stage, at, today: daysFrom(now, at) === 0 });
        due.keys.push(key);
      }
    }
  }
  return due;
}

/** The reminders shown, with the new ones added and any long past forgotten. */
export function remember(sent: RemindersSent, keys: string[], now = Date.now()): RemindersSent {
  const kept = Object.fromEntries(Object.entries(sent).filter(([, at]) => typeof at === 'number' && now - at < REMEMBER_DAYS * DAY));
  for (const key of keys) kept[key] = now;
  return kept;
}

const where = (job: Job) => job.company.trim() || job.title.trim();

/** "Acme", "Acme and Globex", "Acme, Globex, Initech and 2 more". */
function names(jobs: Job[]): string {
  const all = jobs.map((job) => where(job) || 'a job');
  if (all.length <= 3) return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
  return `${all.slice(0, 3).join(', ')} and ${all.length - 3} more`;
}

/** What a reminder says, and the job it opens (none for several). */
export function reminderText(reminder: Reminder): { title: string; message: string; jobId: string | null } {
  if (reminder.kind === 'followUp') {
    const wait = waitLength(reminder.days);
    const [first] = reminder.jobs;
    if (reminder.jobs.length === 1 && first) {
      return {
        title: where(first) ? `No reply from ${where(first)} yet` : 'No reply yet',
        message: `It’s been ${wait} since you applied${first.title.trim() ? ` for ${first.title.trim()}` : ''}. A short note to the recruiter can help.`,
        jobId: first.id,
      };
    }
    return {
      title: `${reminder.jobs.length} applications with no reply for ${wait}`,
      message: `${names(reminder.jobs)}. A short note to each recruiter can help.`,
      jobId: null,
    };
  }
  const { job, stage, today } = reminder;
  const step = statusLabel(stage);
  return {
    title: `${today ? 'Today' : 'Tomorrow'}: ${where(job) ? `${step} at ${where(job)}` : step}`,
    message: job.title.trim() || 'Open SmartSubmit for the posting and your notes.',
    jobId: job.id,
  };
}
