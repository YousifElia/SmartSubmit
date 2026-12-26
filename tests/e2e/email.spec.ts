import type { Page } from '@playwright/test';
import type { EmailFound } from '../../src/core/messages';
import type { Job } from '../../src/core/types';
import { expect, PAGES, test, type App } from './harness';

// Callbacks passed to `evaluate` run inside the extension, where `chrome` exists.
declare const chrome: {
  storage: {
    local: { get(key: string | null): Promise<Record<string, unknown>> };
  };
  tabs: { query(q: object): Promise<{ id: number; url?: string }[]> };
};

const DAY = 86_400_000;

const tracked = (id: string, company: string, title: string, status: Job['status'], extra: Partial<Job> = {}): Job => ({
  id,
  key: `greenhouse:${id}`,
  site: 'greenhouse',
  url: `https://job-boards.greenhouse.io/example/jobs/${id}`,
  title,
  company,
  location: 'Windsor, ON',
  description: '',
  blocks: [],
  capturedAt: Date.now() - 30 * DAY,
  status,
  appliedAt: status === 'saved' ? null : Date.now() - 20 * DAY,
  resumeRef: null,
  notes: '',
  score: null,
  ...extra,
});

const JOBS = [
  tracked('acme', 'Acme Robotics', 'Software Developer', 'screen', {
    reached: { screen: Date.now() - 10 * DAY },
  }),
  tracked('acme-hw', 'Acme Robotics', 'Hardware Engineer', 'applied'),
  tracked('northwind', 'Northwind Freight', 'Data Analyst Co-op', 'applied'),
  tracked('lakeshore', 'Lakeshore Data', 'Backend Engineer Intern', 'oa', {
    reached: { oa: Date.now() - 5 * DAY },
  }),
];

const put = (app: App, jobs: Job[]) =>
  app.request('db.mutate', {
    mutations: jobs.map((j) => ({
      op: 'put',
      collection: 'jobs',
      id: j.id,
      data: j,
    })),
  });

const stored = (page: Page, id: string) =>
  page.evaluate(async (id) => ((await chrome.storage.local.get(`r/jobs/${id}`))[`r/jobs/${id}`] as { data: Job } | undefined)?.data ?? null, id);

const tabOf = (app: App, url: string) => app.dashboard.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id, url);

