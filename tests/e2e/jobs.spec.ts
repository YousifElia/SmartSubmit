import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Job } from '../../src/core/types';
import { sampleResumeDoc } from '../fixtures/sampleResume';
import { pdfToText } from '../pdftotext';
import { expect, PAGES, test, type App } from './harness';

const jobs = (app: App) =>
  app.dashboard.evaluate(async () => {
    const chromeApi = (globalThis as unknown as { chrome: { storage: { local: { get(k: null): Promise<Record<string, unknown>> } } } }).chrome;
    const all = await chromeApi.storage.local.get(null);
    return Object.entries(all)
      .filter(([key, value]) => key.startsWith('r/jobs/') && !(value as { deleted?: boolean }).deleted)
      .map(([, value]) => (value as { data: Job }).data);
  }) as Promise<Job[]>;

const panel = (page: Page) => page.locator('smartsubmit-panel');

const DAY = 86_400_000;

/** A tracked job, applied to `appliedAt` (now unless given) when its status is past saved. */
const trackedJob = (id: string, status: Job['status'], reached?: Job['reached'], appliedAt = Date.now()): Job => ({
  id,
  key: `greenhouse:${id}`,
  site: 'greenhouse',
  url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  title: `Job ${id}`,
  company: 'Acme Robotics',
  location: 'Windsor, ON',
  description: '',
  blocks: [],
  capturedAt: appliedAt,
  status,
  appliedAt: status === 'saved' ? null : appliedAt,
  resumeRef: null,
  notes: '',
  score: null,
  ...(reached ? { reached } : {}),
});

