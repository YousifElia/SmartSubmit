import type { Page } from '@playwright/test';
import type { Job, Settings } from '../../src/core/types';
import { expect, test, type App } from './harness';

// Callbacks passed to `evaluate` run inside the extension, where `chrome` exists.
declare const chrome: {
  storage: { local: { get(key: string | null): Promise<Record<string, unknown>> } };
  notifications: { getAll(): Promise<Record<string, boolean>> };
  alarms: { get(name: string): Promise<{ periodInMinutes?: number } | undefined> };
};

const DAY = 86_400_000;

const trackedJob = (id: string, status: Job['status'], extra: Partial<Job> = {}): Job => ({
  id,
  key: `greenhouse:${id}`,
  site: 'greenhouse',
  url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  title: `Job ${id}`,
  company: 'Acme Robotics',
  location: 'Windsor, ON',
  description: '',
  blocks: [],
  capturedAt: Date.now() - 2 * DAY,
  status,
  appliedAt: status === 'saved' ? null : Date.now() - 2 * DAY,
  resumeRef: null,
  notes: '',
  score: null,
  ...extra,
});

const put = (app: App, jobs: Job[]) => app.request('db.mutate', { mutations: jobs.map((j) => ({ op: 'put', collection: 'jobs', id: j.id, data: j })) });

const stored = (page: Page) =>
  page.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all)
      .filter(([key, value]) => key.startsWith('r/jobs/') && !(value as { deleted?: boolean }).deleted)
      .map(([, value]) => (value as { data: Job }).data);
  });

const notifications = (page: Page) => page.evaluate(async () => Object.keys(await chrome.notifications.getAll()));

test.describe('Recruiter screens and reminders', () => {
  test('a recruiter screen is a step of its own, kept alongside an OA', async ({ app }) => {
    await app.seed();
    await put(app, [trackedJob('a1', 'applied'), trackedJob('a2', 'oa', { reached: { oa: Date.now() - DAY } }), trackedJob('a3', 'rejected')]);
    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const chart = page.getByTestId('application-flow');
    await expect(chart.locator('[data-node="oa"]')).toBeVisible();

    await page.getByLabel('Status of Job a1').selectOption('screen');
    await expect(chart.locator('[data-node="screen"]')).toHaveAttribute('aria-label', /^Recruiter screen: 1 application/);
    // After an OA: both are kept, whichever came first.
    await page.getByLabel('Status of Job a2').selectOption('screen');
    await expect.poll(async () => Object.keys((await stored(page)).find((j) => j.id === 'a2')?.reached ?? {}).sort()).toEqual(['oa', 'screen']);
    await expect(chart.locator('[data-node="screen"]')).toHaveAttribute('aria-label', /^Recruiter screen: 2 applications/);
    await expect(page.getByText('3 applications so far: 1 got an OA and 2 a recruiter screen.')).toBeVisible();
    await chart.locator('[data-node="screen"]').hover();
    await expect(page.getByRole('tooltip')).toContainText('Recruiter screen');
    await expect(page.getByRole('tooltip')).toContainText('2 applications');
    await page.mouse.move(5, 5);

    await page.getByRole('button', { name: 'Table' }).click();
    const table = page.getByTestId('application-flow-table');
    await expect(table.getByRole('row', { name: /^OA Recruiter screen 1 / })).toBeVisible();
    await expect(table.getByRole('row', { name: /^Applications Recruiter screen 1 / })).toBeVisible();
    await page.getByRole('button', { name: 'Chart' }).click();

    // Listed with the interviews.
    await page.getByRole('tab', { name: 'Interviews' }).click();
    await expect(page.getByTestId('job-row')).toHaveCount(2);

    // And in the details, with its day.
    await page.getByTestId('job-row').filter({ hasText: 'Job a2' }).getByRole('button').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Recruiter screen', { exact: true })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await expect(dialog.getByLabel('OA', { exact: true })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('reminders are turned on in Settings, shown once each, and open the application', async ({ app }) => {
    await app.seed();
    const page = app.dashboard;
    await page.bringToFront();
    // Checked as of 10 this morning, here, so the test doesn't depend on the hour it runs.
    const { ten, followDay, tomorrow } = await page.evaluate(() => {
      const at = (days: number, hour: number) => {
        const d = new Date();
        d.setDate(d.getDate() + days);
        d.setHours(hour, 0, 0, 0);
        return d.getTime();
      };
      return { ten: at(0, 10), followDay: at(-7, 9), tomorrow: at(1, 12) };
    });
    await put(app, [
      trackedJob('f1', 'applied', { appliedAt: followDay, capturedAt: followDay, company: 'Northwind' }),
      trackedJob('f2', 'applied'),
      trackedJob('u1', 'interviewing', { reached: { interviewing: tomorrow } }),
    ]);

    await page.evaluate(() => (window.location.hash = '#/settings'));
    const followUp = page.getByRole('switch', { name: 'Remind me to follow up' });
    const upcoming = page.getByRole('switch', { name: 'Remind me the day before a step' });
    await expect(followUp).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByLabel('With no reply for')).toHaveCount(0);
    // Nothing is checked until a reminder is turned on.
    expect(await app.request('reminders.check', { now: ten })).toBe(0);
    expect(await page.evaluate(() => chrome.alarms.get('reminders'))).toBeUndefined();

    await followUp.click();
    await expect(followUp).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('With no reply for')).toHaveValue('7');
    await upcoming.click();
    await expect(upcoming).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(async () => ((await page.evaluate(() => chrome.storage.local.get('s/settings')))['s/settings'] as Settings).reminders)
      .toEqual({ followUp: true, followUpDays: 7, upcoming: true });
    await expect.poll(async () => (await page.evaluate(() => chrome.alarms.get('reminders')))?.periodInMinutes).toBe(30);
    // Turning them on says so, once.
    await expect.poll(async () => (await notifications(page)).filter((id) => id.startsWith('smartsubmit-reminder::on:'))).toHaveLength(1);

    // One to follow up on, and one interview tomorrow; the one sent two days ago can wait.
    expect(await app.request('reminders.check', { now: ten })).toBe(2);
    const shown = await notifications(page);
    expect(shown.filter((id) => id.startsWith('smartsubmit-reminder:f1:'))).toHaveLength(1);
    expect(shown.filter((id) => id.startsWith('smartsubmit-reminder:u1:'))).toHaveLength(1);
    expect(shown.some((id) => id.startsWith('smartsubmit-reminder:f2:'))).toBe(false);
    // Each only once.
    expect(await app.request('reminders.check', { now: ten })).toBe(0);
    expect(await app.request('reminders.check', { now: ten + 3_600_000 })).toBe(0);
    const sent = (await page.evaluate(() => chrome.storage.local.get('m/reminders')))['m/reminders'] as Record<string, number>;
    expect(Object.keys(sent)).toEqual(expect.arrayContaining(['follow:f1', expect.stringMatching(/^step:u1:interviewing:/)]));

    // A reminder opens its application, and closing it goes back to the list.
    await page.evaluate(() => (window.location.hash = '#/jobs/u1'));
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('1st interview', { exact: true })).toBeVisible();
    await expect(dialog).toContainText('you’ll be reminded the day before');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/jobs');

    // Off again: nothing more is checked.
    await page.evaluate(() => (window.location.hash = '#/settings'));
    await followUp.click();
    await upcoming.click();
    await expect.poll(async () => await page.evaluate(() => chrome.alarms.get('reminders'))).toBeUndefined();
  });
});
