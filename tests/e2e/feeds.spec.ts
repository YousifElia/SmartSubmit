import type { Job } from '../../src/core/types';
import { expect, test, type App } from './harness';

// A job list in the Markdown layout GitHub lists use. Invented companies.
const row = (company: string, role: string, location: string, url: string, age: string) =>
  `| **${company}** | ${role} | ${location} | <a href="${url}?utm_source=Simplify&ref=Simplify"><img src="https://i.imgur.com/apply.png" alt="Apply"></a> | ${age} |`;
const list = (rows: string[]) =>
  ['# Internships', '', '## 💻 Software Engineering Internship Roles', '', '| Company | Role | Location | Application | Age |', '| --- | --- | --- | --- | --- |', ...rows].join('\n');

const NORTHWIND = row('Northwind Robotics', 'Software Engineer Intern', 'Toronto, ON', 'https://job-boards.greenhouse.io/northwind/jobs/4001', '2d');
const INITECH = row('Initech', 'Data Engineering Intern 🇺🇸', 'Austin, TX', 'https://jobs.lever.co/initech/9a8b7c6d-1111-2222-3333-444455556666', '5d');
const GLOBEX = row('Globex', 'Platform Intern', 'Remote in Canada', 'https://jobs.ashbyhq.com/globex/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f/application', '0d');

type Chrome = {
  action: { getBadgeText(details: object): Promise<string> };
  alarms: { get(name: string): Promise<{ periodInMinutes?: number } | undefined> };
  storage: { local: { get(key: null): Promise<Record<string, { data: unknown; deleted?: boolean }>> } };
};
const chromeIn = (app: App) => <T>(fn: (chrome: Chrome) => Promise<T>) =>
  app.dashboard.evaluate(`(${fn.toString()})(chrome)`) as Promise<T>;

test('follows a GitHub job list, filters it, shows what is new and tracks a posting', async ({ app }) => {
  await app.seed();
  const inExtension = chromeIn(app);
  let file = list([NORTHWIND, INITECH]);
  const asked: string[] = [];
  // GitHub's raw-content host, which lets any site read a public file.
  await app.context.route('https://raw.githubusercontent.com/**', async (route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname);
    if (url.pathname !== '/acme/internships/HEAD/README.md') return route.fulfill({ status: 404, body: '404: Not Found' });
    await route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: file });
  });

  const page = app.dashboard;
  await page.goto(`chrome-extension://${app.extensionId}/dashboard.html#/feeds`);
  await expect(page.getByRole('heading', { name: 'Job lists' })).toBeVisible();
  await expect(page.getByText('No lists yet')).toBeVisible();

  // A repository that doesn't exist is turned away with the reason.
  const input = page.getByRole('textbox', { name: 'GitHub repository or link' });
  await input.fill('acme/nothing-here');
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(page.getByText(/no public repository acme\/nothing-here/)).toBeVisible();

  await input.fill('https://github.com/acme/internships');
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  const feed = page.getByTestId('feed');
  await expect(feed.getByTestId('feed-status')).toContainText('2 open postings');
  await expect(feed.getByRole('link', { name: 'acme/internships' })).toHaveAttribute('href', 'https://github.com/acme/internships');
  await expect(feed.getByTestId('posting')).toHaveCount(2);
  // The application's own address, without the list's tracking.
  await expect(feed.getByTestId('posting').first().getByRole('link', { name: 'Apply' })).toHaveAttribute('href', 'https://job-boards.greenhouse.io/northwind/jobs/4001');
  await expect(feed.getByText('U.S. citizenship required')).toBeVisible();
  // The first read is the baseline: nothing on it is new.
  await expect(feed.getByText('New', { exact: true })).toHaveCount(0);
  expect(await inExtension(async (c) => (await c.alarms.get('smartsubmit-feeds'))?.periodInMinutes)).toBe(60);

  // Only roles in Canada; a country finds its cities.
  await feed.locator('summary').click();
  await feed.getByRole('textbox', { name: 'In', exact: true }).fill('Canada');
  await expect(feed.getByTestId('feed-status')).toContainText('1 pass your filter');
  await expect(feed.getByTestId('posting')).toHaveCount(1);
  await expect(feed.getByTestId('posting')).toContainText('Northwind Robotics');

  // A posting is added to the list while the person is elsewhere.
  await page.goto(`chrome-extension://${app.extensionId}/dashboard.html#/jobs`);
  file = list([GLOBEX, NORTHWIND, INITECH]);
  await app.request('feeds.check', {});
  expect(await inExtension((c) => c.action.getBadgeText({}))).toBe('1');
  // The toolbar button's popup says what the count is.
  const popup = await app.context.newPage();
  await popup.goto(`chrome-extension://${app.extensionId}/popup.html`);
  await expect(popup.getByRole('button', { name: '1 new job on your lists' })).toBeVisible();
  await popup.close();

  // Coming back shows it as new, and clears the count on the toolbar button.
  await page.goto(`chrome-extension://${app.extensionId}/dashboard.html#/feeds`);
  const globex = feed.getByTestId('posting').filter({ hasText: 'Globex' });
  await expect(globex.getByText('New', { exact: true })).toBeVisible();
  await expect(feed.getByTestId('posting').first()).toContainText('Globex');
  await expect.poll(() => inExtension((c) => c.action.getBadgeText({}))).toBe('');

  // Track it: it lands in Applications under the key its own page gives.
  await globex.getByRole('button', { name: 'Track' }).click();
  await expect(globex.getByRole('button', { name: 'Tracked' })).toBeVisible();
  const jobs = (await inExtension(async (c) =>
    Object.entries(await c.storage.local.get(null))
      .filter(([key, rec]) => key.startsWith('r/jobs/') && !rec.deleted)
      .map(([, rec]) => rec.data),
  )) as Job[];
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({ key: 'ashby:globex/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f', company: 'Globex', title: 'Platform Intern', status: 'saved' });

  // How often it checks, and pausing.
  await page.getByRole('combobox', { name: 'How often' }).selectOption('180');
  await expect.poll(() => inExtension(async (c) => (await c.alarms.get('smartsubmit-feeds'))?.periodInMinutes)).toBe(180);
  await feed.getByRole('button', { name: 'Pause' }).click();
  await expect(feed.getByText('Paused', { exact: true })).toBeVisible();
  await expect.poll(() => inExtension(async (c) => (await c.alarms.get('smartsubmit-feeds')) ?? null)).toBeNull();

  // Stop following it.
  await feed.getByRole('button', { name: 'Stop following acme/internships' }).click();
  await page.getByRole('button', { name: 'Stop following', exact: true }).click();
  await expect(page.getByText('No lists yet')).toBeVisible();
  expect(asked).toContain('/acme/internships/HEAD/README.md');
});
