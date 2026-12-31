import type { Route } from '@playwright/test';
import type { Job, ResumeDoc, Settings, TailoredResume } from '../../src/core/types';
import { sampleResumeDoc } from '../fixtures/sampleResume';
import { expect, PAGES, sampleProfile, test, type App } from './harness';

const records = <T>(app: App, collection: string) =>
  app.dashboard.evaluate(async (c) => {
    const api = (globalThis as unknown as { chrome: { storage: { local: { get(k: null): Promise<Record<string, { data: unknown; deleted?: boolean }>> } } } }).chrome;
    const all = await api.storage.local.get(null);
    return Object.entries(all)
      .filter(([key, rec]) => key.startsWith(`r/${c}/`) && !rec.deleted)
      .map(([, rec]) => rec.data);
  }, collection) as Promise<T[]>;

const REQUIREMENTS = ['TypeScript and React', 'Experience with Kubernetes and Kafka', 'Strong communication skills'];
const job = (patch: Partial<Job> = {}): Job => ({
  id: 'j1',
  key: `greenhouse:${patch.id ?? 'j1'}`,
  site: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/acme/jobs/2002',
  title: 'Platform Developer Intern',
  company: 'Acme Robotics',
  location: 'Windsor, ON',
  description: `Requirements\n${REQUIREMENTS.join('\n')}`,
  blocks: [{ type: 'heading', text: 'Requirements' }, ...REQUIREMENTS.map((text) => ({ type: 'bullet' as const, level: 0, runs: [{ text }] }))],
  capturedAt: Date.now(),
  status: 'saved',
  appliedAt: null,
  resumeRef: { kind: 'resume', id: 'r1' },
  notes: '',
  score: null,
  ...patch,
});

const save = (app: App, j: Job) => app.request('db.mutate', { mutations: [{ op: 'put', collection: 'jobs', id: j.id, data: j }] });
const go = async (app: App, hash: string) => {
  await app.dashboard.bringToFront();
  await app.dashboard.evaluate((h) => (window.location.hash = h), hash);
};

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const json = (route: Route, value: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(value) });

/** Google's Gemini, as SmartSubmit asks it: a list of models, and a streamed chat. */
async function fakeGemini(app: App, reply: () => string) {
  const seen: { path: string; key: string; body: { model?: string; messages?: { content: string }[] } }[] = [];
  await app.context.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const key = request.headers().authorization ?? '';
    seen.push({ path, key, body: request.postDataJSON() ?? {} });
    if (key !== 'Bearer free-key') return json(route, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }], 400);
    if (path.endsWith('/models')) return json(route, { data: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-embedding-002'].map((id) => ({ id: `models/${id}` })) });
    const chunks = reply().match(/[\s\S]{1,400}/g) ?? [];
    await route.fulfill({
      contentType: 'text/event-stream',
      headers: CORS,
      body: `${chunks.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('')}data: [DONE]\n\n`,
    });
  });
  return seen;
}

/** The tailored sections, as asked for: without who they belong to. */
function reply(edit: (doc: ResumeDoc) => void): string {
  const doc = sampleResumeDoc();
  edit(doc);
  const { basics: _basics, ...resume } = doc;
  return JSON.stringify({ resume, changes: [{ section: 'Skills', before: '', after: 'Added Kubernetes', reason: 'The posting requires it' }], gaps: ['Kafka'] });
}

const OWN = String.raw`\documentclass{article}
\begin{document}
\begin{center}{\Huge Avery Testerson}\\ avery.testerson@example.com $|$ (519) 555-0142\end{center}
\section*{Experience}
\textbf{Software Developer Co-op} \hfill Jan 2025 -- Apr 2025\\
\textit{Example Robotics} \hfill Windsor, ON
\begin{itemize}
\item Built an internal dashboard in \textbf{TypeScript} and React that cut the time technicians spend finding robot fault logs
\item Wrote Python services that stream telemetry from 40 warehouse robots into PostgreSQL
\end{itemize}
\section*{Skills}
\textbf{Languages}: Python, TypeScript, Java\\
\textbf{Tools}: React, Docker, Git, Linux
\end{document}
`;