test.describe('Jobs', () => {
  test('autofilling logs the job, and pressing Submit marks it applied', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    const page = await app.open(PAGES.greenhouse);

    // Opening the panel shows the job but does not track it.
    await panel(page).locator('.launcher').click();
    await expect(panel(page).locator('.job-title')).toHaveText('Software Developer Intern');
    await expect(panel(page).locator('.job-meta').first()).toHaveText('Acme Robotics · Windsor, Ontario');
    expect(await jobs(app)).toEqual([]);

    await panel(page).locator('.primary').click();
    await app.report(page);
    await expect.poll(async () => (await jobs(app)).length).toBe(1);
    const [started] = await jobs(app);
    expect(started).toMatchObject({
      key: 'greenhouse:acme/1001',
      url: 'https://job-boards.greenhouse.io/acme/jobs/1001',
      title: 'Software Developer Intern',
      company: 'Acme Robotics',
      location: 'Windsor, Ontario',
      status: 'started',
      appliedAt: null,
      resumeRef: { kind: 'resume', id: 'r1' },
    });
    expect(started!.description).toContain('Build internal tools in TypeScript and React');
    await expect(panel(page).getByText('In your tracker as “Started”.')).toBeVisible();

    // The keyword match for the attached resume.
    await expect(panel(page).locator('.score')).toHaveText(/^\d+%$/);
    await panel(page).locator('.match summary').click();
    await expect(panel(page).locator('.kw').first()).toBeVisible();

    // The user submits the application themselves.
    await page.getByRole('button', { name: 'Submit application' }).click();
    await expect.poll(async () => (await jobs(app))[0]?.status).toBe('applied');
    expect((await jobs(app))[0]!.appliedAt).toBeGreaterThan(0);
    await expect(panel(page).locator('.tracked')).toContainText('Applied');
  });

  test('saves the posting as a PDF from the panel', async ({ app }) => {
    await app.seed();
    const page = await app.open(PAGES.greenhouse);
    await panel(page).locator('.launcher').click();
    await expect(panel(page).locator('.job-title')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), panel(page).getByRole('button', { name: 'Save posting as PDF' }).click()]);
    expect(download.suggestedFilename()).toBe('Acme_Robotics_Software_Developer_Intern_Posting.pdf');
    const file = await download.path();
    expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdfToText(file);
    expect(text).toContain('Software Developer Intern');
    expect(text).toContain('Acme Robotics');
    expect(text).toContain('Build internal tools in TypeScript and React');
    expect(text).toContain('job-boards.greenhouse.io/acme/jobs/1001');
    // Saving the posting adds it to the tracker as "Saved".
    await expect.poll(async () => (await jobs(app))[0]?.status).toBe('saved');
  });

  test('reads a Lever posting from the page behind the form and uses its country', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    const page = await app.open(PAGES.lever);
    await app.autofill(page);
    await expect.poll(async () => (await jobs(app)).length).toBe(1);
    const [job] = await jobs(app);
    expect(job).toMatchObject({
      key: 'lever:acme/6ed76ce8-4156-4b60-b120-403538bd66cd',
      url: 'https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd',
      company: 'Acme Robotics',
      location: 'Windsor, ON',
    });
    expect(job!.description).toContain('Comfort with Docker, Kubernetes and Linux');
    // The resume has Python, Java, Docker, Linux and PostgreSQL but not Kubernetes or Go.
    await panel(page).locator('.match summary').click();
    await expect(panel(page).locator('.kw').first()).toContainText('Kubernetes');
    expect(job!.score ?? (await jobs(app))[0]!.score).not.toBeNull();
  });

  test('the tracker lists, updates and exports applications', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    const form = await app.open(PAGES.greenhouse);
    await app.autofill(form);
    const ashby = await app.open(PAGES.ashby);
    await app.autofill(ashby);
    await expect.poll(async () => (await jobs(app)).length).toBe(2);

    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const rows = page.getByTestId('job-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Acme Robotics · Toronto, ON, Canada' })).toBeVisible();

    // Move one along.
    await page.getByLabel('Status of Software Developer Intern').first().selectOption('interviewing');
    await expect.poll(async () => (await jobs(app)).map((j) => j.status).sort()).toEqual(['interviewing', 'started']);
    await page.getByRole('tab', { name: /Interviews/ }).click();
    await expect(rows).toHaveCount(1);
    // Moving it to an interview counts it as applied to, in the chart too.
    await expect(page.getByText('1 application so far: 1 got an interview.')).toBeVisible();
    await page.getByRole('tab', { name: /All/ }).click();

    // Details: description, notes and the keyword match.
    await rows.first().getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toContainText('Job description');
    await expect(page.getByTestId('match-score')).toHaveText(/^\d+%$/);
    await page.getByLabel('Notes').fill('Interview with Sam on Friday');
    await page.getByLabel('Notes').blur();
    await expect.poll(async () => (await jobs(app)).some((j) => j.notes === 'Interview with Sam on Friday')).toBe(true);
    await page.keyboard.press('Escape');

    // Export.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    const csv = readFileSync(await download.path(), 'utf8').replace(/^﻿/, '');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Company,Job title,Location,Status,Applied,Steps,Ended,Saved,Keyword match,Resume,Link,Notes');
    expect(csv).toMatch(/,1st interview \d{4}-\d{2}-\d{2},/);
    expect(lines).toHaveLength(3);
    expect(csv).toContain('Interview with Sam on Friday');
    expect(csv).toContain('General resume');
  });

  test('the chart shows where applications went, and keeps up as they move along', async ({ app }) => {
    const job = trackedJob;
    const seeded = [
      job('s1', 'saved'),
      // Applied to almost three weeks ago, with no reply yet.
      job('w1', 'applied', undefined, Date.now() - 20 * DAY),
      job('w2', 'ghosted'),
      job('r1', 'rejected'),
      job('o1', 'oa', { oa: Date.now() }),
      job('i1', 'interviewing', { oa: Date.now(), interviewing: Date.now() }),
      job('f1', 'accepted', { interviewing: Date.now(), offer: Date.now() }),
    ];
    await app.seed();
    await app.request('db.mutate', { mutations: seeded.map((j) => ({ op: 'put', collection: 'jobs', id: j.id, data: j })) });

    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const chart = page.getByTestId('application-flow');
    await expect(chart).toBeVisible();
    await expect(page.getByText('6 applications so far: 2 got an OA, 2 an interview and 1 an offer.')).toBeVisible();

    // Every node is named, with its count beside it.
    await expect(chart.locator('[data-node="applied"]')).toHaveAttribute('aria-label', 'Applications: 6 applications');
    await expect(chart.locator('[data-node="applied"] text')).toHaveText('Applications6');
    await expect(chart.locator('[data-node="rejected:applied"]')).toHaveAttribute('aria-label', 'Rejected after applying: 1 application, 17% of all applications');
    // Not heard back yet, but only for a few weeks: waiting, not no answer.
    await expect(chart.locator('[data-node="waiting:applied"]')).toHaveAttribute(
      'aria-label',
      'Waiting to hear back: 1 application, 17% of all applications, applied in the last 4 weeks',
    );
    await expect(chart.locator('[data-node="ghosted:applied"]')).toHaveAttribute('aria-label', 'No answer after applying: 1 application, 17% of all applications');
    await expect(chart.locator('[data-node="accepted"] text')).toHaveText('✓ Accepted1');
    await expect(chart.locator('[data-node="interview2"]')).toHaveCount(0);

    // Pointing at a node, or reaching it with the keyboard, shows its numbers.
    const tooltip = page.getByRole('tooltip');
    await chart.locator('[data-node="oa"]').hover();
    await expect(tooltip).toContainText('2 applications');
    await expect(tooltip).toContainText('OA');
    await expect(tooltip).toContainText('1 still waiting to hear back');
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
    // The chart is one stop on the Tab key, and the arrow keys go from node to node.
    await expect(chart.locator('[tabindex="0"]')).toHaveCount(1);
    await chart.locator('[data-node="offer"]').focus();
    await expect(tooltip).toContainText('Offer received');
    await page.keyboard.press('ArrowRight');
    await expect(chart.locator('[data-node="accepted"]')).toBeFocused();
    await expect(tooltip).toContainText('Accepted the offer');
    await expect(chart.locator('[data-node="accepted"]')).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Home');
    await expect(chart.locator('[data-node="applied"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);

    // How long until no reply counts as no answer is up to the user.
    const noAnswerAfter = page.getByLabel('With no reply, an application counts as No answer');
    await expect(noAnswerAfter).toHaveValue('28');
    await noAnswerAfter.selectOption('14');
    await expect(chart.locator('[data-node="waiting:applied"]')).toHaveCount(0);
    await expect(chart.locator('[data-node="ghosted:applied"]')).toHaveAttribute(
      'aria-label',
      'No answer after applying: 2 applications, 33% of all applications, includes 1 with no reply after 2 weeks',
    );
    await noAnswerAfter.selectOption('28');
    await expect(chart.locator('[data-node="waiting:applied"]')).toHaveCount(1);

    // Leaving out the ones that haven't heard back gives the rest the room.
    const hide = page.getByRole('checkbox', { name: 'Hide unanswered' });
    await hide.check();
    await expect(page.getByText('6 applications so far: 2 got an OA, 2 an interview and 1 an offer. Leaving out the 2 that haven’t heard back.')).toBeVisible();
    await expect(chart.locator('[data-node="applied"]')).toHaveAttribute('aria-label', 'Heard back: 4 applications');
    await expect(chart.locator('[data-node="rejected:applied"]')).toHaveAttribute('aria-label', 'Rejected after applying: 1 application, 25% of those that heard back');
    await expect(chart.locator('[data-node="waiting:applied"], [data-node="ghosted:applied"]')).toHaveCount(0);
    await expect(noAnswerAfter).toHaveCount(0);
    await hide.uncheck();
    await expect(chart.locator('[data-node="applied"]')).toHaveAttribute('aria-label', 'Applications: 6 applications');

    // The same numbers as a table.
    await page.getByRole('button', { name: 'Table' }).click();
    const table = page.getByTestId('application-flow-table');
    await expect(table.getByRole('row', { name: 'Applications OA 2 33%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'Applications Waiting 1 17%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'Applications No answer 1 17%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'Offer received Accepted 1 17%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'OA Still waiting 1 17%' })).toBeVisible();
    await page.getByRole('button', { name: 'Chart' }).click();

    // The details list the steps it went through, each with a day that can be put right.
    await page.getByTestId('job-row').filter({ hasText: 'Job i1' }).getByRole('button').first().click();
    const dialog = page.getByRole('dialog');
    const oaDay = dialog.getByLabel('OA', { exact: true });
    await expect(oaDay).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await expect(dialog.getByLabel('1st interview', { exact: true })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await expect(dialog.getByLabel('Applied', { exact: true })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await oaDay.fill('2026-11-03');
    await oaDay.blur();
    const noon = await page.evaluate(() => new Date(2026, 10, 3, 12).getTime());
    await expect.poll(async () => (await jobs(app)).find((j) => j.id === 'i1')?.reached?.oa).toBe(noon);
    await expect(oaDay).toHaveValue('2026-11-03');
    // A day typed in is kept even when the details close straight away.
    await dialog.getByLabel('1st interview', { exact: true }).fill('2026-11-10');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const tenth = await page.evaluate(() => new Date(2026, 10, 10, 12).getTime());
    await expect.poll(async () => (await jobs(app)).find((j) => j.id === 'i1')?.reached).toEqual({ oa: noon, interviewing: tenth });

    // Moving one along redraws it.
    await page.getByLabel('Status of Job w1').selectOption('oa');
    await expect(chart.locator('[data-node="oa"]')).toHaveAttribute('aria-label', /^OA: 3 applications/);
    await expect(chart.locator('[data-node="waiting:applied"]')).toHaveCount(0);
    await expect.poll(async () => (await jobs(app)).find((j) => j.id === 'w1')?.reached?.oa).toEqual(expect.any(Number));
  });

  test('picking part of the chart, or a group compared, lists those applications', async ({ app }) => {
    const job = trackedJob;
    const ago = (days: number) => Date.now() - days * DAY;
    const seeded = [
      job('s1', 'saved'),
      job('a1', 'applied', undefined, ago(40)),
      job('a2', 'applied', undefined, ago(5)),
      { ...job('r1', 'rejected', { oa: ago(44) }, ago(50)), site: 'lever' as const },
      job('r2', 'rejected', { oa: 0 }, ago(200)),
      job('i1', 'interviewing', { oa: ago(15), interviewing: ago(10) }, ago(20)),
      job('o1', 'oa', { oa: ago(6) }, ago(10)),
    ];
    const referral = {
      id: 'p1',
      name: 'Sam Lee',
      company: 'Acme Robotics',
      title: 'Engineer',
      linkedin: '',
      email: '',
      relationship: 'Classmate',
      status: 'referred',
      jobIds: ['i1'],
      notes: '',
      askedAt: null,
      createdAt: 1,
    };
    await app.seed();
    await app.request('db.mutate', {
      mutations: [...seeded.map((j) => ({ op: 'put', collection: 'jobs', id: j.id, data: j })), { op: 'put', collection: 'referrals', id: 'p1', data: referral }],
    });

    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const chart = page.getByTestId('application-flow');
    const rows = page.getByTestId('job-row');
    const picked = page.getByTestId('picked');
    await expect(rows).toHaveCount(7);
    await expect(picked).toHaveCount(0);

    // A step or an ending lists the applications in it, and picking it again lists them all.
    const rejectedAfterOa = chart.locator('[data-node="rejected:oa"]');
    await rejectedAfterOa.click();
    await expect(picked).toHaveText(/Rejected after the OA · 2 applications/);
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Job r1' })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'Job r2' })).toHaveCount(1);
    await expect(rejectedAfterOa).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status')).toHaveText('Listing 2 applications: Rejected after the OA');
    await rejectedAfterOa.click();
    await expect(picked).toHaveCount(0);
    await expect(rows).toHaveCount(7);

    // Picking one brings the list into view; back up to the chart once that's done.
    let last = -1;
    await expect.poll(async () => last === (last = await page.evaluate(() => window.scrollY))).toBe(true);
    await chart.scrollIntoViewIfNeeded();
    // So does a band between two steps. (One that runs straight has no height to click in the middle of.)
    const middle = await chart.locator('[data-link="oa>interviewing"]').evaluate((band) => {
      const box = band.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.mouse.click(middle.x, middle.y);
    await expect(picked).toHaveText(/From the OA to the 1st interview · 1 application/);
    await expect(rows).toHaveCount(1);
    // A status tab lists by status again.
    await page.getByRole('tab', { name: /^Closed/ }).click();
    await expect(picked).toHaveCount(0);
    await expect(rows).toHaveCount(2);
    await page.getByRole('tab', { name: /^All/ }).click();

    // From the keyboard too.
    await chart.locator('[data-node="oa"]').focus();
    await page.keyboard.press('Enter');
    await expect(picked).toHaveText(/Reached the OA · 4 applications/);
    await expect(chart.locator('[data-node="oa"]')).toHaveAttribute('aria-pressed', 'true');
    // Search still narrows it down.
    await page.getByLabel('Search applications').fill('Job o1');
    await expect(rows).toHaveCount(1);
    await page.getByLabel('Search applications').fill('');
    await picked.getByRole('button', { name: 'Show all' }).click();
    await expect(picked).toHaveCount(0);

    // And from the table: those still waiting at a step.
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    const table = page.getByTestId('application-flow-table');
    await table.getByRole('row', { name: /^OA Still waiting/ }).getByRole('button').click();
    await expect(picked).toHaveText(/Waiting to hear back after the OA · 1 application/);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Job o1');
    await page.getByRole('button', { name: 'Chart', exact: true }).click();

    // Moving one on takes it out of what's listed.
    await page.getByLabel('Status of Job o1').selectOption('interviewing');
    await expect(picked).toHaveCount(0);
    await expect(rows).toHaveCount(7);

    // What works: how far each group got, side by side.
    const works = page.getByTestId('what-works');
    await expect(works.getByRole('row', { name: /^Referred 1 100% \(1 of 1\) 100% \(1 of 1\) 0% \(0 of 1\)$/ })).toBeVisible();
    await expect(works.getByRole('row', { name: /^No referral 5 / })).toBeVisible();
    await works.getByRole('button', { name: 'Referred' }).click();
    await expect(picked).toHaveText(/Referral: Referred · 1 application/);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Job i1');
    await page.getByLabel('Compare by').selectOption('site');
    await expect(works.getByRole('row', { name: /^Greenhouse 5 / })).toBeVisible();
    await works.getByRole('button', { name: 'Lever' }).click();
    await expect(picked).toHaveText(/Job site: Lever · 1 application/);
    await expect(rows.first()).toContainText('Job r1');
    await works.getByRole('button', { name: 'Lever' }).click();
    await expect(picked).toHaveCount(0);
  });

  test('the charts cover the time picked, say how long steps took, and save as a picture', async ({ app }) => {
    const job = trackedJob;
    const ago = (days: number) => Date.now() - days * DAY;
    const seeded = [
      job('a1', 'applied', undefined, ago(40)),
      job('r1', 'rejected', { oa: ago(44) }, ago(50)),
      { ...job('r2', 'rejected', undefined, ago(200)), endedAt: ago(190) },
      job('i1', 'interviewing', { oa: ago(15), interviewing: ago(10) }, ago(20)),
      job('o1', 'oa', { oa: ago(6) }, ago(10)),
    ];
    await app.seed();
    await app.request('db.mutate', { mutations: seeded.map((j) => ({ op: 'put', collection: 'jobs', id: j.id, data: j })) });

    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const chart = page.getByTestId('application-flow');
    await expect(page.getByText('5 applications so far: 3 got an OA and 1 an interview.')).toBeVisible();

    // How long it took: the typical days, and how many they're told from.
    const timing = page.getByTestId('timing');
    await expect(timing.getByRole('listitem').nth(0)).toHaveText('To a first reply6 days4 applications, 4–10 days');
    await expect(timing.getByRole('listitem').nth(1)).toHaveText('1st interview to offer–No dates to go by yet');

    // A shorter time leaves out what was sent before it.
    const range = page.getByLabel('Applications sent');
    await range.selectOption('3m');
    await expect(page.getByText('4 applications in the last 3 months: 3 got an OA and 1 an interview.')).toBeVisible();
    await expect(chart.locator('[data-node="rejected:applied"]')).toHaveCount(0);
    await expect(timing.getByRole('listitem').nth(0)).toHaveText('To a first reply5 days3 applications, 4–6 days');
    // The list below still has them all.
    await expect(page.getByTestId('job-row')).toHaveCount(5);

    // Or since a day picked: three months back to start with.
    await range.selectOption('since');
    const since = page.getByLabel('Sent since');
    await expect(since).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    const day = await page.evaluate((at) => {
      const d = new Date(at);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }, ago(30));
    await since.fill(day);
    await expect(page.getByText(/^2 applications since .+: 2 got an OA and 1 an interview\.$/)).toBeVisible();
    // Kept for next time.
    await page.reload();
    await expect(page.getByLabel('Applications sent')).toHaveValue('since');
    await expect(page.getByLabel('Sent since')).toHaveValue(day);
    await expect(page.getByText(/^2 applications since /)).toBeVisible();
    await page.getByLabel('Applications sent').selectOption('all');
    await expect(page.getByText('5 applications so far: 3 got an OA and 1 an interview.')).toBeVisible();

    // The chart as a picture to share: twice the size it's drawn at, at least 960 wide.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save image' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^smartsubmit-applications-\d{4}-\d{2}-\d{2}\.png$/);
    const png = readFileSync(await download.path());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(1920);

    // The day an application ended can be put right in its details.
    await page.getByTestId('job-row').filter({ hasText: 'Job r1' }).getByRole('button').first().click();
    const ended = page.getByRole('dialog').getByLabel('Rejected', { exact: true });
    await expect(ended).toHaveValue('');
    const rejectedOn = await page.evaluate((at) => {
      const d = new Date(at);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }, ago(41));
    await ended.fill(rejectedOn);
    await ended.blur();
    await expect.poll(async () => (await jobs(app)).find((j) => j.id === 'r1')?.endedAt).toEqual(expect.any(Number));
    await page.keyboard.press('Escape');
    await expect(timing.getByRole('listitem').nth(0)).toHaveText('To a first reply6 days4 applications, 4–10 days');
  });

  test('the chart fits the page with every step in use, and scrolls only when it has to', async ({ app }) => {
    const long = Date.now() - 60 * DAY;
    const all = { oa: long, interviewing: long, interview2: long, interview3: long, interview4: long, offer: long };
    const seeded = [
      ...Array.from({ length: 120 }, (_, i) => trackedJob(`a${i}`, 'applied', undefined, long)),
      ...Array.from({ length: 40 }, (_, i) => trackedJob(`r${i}`, 'rejected', undefined, long)),
      trackedJob('o1', 'oa', { oa: long }, long),
      trackedJob('x1', 'accepted', all, long),
      trackedJob('x2', 'declined', { interviewing: long, offer: long }, long),
    ];
    await app.seed();
    await app.request('db.mutate', { mutations: seeded.map((j) => ({ op: 'put', collection: 'jobs', id: j.id, data: j })) });

    const page = app.dashboard;
    await page.bringToFront();
    await page.evaluate(() => (window.location.hash = '#/jobs'));
    const chart = page.getByTestId('application-flow');
    await expect(chart.locator('[data-node="declined"]')).toBeVisible();
    // Once the chart has caught up with the window: whether it scrolls, and how big its names are.
    const settle = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
    const fit = () =>
      chart.evaluate((svg) => ({
        scrolls: svg.getBoundingClientRect().width > svg.parentElement!.clientWidth + 1,
        font: svg.querySelector('text')!.getAttribute('font-size'),
      }));
    const fades = () => page.getByTestId('flow-more-right').count();

    // As the window narrows: every step at full size while it fits, then
    // smaller names closer together, and only then does it scroll, with a
    // fade where there's more. (Where each starts depends on the fonts.)
    const stages: number[] = [];
    for (let width = 1400; width >= 900; width -= 20) {
      await page.setViewportSize({ width, height: 950 });
      await settle();
      const { scrolls, font } = await fit();
      expect(scrolls && font === '12', `scrolls at full size at ${width}px`).toBe(false);
      expect(await fades(), `fade at ${width}px`).toBe(scrolls ? 1 : 0);
      stages.push(font === '12' ? 0 : scrolls ? 2 : 1);
    }
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
    expect(new Set(stages)).toEqual(new Set([0, 1, 2]));
    // Scrolled to the end, the fade moves to the other side.
    await chart.evaluate((svg) => svg.parentElement!.scrollTo({ left: 10_000 }));
    await expect(page.getByTestId('flow-more-right')).toHaveCount(0);
    await expect(page.getByTestId('flow-more-left')).toBeVisible();

    // Hiding the 120 with no answer gives the steps after applying the height.
    await page.setViewportSize({ width: 1360, height: 950 });
    // (The node itself: the one rect filled with the 1st interview's color.)
    const height = () => chart.locator('[data-node="interviewing"] rect[fill="#7352f7"]').evaluate((r) => Number(r.getAttribute('height')));
    const before = await height();
    await page.getByRole('checkbox', { name: 'Hide unanswered' }).check();
    await expect.poll(height).toBeGreaterThan(before * 2);
  });
});
