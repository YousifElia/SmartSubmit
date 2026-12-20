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
    expect(lines[0]).toBe('Company,Job title,Location,Status,Applied,Steps,Saved,Keyword match,Resume,Link,Notes');
    expect(csv).toMatch(/,1st interview \d{4}-\d{2}-\d{2},/);
    expect(lines).toHaveLength(3);
    expect(csv).toContain('Interview with Sam on Friday');
    expect(csv).toContain('General resume');
  });

  test('the chart shows where applications went, and keeps up as they move along', async ({ app }) => {
    const job = (id: string, status: Job['status'], reached?: Job['reached']): Job => ({
      id,
      key: `greenhouse:${id}`,
      site: 'greenhouse',
      url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
      title: `Job ${id}`,
      company: 'Acme Robotics',
      location: 'Windsor, ON',
      description: '',
      blocks: [],
      capturedAt: Date.now(),
      status,
      appliedAt: status === 'saved' ? null : Date.now(),
      resumeRef: null,
      notes: '',
      score: null,
      ...(reached ? { reached } : {}),
    });
    const seeded = [
      job('s1', 'saved'),
      job('w1', 'applied'),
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
    await expect(chart.locator('[data-node="ghosted:applied"]')).toHaveAttribute(
      'aria-label',
      'No answer after applying: 2 applications, 33% of all applications, 1 of them still waiting to hear back',
    );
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

    // The same numbers as a table.
    await page.getByRole('button', { name: 'Table' }).click();
    const table = page.getByTestId('application-flow-table');
    await expect(table.getByRole('row', { name: 'Applications OA 2 33%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'Applications No answer (1 still waiting) 2 33%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'Offer received Accepted 1 17%' })).toBeVisible();
    await expect(table.getByRole('row', { name: 'OA Still waiting 1 17%' })).toBeVisible();
    await page.getByRole('button', { name: 'Chart' }).click();

    // The details list the steps it went through, with their dates.
    await page.getByTestId('job-row').filter({ hasText: 'Job i1' }).getByRole('button').first().click();
    await expect(page.getByRole('dialog')).toContainText(/OA \w{3} \d{1,2}, \d{4}/);
    await expect(page.getByRole('dialog')).toContainText(/1st interview \w{3} \d{1,2}, \d{4}/);
    await page.keyboard.press('Escape');

    // Moving one along redraws it.
    await page.getByLabel('Status of Job w1').selectOption('oa');
    await expect(chart.locator('[data-node="oa"]')).toHaveAttribute('aria-label', /^OA: 3 applications/);
    await expect(chart.locator('[data-node="ghosted:applied"]')).toHaveAttribute('aria-label', 'No answer after applying: 1 application, 17% of all applications');
    await expect.poll(async () => (await jobs(app)).find((j) => j.id === 'w1')?.reached?.oa).toEqual(expect.any(Number));
  });
});