/** Pictures to look over, when asked for (SS_LOOK=folder). */
const look = async (app: App, name: string) => {
  if (process.env.SS_LOOK) await app.dashboard.screenshot({ path: `${process.env.SS_LOOK}/${name}.png`, fullPage: true });
};

test.describe('Keywords, rating and LaTeX', () => {
  test('a free Gemini key: checked, used to add a ticked keyword, and given as LaTeX', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    await save(app, job());
    const seen = await fakeGemini(app, () =>
      reply((doc) => {
        doc.skills[1]!.items.push('Kubernetes', 'Kafka');
        doc.experience[0]!.bullets[0] = 'Built an internal React and TypeScript dashboard that cut the time technicians spend finding robot fault logs from 10 minutes to under 1.';
      }),
    );

    const page = app.dashboard;
    await go(app, '#/ai');
    await page.getByRole('radio', { name: 'Google Gemini' }).click();
    await expect(page.getByTestId('ai-privacy')).toContainText('without your name, email, phone or links');
    await expect(page.getByRole('link', { name: 'Get a key from Google AI Studio' })).toHaveAttribute('href', /aistudio\.google\.com/);
    await expect(page.getByRole('button', { name: 'Check connection' })).toBeDisabled();
    await page.getByLabel('API key').fill('wrong');
    await page.getByRole('button', { name: 'Check connection' }).click();
    await expect(page.getByText(/Google Gemini didn’t accept the API key/)).toBeVisible();
    await page.getByLabel('API key').fill('free-key');
    await page.getByRole('button', { name: 'Check connection' }).click();
    await expect(page.getByText('Connected. 2 models available; SmartSubmit will use gemini-3.8-flash.')).toBeVisible();
    await expect(page.getByText('Set up', { exact: true })).toBeVisible();
    await look(app, 'ai');

    // The resume in use, against this posting.
    await go(app, '#/tailor/j1');
    const missing = page.getByTestId('keywords-missing');
    await expect(missing).toContainText('Kubernetes');
    await expect(missing).toContainText('Kafka');
    await expect(missing).toContainText('Communication');
    await expect(page.getByTestId('keywords-matched')).toContainText('TypeScript');
    await expect(page.getByTestId('rating-score')).toHaveText(/^\d+$/);
    await missing.getByRole('checkbox', { name: 'I have Kubernetes' }).click();
    await expect(page.getByText('Automatic, with gemini-3.8-flash.')).toBeVisible();
    await look(app, 'tailor');
    const before = Number.parseInt((await page.getByTestId('score-before').textContent())!, 10);
    await page.getByRole('button', { name: 'Tailor resume' }).click();
    await expect(page.getByRole('heading', { name: 'Review the tailored resume' })).toBeVisible();

    // What was sent: the sections and the posting, not the person.
    const sent = JSON.stringify(seen.at(-1)!.body);
    expect(sent).toContain('Confirmed by the candidate (add these to the skills): Kubernetes');
    expect(sent).toContain('Example Robotics');
    expect(sent).not.toMatch(/Testerson|avery\.|555-0142|avery-testerson/i);

    // Kubernetes was ticked, so it stays; Kafka wasn't, so it goes.
    expect(Number.parseInt((await page.getByTestId('tailored-score').textContent())!, 10)).toBeGreaterThan(before);
    await expect(page.getByTestId('keywords-gained')).toContainText('Kubernetes');
    await expect(page.getByTestId('guard-notes')).toContainText('Skill: Kafka');
    await expect(page.getByTestId('gaps')).toContainText('Kafka');
    await look(app, 'review');
    await page.getByRole('button', { name: 'Save and use for this application' }).click();
    await expect(page.getByText('Saved and attached to this application')).toBeVisible();
    const [tailored] = await records<TailoredResume>(app, 'tailored');
    expect(tailored).toMatchObject({ via: 'gemini', jobId: 'j1' });
    expect(tailored!.doc.basics).toEqual(sampleResumeDoc().basics);

    await page.getByRole('button', { name: 'LaTeX' }).first().click();
    const latex = page.getByRole('dialog', { name: 'LaTeX' });
    const source = latex.getByLabel('LaTeX source');
    await expect(source).toHaveValue(/^\\documentclass\[letterpaper/);
    await expect(source).toHaveValue(/Docker, Git, Linux, Kubernetes/);
    await expect(source).toHaveValue(/Avery Testerson/);

    // With the person's own file, the changes go into it.
    await latex.getByTestId('tex-file-input').setInputFiles({ name: 'resume.tex', mimeType: 'application/x-tex', buffer: Buffer.from(OWN) });
    await expect(latex.getByTestId('latex-done')).toContainText('Kubernetes to your skills under Tools');
    await expect(source).toHaveValue(/\\textbf\{Tools\}: React, .*Docker, Git, Linux, Kubernetes/);
    await expect(source).toHaveValue(/\\begin\{center\}\{\\Huge Avery Testerson\}/);
    await look(app, 'latex');
    await latex.getByText('SmartSubmit’s template').click();
    await expect(source).toHaveValue(/^\\documentclass\[letterpaper/);
    const download = page.waitForEvent('download');
    await latex.getByRole('button', { name: /^Download/ }).click();
    expect((await download).suggestedFilename()).toBe('Avery_Testerson_Resume_Acme_Robotics.tex');
    await latex.press('Escape');

    // The key stays out of backups.
    await go(app, '#/settings');
    const backup = page.waitForEvent('download');
    await page.getByRole('button', { name: /(Export|Download).*(backup|data|everything)|Export/i }).first().click();
    const stream = await (await backup).createReadStream();
    const text = await new Promise<string>((resolve, reject) => {
      let all = '';
      stream.on('data', (d: Buffer) => (all += d.toString()));
      stream.on('end', () => resolve(all));
      stream.on('error', reject);
    });
    expect(text).toContain('Example Robotics');
    expect(text).not.toContain('free-key');
  });

  test('ticked keywords can be added without any AI', async ({ app }) => {
    // Kafka is on the profile, so it starts ticked.
    await app.seed({ resume: sampleResumeDoc(), profile: { ...sampleProfile(), skills: ['Python', 'Kafka'] } });
    await save(app, job());
    const page = app.dashboard;
    await go(app, '#/tailor/j1');
    await expect(page.getByRole('checkbox', { name: 'I have Kafka' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('checkbox', { name: 'I have Kubernetes' })).toHaveAttribute('aria-checked', 'false');
    // A soft skill can't be ticked into a list.
    await expect(page.getByRole('checkbox', { name: 'I have Communication' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Just add Kafka, no AI' })).toBeVisible();
    await page.getByRole('checkbox', { name: 'I have Kubernetes' }).click();
    await page.getByRole('button', { name: 'Just add the 2 ticked keywords, no AI' }).click();
    await page.getByRole('button', { name: 'Save and use for this application' }).click();
    await expect.poll(async () => (await records<TailoredResume>(app, 'tailored'))[0]?.via).toBe('manual');
    const [tailored] = await records<TailoredResume>(app, 'tailored');
    const expected = sampleResumeDoc();
    expected.skills[1]!.items.push('Kafka', 'Kubernetes');
    expect([...tailored!.doc.skills[1]!.items].sort()).toEqual([...expected.skills[1]!.items].sort());
    expect(tailored!.doc.experience).toEqual(expected.experience);

    // The application now shows the match of the version it uses.
    await go(app, '#/jobs');
    await page.getByRole('button', { name: /Platform Developer Intern/ }).first().click();
    await expect(page.getByTestId('job-rating')).toBeVisible();
    await expect(page.getByTestId('keywords-missing')).not.toContainText('Kafka');
    await look(app, 'job');
  });

  test('the Resumes page rates a resume on its own and gives it as LaTeX', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    const page = app.dashboard;
    await go(app, '#/resumes/r1');
    await expect(page.getByTestId('rating')).toContainText('Results with numbers');
    await expect(page.getByTestId('rating-score')).toHaveText(/^\d+$/);
    await look(app, 'resume');
    await page.getByRole('button', { name: 'LaTeX' }).click();
    await expect(page.getByLabel('LaTeX source')).toHaveValue(/Example Robotics/);
  });

  test('in the panel: what is missing, the rating, and adding keywords without AI', async ({ app }) => {
    const doc = sampleResumeDoc();
    // This resume says nothing of React.
    doc.experience[0]!.bullets[0] = 'Built an internal dashboard in TypeScript that cut the time technicians spend finding robot fault logs from 10 minutes to under 1.';
    doc.projects = [];
    doc.skills[1]!.items = ['Docker', 'Git'];
    await app.seed({ resume: doc, profile: { ...sampleProfile(), skills: ['Python'] } });
    const form = await app.open(PAGES.greenhouse);
    await app.autofill(form);
    const panel = form.locator('smartsubmit-panel');
    await expect(panel.locator('.match')).toContainText('1 missing');
    await panel.locator('.match summary').click();
    await expect(panel.locator('.match')).toContainText('Missing from this resume: React');
    await expect(panel.getByTestId('panel-rating')).toHaveText(/Resume rating for this job: \d+ out of 100/);

    await panel.getByRole('button', { name: 'Tailor', exact: true }).click();
    const section = panel.getByTestId('panel-tailor');
    await section.getByRole('checkbox', { name: 'I have React' }).click();
    if (process.env.SS_LOOK) await form.screenshot({ path: `${process.env.SS_LOOK}/panel.png` });
    await section.getByRole('button', { name: 'Just add React, no AI' }).click();
    const review = panel.getByTestId('tailor-review');
    await expect(review).toContainText('Added, as you have them: React');
    await expect(review).toContainText(/Resume rating for this job: \d+ → \d+ out of 100/);
    await review.getByRole('button', { name: 'Use and attach' }).click();
    await expect(panel.locator('#ss-resume')).toHaveValue(/^tailored:/);
    const [tailored] = await records<TailoredResume>(app, 'tailored');
    expect(tailored).toMatchObject({ via: 'manual' });
    expect(tailored!.doc.skills.flatMap((g) => g.items)).toContain('React');
  });

  test('tailors through the Claude API with the person’s own key', async ({ app }) => {
    const claude = (s: Settings): Settings => ({ ...s, ai: { ...s.ai, provider: 'claude', claudeKey: 'own-key', claudeModel: 'claude-opus-5-6' } });
    await app.seed({ resume: sampleResumeDoc(), settings: claude });
    await save(app, job());
    let body = '';
    await app.context.route('https://api.anthropic.com/**', async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      body = request.postData() ?? '';
      const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      await route.fulfill({
        contentType: 'text/event-stream',
        headers: CORS,
        body:
          event('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }) +
          event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
          event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: reply((doc) => void doc.skills.reverse()) } }) +
          event('content_block_stop', { index: 0 }) +
          event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }) +
          event('message_stop', {}),
      });
    });
    const page = app.dashboard;
    await go(app, '#/tailor/j1');
    await page.getByRole('button', { name: 'Tailor resume' }).click();
    await expect(page.getByRole('heading', { name: 'Review the tailored resume' })).toBeVisible();
    expect(JSON.parse(body)).toMatchObject({ model: 'claude-opus-5-6', output_config: { format: { type: 'json_schema' } } });
    expect(body).not.toContain('Testerson');
  });
});

