/**
 * Reminders about applications, shown as notifications from this browser
 * while it is open: following up on one with no reply, and a step dated
 * ahead, such as an interview, the day before. Off until turned on in
 * Settings; the notifications permission is asked for then.
 */
import { browser } from 'wxt/browser';
import { dueReminders, remember, reminderText } from '@/core/jobs/reminders';
import type { Handlers } from '@/core/messages';
import * as db from '@/core/storage/db';
import { openDashboard } from './tabs';

const ALARM = 'reminders';
const NOTIFICATION = 'smartsubmit-reminder';
/** Often enough that one waiting for the morning comes soon after. */
const PERIOD_MINUTES = 30;

let running: Promise<number> = Promise.resolve(0);

async function canNotify(): Promise<boolean> {
  try {
    return !!browser.notifications && (await browser.permissions.contains({ permissions: ['notifications'] }));
  } catch {
    return false;
  }
}

/** Show the reminders that are due, once each. Resolves to how many were shown. */
async function check(now = Date.now()): Promise<number> {
  const settings = (await db.getSettings()).reminders;
  if ((!settings.followUp && !settings.upcoming) || !(await canNotify())) return 0;
  const [records, sent] = await Promise.all([db.list('jobs'), db.getRemindersSent()]);
  const { reminders, keys } = dueReminders(
    records.map((r) => r.data),
    settings,
    sent,
    now,
  );
  if (reminders.length === 0) return 0;
  // Noted before they're shown: a reminder shown twice is worse than one missed.
  await db.saveRemindersSent(remember(sent, keys, now));
  for (const [i, reminder] of reminders.entries()) {
    const { title, message, jobId } = reminderText(reminder);
    await browser.notifications
      .create(`${NOTIFICATION}:${jobId ?? ''}:${now}:${i}`, { type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title, message })
      .catch(() => undefined);
  }
  return reminders.length;
}

/** One check at a time. */
function checkReminders(now?: number): Promise<number> {
  const at = typeof now === 'number' && Number.isFinite(now) ? now : undefined;
  running = running.catch(() => 0).then(() => check(at));
  return running;
}

/** Keep the alarm in step with the settings: on while any reminder is. */
async function schedule(): Promise<void> {
  const { followUp, upcoming } = (await db.getSettings()).reminders;
  const existing = await browser.alarms.get(ALARM);
  if (!followUp && !upcoming) {
    if (existing) await browser.alarms.clear(ALARM);
    return;
  }
  if (!existing) await browser.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: PERIOD_MINUTES });
}

function onNotificationClick(id: string): void {
  if (!id.startsWith(`${NOTIFICATION}:`)) return;
  const jobId = id.split(':')[1];
  void openDashboard(jobId ? `/jobs/${jobId}` : '/jobs');
  void browser.notifications?.clear(id);
}

function listenForClicks(): void {
  const notifications = browser.notifications;
  if (!notifications || notifications.onClicked.hasListener(onNotificationClick)) return;
  notifications.onClicked.addListener(onNotificationClick);
}

/** Register the schedule and listeners. Call once, synchronously, when the background starts. */
export function startReminders(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkReminders();
  });
  listenForClicks();
  // The notifications API appears once its permission is granted.
  browser.permissions?.onAdded?.addListener(() => listenForClicks());
  db.onStoreChange((changes) => {
    if (changes.some((c) => c.kind === 'settings')) void schedule().catch(() => undefined);
  });
  void schedule().catch(() => undefined);
}

export const reminderHandlers = {
  'reminders.check': (payload) => checkReminders(payload?.now),
} satisfies Partial<Handlers>;