test.describe('Updates from email', () => {
  test('reads the open message in a webmail tab, without its hidden or quoted text', async ({ app }) => {
    await app.seed();
    await app.open(PAGES.gmail);
    const found = await app.request<EmailFound | null>('email.read', {
      tabId: await tabOf(app, PAGES.gmail),
    });
    expect(found?.source).toBe('mail');
    expect(found?.message).toMatchObject({
      subject: 'Next steps: Software Developer at Acme Robotics',
      fromName: 'Jordan Lee',
      fromAddress: 'jordan.lee@acmerobotics.example',
      sentAt: new Date(2026, 11, 22, 15, 14).getTime(),
    });
    const body = found!.message.body;
    expect(body).toContain('The team would like to invite you to a technical interview');
    expect(body).toContain('Your interview is confirmed for Tuesday, January 5, 2027 at 2:00 PM ET');
    // Not the hidden preview, the quoted earlier email, or the folded earlier message.
    expect(body).not.toContain('hidden preview');
    expect(body).not.toContain('decided not to move forward');
    expect(body).not.toContain('received your application');
  });

  test('reads a message on another mail site, by its labelled parts', async ({ app }) => {
    await app.seed();
    await app.open(PAGES.webmail);
    const found = await app.request<EmailFound | null>('email.read', {
      tabId: await tabOf(app, PAGES.webmail),
    });
    expect(found?.message).toMatchObject({
      subject: 'Update on your application',
      fromName: 'Northwind Freight Talent',
      fromAddress: 'talent@northwindfreight.example',
      sentAt: Date.parse('2026-12-23T10:30:00-05:00'),
    });
    expect(found!.message.body).toContain('we have decided to move forward with other candidates');
  });

  test('says when no message is open', async ({ app }) => {
    await app.seed();
    const page = await app.open(PAGES.gmail);
    // The conversation closed: back to the list.
    await page.evaluate(() => document.querySelector('main')!.replaceChildren());
    expect(await app.request('email.read', { tabId: await tabOf(app, PAGES.gmail) })).toBeNull();
  });

  test('the toolbar popup suggests the update, and makes it once confirmed', async ({ app }) => {
    await app.seed();
    await put(app, JOBS);
    await app.open(PAGES.gmail);
    // The popup, for the mail tab, as the toolbar button opens it there.
    const popup = await app.context.newPage();
    await popup.goto(`chrome-extension://${app.extensionId}/popup.html?tab=${await tabOf(app, PAGES.gmail)}`);
    // A mail site: no form to fill.
    await expect(popup.getByRole('button', { name: 'Autofill this page' })).toHaveCount(0);

    await popup.getByRole('button', { name: 'Update from this email' }).click();
    const update = popup.getByTestId('email-update');
    await expect(update).toContainText('Next steps: Software Developer at Acme Robotics');
    await expect(update).toContainText('This email says: An interview');
    // The application it's about: the company in the subject, and its title.
    await expect(popup.getByLabel('Application')).toHaveValue('acme');
    await expect(popup.getByLabel('Status')).toHaveValue('interviewing');
    await expect(popup.getByTestId('email-update-change')).toContainText('Moves it to “1st interview”');
    await popup.getByRole('button', { name: 'Update application' }).click();
    await expect(popup.getByTestId('email-update-done')).toContainText('It’s now “1st interview”');

    const job = await stored(app.dashboard, 'acme');
    expect(job?.status).toBe('interviewing');
    // Booked for the day and time the email names, which reminders go by.
    expect(job?.reached?.interviewing).toBe(Date.UTC(2027, 0, 5, 19, 0));
    expect(job?.reached?.screen).toBe(JOBS[0]!.reached!.screen);
  });

  test('a pasted email updates the application it is about', async ({ app }) => {
    await app.seed();
    await put(app, JOBS);
    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    await page.getByRole('button', { name: 'Update from an email' }).click();
    const dialog = page.getByRole('dialog', { name: 'Update from an email' });
    await dialog
      .getByLabel('The email')
      .fill(
        [
          'From: Lakeshore Data Recruiting <no-reply@us.greenhouse-mail.io>',
          'Date: Wed, Dec 23, 2026 at 4:02 PM',
          'Subject: Your application to Lakeshore Data',
          'To: avery.testerson@example.com',
          '',
          'Hi Avery,',
          '',
          'Thank you for completing the online assessment for the Backend Engineer Intern role. Unfortunately, we have decided not to move',
          'forward with your application at this time.',
          '',
          'On Mon, Dec 14, 2026 at 9:00 AM Lakeshore Data <no-reply@us.greenhouse-mail.io> wrote:',
          '> We would like to invite you to a technical interview.',
        ].join('\n'),
      );
    await dialog.getByRole('button', { name: 'Read email' }).click();
    await expect(dialog.getByTestId('email-update')).toContainText('This email says: A rejection');
    await expect(dialog.getByTestId('email-update')).toContainText(
      'Unfortunately, we have decided not to move forward with your application at this time.',
    );
    await expect(dialog.getByLabel('Application')).toHaveValue('lakeshore');
    await expect(dialog.getByLabel('Status')).toHaveValue('rejected');

    // Picking another application starts over from what suggests itself for it.
    await dialog.getByLabel('Application').selectOption('northwind');
    await expect(dialog.getByLabel('Status')).toHaveValue('rejected');
    await dialog.getByLabel('Application').selectOption('lakeshore');

    await dialog.getByRole('button', { name: 'Update application' }).click();
    await expect(dialog.getByTestId('email-update-done')).toContainText('It’s now “Rejected”');
    const job = await stored(page, 'lakeshore');
    expect(job).toMatchObject({
      status: 'rejected',
      endedAt: new Date(2026, 11, 23, 16, 2).getTime(),
    });
    // The steps it reached are kept.
    expect(job?.reached?.oa).toBe(JOBS[3]!.reached!.oa);

    // And straight to it.
    await dialog.getByRole('button', { name: 'Open this application' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/jobs\/lakeshore$/);
  });

  test('an email it can’t place leaves the choice to the person', async ({ app }) => {
    await app.seed();
    await put(app, JOBS);
    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    await page.getByRole('button', { name: 'Update from an email' }).click();
    const dialog = page.getByRole('dialog', { name: 'Update from an email' });
    await dialog.getByLabel('The email').fill('Hello! Just checking in to see how your week is going. Talk soon.');
    await dialog.getByRole('button', { name: 'Read email' }).click();
    await expect(dialog.getByTestId('email-update')).toContainText('Not sure what this says');
    await expect(dialog.getByText('No tracked application matches this email.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Update application' })).toBeDisabled();
    // Choosing one and a status makes it possible.
    await dialog.getByLabel('Application').selectOption('northwind');
    await dialog.getByLabel('Status').selectOption('oa');
    await expect(dialog.getByTestId('email-update-change')).toContainText('Moves it to “OA”');
    await expect(dialog.getByRole('button', { name: 'Update application' })).toBeEnabled();
  });
});