const CONNECTIONS = `First Name,Last Name,URL,Email Address,Company,Position,Connected On
Jordan,Lee,https://www.linkedin.com/in/jordan-lee-example,,"Acme Robotics, Inc.",Senior Software Engineer,03 Feb 2025
Priya,Natarajan,https://www.linkedin.com/in/priya-n-example,,Acme Robotics,Talent Acquisition Partner,14 Aug 2023
Mo,Haddad,https://www.linkedin.com/in/mo-haddad-example,,Acme Bakery,Baker,10 Oct 2022
Lena,Fischer,https://www.linkedin.com/in/lena-f-example,,Globex,Data Analyst,11 Nov 2024
`;

test('Connecting LinkedIn: who you know, and which positions you can ask about', async ({ app }) => {
  await app.seed({ resume: sampleResumeDoc() });
  await save(app, job());
  await save(app, job({ id: 'j2', title: 'Analyst Intern', company: 'Initech' }));
  await save(app, job({ id: 'j3', title: 'Old Role', company: 'Globex', status: 'rejected' }));
  const page = app.dashboard;
  await go(app, '#/referrals');
  await expect(page.getByRole('heading', { name: 'Connect LinkedIn' })).toBeVisible();
  await look(app, 'connect');
  await expect(page.getByRole('link', { name: /LinkedIn/ }).first()).toHaveAttribute('href', /^https:\/\/www\.linkedin\.com\//);
  await page.getByTestId('connections-input').setInputFiles({ name: 'Connections.csv', mimeType: 'text/csv', buffer: Buffer.from(CONNECTIONS) });
  await expect(page.getByRole('heading', { name: 'Your LinkedIn connections' })).toBeVisible();

  // Open applications only, with the best person at each.
  const positions = page.getByTestId('position');
  await expect(positions).toHaveCount(1);
  await expect(positions.first()).toContainText('Platform Developer Intern');
  await expect(positions.first()).toContainText('Jordan Lee');

  // Everyone, searchable by name, company or job title.
  const browse = page.getByTestId('browse-connections');
  await expect(browse.getByTestId('connection')).toHaveCount(4);
  await look(app, 'referrals');
  await browse.getByRole('searchbox').fill('analyst');
  await expect(browse.getByTestId('connection')).toHaveCount(1);
  await expect(browse.getByTestId('connection')).toContainText('Lena Fischer');

  await positions.first().getByRole('button', { name: 'Ask Jordan Lee about Platform Developer Intern' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask Jordan Lee for a referral' });
  await dialog.getByRole('button', { name: 'Use a plain template' }).click();
  await expect(dialog.getByTestId('referral-message')).toHaveValue(/^Hi Jordan,/);
  await dialog.press('Escape');

  // The Applications page says so too.
  await go(app, '#/jobs');
  await expect(page.getByLabel('People you know at Acme Robotics: 2')).toBeVisible();
  await expect(page.getByLabel(/People you know at Initech/)).toHaveCount(0);
});

test('A job list says where you know someone, and takes you to who', async ({ app }) => {
  await app.seed({ resume: sampleResumeDoc() });
  const row = (company: string, id: number) => `| **${company}** | Software Engineer Intern | Toronto, ON | <a href="https://job-boards.greenhouse.io/x/jobs/${id}">Apply</a> | 1d |`;
  const list = ['## Software Engineering Internship Roles', '', '| Company | Role | Location | Application | Age |', '| --- | --- | --- | --- | --- |', row('Acme Robotics', 1), row('Northwind', 2)].join('\n');
  await app.context.route('https://raw.githubusercontent.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', headers: CORS, body: list }));
  const page = app.dashboard;
  await go(app, '#/referrals');
  await page.getByTestId('connections-input').setInputFiles({ name: 'Connections.csv', mimeType: 'text/csv', buffer: Buffer.from(CONNECTIONS) });
  await expect(page.getByTestId('browse-connections')).toBeVisible();
  await go(app, '#/feeds');
  await page.getByRole('textbox', { name: 'GitHub repository or link' }).fill('acme/internships');
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(page.getByTestId('posting')).toHaveCount(2);
  await expect(page.getByText(/You know/)).toHaveCount(1);
  await page.getByText('You know 2 people here').click();
  await expect(page).toHaveURL(/#\/referrals\/.+/);
  await expect(page.getByTestId('person')).toHaveCount(2);
  expect(await records<Job>(app, 'jobs')).toMatchObject([{ company: 'Acme Robotics', status: 'saved' }]);
});
