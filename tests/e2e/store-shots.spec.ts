/**
 * The pictures for the store listings: screenshots at 1280x800, promo tiles
 * and the store icon, all from the real extension with made-up data. Not
 * part of the test run; to make them again:
 *
 *   STORE_SHOTS=1 npx playwright test tests/e2e/store-shots.spec.ts --trace off
 *
 * They're written to store/images/.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { Feed, Job, Referral, ResumeDoc, RichBlock, Settings } from '../../src/core/types';
import { sampleResumeDoc } from '../fixtures/sampleResume';
import { startFakeOllama, type FakeOllama } from './fakeOllama';
import { expect, PAGES, test, type App } from './harness';

const OUT = resolve(import.meta.dirname, '../../store/images');
const DAY = 86_400_000;

test.skip(!process.env.STORE_SHOTS, 'Makes the store pictures; run with STORE_SHOTS=1.');

/**
 * The page as it looks at `width`x`height`, drawn at twice the size and then
 * scaled down, for smooth text. Saved as a PNG with no transparency.
 */
async function picture(page: Page, name: string, width = 1280, height = 800) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(400);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await cdp.detach();
  await scaleDown(page, data, name, width, height);
}

async function scaleDown(from: Page, base64: string, name: string, width: number, height: number) {
  const scaler = await from.context().newPage();
  await scaler.setViewportSize({ width, height });
  await scaler.setContent(`<body style="margin:0"><canvas width="${width}" height="${height}" style="display:block"></canvas></body>`);
  await scaler.evaluate(
    async ([src, w, h]) => {
      const image = new Image();
      image.src = src as string;
      await image.decode();
      const context = document.querySelector('canvas')!.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, w as number, h as number);
    },
    [`data:image/png;base64,${base64}`, width, height] as const,
  );
  await scaler.screenshot({ path: `${OUT}/${name}.png` });
  await scaler.close();
}

// ───────────────────────────── Made-up data ─────────────────────────────

const COMPANIES = ['Acme Robotics', 'Northwind Robotics', 'Maple Leaf Analytics', 'Bluebird Health', 'Lakeshore Data', 'Pinecrest Labs', 'Riverbend Software', 'Summit Freight'];
const TITLES = ['Software Engineering Intern', 'Data Science Co-op', 'Backend Developer Intern', 'Machine Learning Intern', 'Platform Engineer Co-op'];

let seed = 11;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]!;

function application(i: number, status: Job['status'], daysAgo: number, steps: (keyof NonNullable<Job['reached']>)[] = [], ended?: number): Job {
  const appliedAt = Date.now() - daysAgo * DAY;
  const reached: Job['reached'] = {};
  let at = appliedAt;
  for (const step of steps) {
    at += (3 + Math.floor(random() * 10)) * DAY;
    reached[step] = Math.min(at, Date.now() - DAY);
  }
  return {
    id: `j${i}`,
    key: `k${i}`,
    site: pick(['greenhouse', 'greenhouse', 'lever', 'workday', 'ashby', 'icims']),
    url: `https://job-boards.greenhouse.io/example/jobs/${i}`,
    title: pick(TITLES),
    company: pick(COMPANIES),
    location: pick(['Toronto, ON', 'Waterloo, ON', 'Remote', 'Windsor, ON', 'Ottawa, ON']),
    description: '',
    blocks: [],
    capturedAt: appliedAt,
    status,
    appliedAt: status === 'saved' ? null : appliedAt,
    reached,
    ...(ended !== undefined ? { endedAt: Math.min(at + ended * DAY, Date.now() - DAY) } : {}),
    resumeRef: pick<Job['resumeRef']>([{ kind: 'resume', id: 'r1' }, { kind: 'resume', id: 'r1' }, { kind: 'tailored', id: `t${i}` }, null]),
    notes: '',
    score: random() < 0.7 ? 35 + Math.floor(random() * 55) : null,
  };
}

function applications(): Job[] {
  const jobs: Job[] = [];
  let i = 0;
  const add = (count: number, make: () => Job) => {
    for (let k = 0; k < count; k++) jobs.push(make());
  };
  add(14, () => application(++i, 'applied', Math.floor(random() * 25)));
  add(30, () => application(++i, 'applied', 30 + Math.floor(random() * 120)));
  add(18, () => application(++i, 'rejected', 5 + Math.floor(random() * 140), [], 5 + Math.floor(random() * 20)));
  add(3, () => application(++i, 'oa', 5 + Math.floor(random() * 30), ['oa']));
  add(5, () => application(++i, 'rejected', 20 + Math.floor(random() * 100), ['oa'], 10));
  add(2, () => application(++i, 'screen', 5 + Math.floor(random() * 20), ['screen']));
  add(3, () => application(++i, 'rejected', 20 + Math.floor(random() * 90), ['screen'], 7));
  add(2, () => application(++i, 'interviewing', 10 + Math.floor(random() * 30), ['oa', 'interviewing']));
  add(2, () => application(++i, 'interviewing', 10 + Math.floor(random() * 30), ['screen', 'interviewing']));
  add(2, () => application(++i, 'rejected', 30 + Math.floor(random() * 80), ['interviewing'], 8));
  jobs.push(application(++i, 'interview2', 30, ['screen', 'interviewing', 'interview2']));
  jobs.push(application(++i, 'accepted', 110, ['oa', 'interviewing', 'interview2', 'offer'], 4));
  jobs.push(application(++i, 'declined', 80, ['interviewing', 'offer'], 6));
  add(3, () => application(++i, 'saved', 2));
  return jobs;
}

/** A GitHub job list in the usual Markdown layout. Invented companies. */
const row = (company: string, role: string, location: string, path: string, age: string) =>
  `| **${company}** | ${role} | ${location} | <a href="https://job-boards.greenhouse.io/${path}"><img src="https://example.com/apply.png" alt="Apply"></a> | ${age} |`;
const NEW_ROWS = [
  row('Pinecrest Labs', 'Software Engineer Intern', 'Toronto, ON', 'pinecrest/jobs/5101', '0d'),
  row('Lakeshore Data', 'Data Engineering Intern', 'Waterloo, ON', 'lakeshore/jobs/5102', '0d'),
];
const OLD_ROWS = [
  row('Riverbend Software', 'Frontend Developer Intern', 'Remote in Canada', 'riverbend/jobs/5103', '1d'),
  row('Bluebird Health', 'Machine Learning Intern', 'Montreal, QC', 'bluebird/jobs/5104', '2d'),
  row('Summit Freight', 'Backend Engineer Intern', 'Vancouver, BC', 'summit/jobs/5105', '3d'),
  row('Northwind Robotics', 'Embedded Software Intern', 'Ottawa, ON', 'northwind/jobs/5106', '4d'),
  row('Harbor & Finch', 'Platform Engineer Intern', 'Toronto, ON', 'harborfinch/jobs/5107', '6d'),
];
const list = (rows: string[]) =>
  ['# Summer 2027 internships', '', '| Company | Role | Location | Application | Age |', '| --- | --- | --- | --- | --- |', ...rows].join('\n');

/** A posting with more asked of the resume than it has. */
const POSTING: RichBlock[] = [
  { type: 'paragraph', runs: [{ text: 'Pinecrest Labs makes booking software for clinics across Canada. Our platform team keeps it fast and reliable.' }] },
  { type: 'heading', text: 'What you’ll do' },
  { type: 'bullet', level: 0, runs: [{ text: 'Build features in TypeScript and React for the clinic dashboard' }] },
  { type: 'bullet', level: 0, runs: [{ text: 'Write Python services backed by PostgreSQL' }] },
  { type: 'bullet', level: 0, runs: [{ text: 'Improve our CI/CD pipelines in GitHub Actions' }] },
  { type: 'heading', text: 'Requirements' },
  { type: 'bullet', level: 0, runs: [{ text: 'Experience with TypeScript, React and Python' }] },
  { type: 'bullet', level: 0, runs: [{ text: 'Comfortable with SQL and PostgreSQL' }] },
  { type: 'bullet', level: 0, runs: [{ text: 'Familiar with Docker and Kubernetes' }] },
  { type: 'bullet', level: 0, runs: [{ text: 'Some experience with AWS' }] },
  { type: 'heading', text: 'Nice to have' },
  { type: 'bullet', level: 0, runs: [{ text: 'GraphQL, Redis' }] },
];
const plain = (blocks: RichBlock[]) => blocks.map((b) => (b.type === 'heading' ? b.text : b.runs.map((r) => r.text).join(''))).join('\n');

// LinkedIn's export: notes first, then the table. Invented people.
const CONNECTIONS = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing."
First Name,Last Name,URL,Email Address,Company,Position,Connected On
Jordan,Lee,https://www.linkedin.com/in/jordan-lee-example,,"Acme Robotics, Inc.",Senior Software Engineer,03 Feb 2025
Priya,Natarajan,https://www.linkedin.com/in/priya-n-example,,Acme Robotics,Talent Acquisition Partner,14 Aug 2023
Alex,Moreau,https://www.linkedin.com/in/alex-moreau-example,,Acme Robotics,Engineering Manager,22 Jun 2024
Sam,Okafor,https://www.linkedin.com/in/sam-okafor-example,,Acme Robotics Canada,Sales Director,01 Jan 2019
Mo,Haddad,https://www.linkedin.com/in/mo-haddad-example,,Acme Bakery,Baker,10 Oct 2022
Dana,Kowalski,https://www.linkedin.com/in/dana-kowalski-example,,Lakeshore Data,Data Engineer,12 Mar 2024
`;

/** The demo careers page, dressed as a company's own site would be. Only the look changes. */
const CAREERS_LOOK = `
html { background: #f4f5f9; }
body { max-width: 700px !important; margin: 0 0 0 96px !important; padding: 0 0 48px !important; font-family: Inter, 'Segoe UI', system-ui, sans-serif !important; color: #1d2333; font-size: 15px; }
.demo-top { margin: 0 0 0 -96px; width: 1280px; height: 60px; background: #fff; border-bottom: 1px solid #e3e6ee; display: flex; align-items: center; gap: 10px; padding-left: 96px; box-sizing: border-box; font-weight: 700; font-size: 17px; }
.demo-top i { width: 26px; height: 26px; border-radius: 7px; background: #c2410c; display: inline-block; }
.demo-top span { font-weight: 500; color: #6b7280; margin-left: 6px; }
h1 { font-size: 28px; letter-spacing: -0.3px; margin: 28px 0 6px; }
body > p { color: #4b5263; margin: 0 0 20px; }
form { background: #fff; border: 1px solid #e3e6ee; border-radius: 14px; padding: 6px 28px 28px; }
h2 { font-size: 17px; margin: 22px 0 6px; }
label, .q, td { font-size: 13.5px; font-weight: 600 !important; color: #394055; }
input[type=text], input[type=email], input[type=tel], select, textarea { display: block; width: 100%; box-sizing: border-box; border: 1px solid #cfd5e2; border-radius: 8px; padding: 9px 12px; font: inherit; font-size: 14.5px; font-weight: 400; color: #1d2333; background: #fff; margin-top: 6px; }
table, tbody, tr, td { display: block; width: 100%; }
tr { margin: 14px 0; }
`;

/** A model's reply: the same facts, worded and ordered for the posting, and one skill slipped in. */
function tailoredReply(): string {
  const doc: ResumeDoc = sampleResumeDoc();
  doc.experience[0]!.bullets[0] = 'Built an internal React and TypeScript dashboard that cut the time technicians spend finding robot fault logs from 10 minutes to under 1.';
  doc.skills = [
    { category: 'Languages', items: ['TypeScript', 'Python', 'SQL', 'Java', 'C'] },
    { category: 'Tools', items: ['React', 'PostgreSQL', 'Docker', 'Kubernetes', 'Node.js', 'Git', 'Linux'] },
  ];
  doc.order = ['experience', 'skills', 'projects', 'education', 'extra:Awards'];
  return JSON.stringify({
    resume: doc,
    changes: [
      { section: 'Experience', before: 'Built an internal dashboard in TypeScript and React', after: 'Built an internal React and TypeScript dashboard', reason: 'Leads with the stack the posting names first' },
      { section: 'Skills', before: 'Python, TypeScript, Java, C, SQL', after: 'TypeScript, Python, SQL, Java, C', reason: 'The posting’s languages first' },
      { section: 'Skills', before: 'React, Node.js, PostgreSQL, Docker, Git, Linux', after: 'React, PostgreSQL, Docker, Node.js, Git, Linux', reason: 'Tools from the requirements first' },
    ],
    gaps: ['Kubernetes', 'AWS', 'GitHub Actions'],
  });
}

const withOllama = (url: string) => (s: Settings): Settings => ({ ...s, ai: { ...s.ai, provider: 'ollama', ollamaUrl: url, ollamaModel: 'qwen2.5:7b' } });

async function put(app: App, collection: string, records: { id: string }[]) {
  await app.request('db.mutate', { mutations: records.map((data) => ({ op: 'put', collection, id: data.id, data })) });
}

let ollama: FakeOllama;
test.beforeEach(async () => {
  ollama = await startFakeOllama();
  mkdirSync(OUT, { recursive: true });
});
test.afterEach(async () => {
  await ollama.close();
});

test('store pictures', async ({ app }) => {
  test.setTimeout(180_000);
  await app.seed({ resume: sampleResumeDoc(), settings: withOllama(ollama.url) });
  const page = app.dashboard;

  // 1. Filling an application on a site of its own, from the toolbar button.
  const form = await app.open(PAGES.generic);
  await app.request('page.activate', {
    tabId: await page.evaluate(async (url) => {
      const tabs = await (globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number; url?: string }[]> } } }).chrome.tabs.query({});
      return tabs.find((t) => t.url === url)!.id;
    }, PAGES.generic),
    run: true,
  });
  await app.report(form);
  await form.bringToFront();
  await form.addStyleTag({ content: CAREERS_LOOK });
  await form.evaluate(() => {
    const top = document.createElement('div');
    top.className = 'demo-top';
    top.innerHTML = '<i></i>Maple Leaf Analytics<span>Careers</span>';
    document.body.prepend(top);
  });
  await form.mouse.move(5, 5);
  await picture(form, '1-autofill');

  // 2. Where the applications went.
  await form.close();
  const jobs = applications();
  const acme: Job = { ...application(900, 'saved', 0), id: 'acme', title: 'Software Developer Intern', company: 'Acme Robotics', location: 'Windsor, ON', blocks: POSTING.slice(0, 5), description: plain(POSTING.slice(0, 5)) };
  const pinecrest: Job = { ...application(901, 'saved', 0), id: 'pinecrest', title: 'Software Engineering Intern', company: 'Pinecrest Labs', location: 'Toronto, ON', blocks: POSTING, description: plain(POSTING) };
  // Referrals for jobs at the referrer's company.
  const referred = jobs.filter((j) => j.reached?.interviewing).slice(0, 3);
  const asked = jobs.filter((j) => j.status === 'applied').slice(0, 2);
  referred.forEach((j, n) => Object.assign(j, { company: 'Lakeshore Data', title: TITLES[n]! }));
  asked.forEach((j, n) => Object.assign(j, { company: 'Bluebird Health', title: TITLES[n + 3]! }));
  const referrals: Referral[] = [
    { id: 'p1', name: 'Dana Kowalski', company: 'Lakeshore Data', title: 'Data Engineer', linkedin: '', email: '', relationship: 'Former coworker', status: 'referred', jobIds: referred.map((j) => j.id), notes: '', askedAt: null, createdAt: 1 },
    { id: 'p2', name: 'Riley Chen', company: 'Bluebird Health', title: 'Software Engineer', linkedin: '', email: '', relationship: 'Classmate', status: 'asked', jobIds: asked.map((j) => j.id), notes: '', askedAt: null, createdAt: 1 },
  ];
  await put(app, 'jobs', [...jobs, acme, pinecrest]);
  await put(app, 'referrals', referrals);
  await page.bringToFront();
  await page.evaluate(() => (window.location.hash = '#/jobs'));
  await expect(page.getByTestId('application-flow')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(5, 5);
  await picture(page, '2-applications');

  // 3. Tailoring the resume for a posting, with a model on this computer.
  ollama.respond = tailoredReply;
  await page.evaluate(() => (window.location.hash = '#/tailor/pinecrest'));
  for (const name of ['AWS', 'CI/CD']) await page.getByRole('checkbox', { name: `I have ${name}` }).click();
  await page.getByRole('button', { name: 'Tailor resume' }).click();
  await expect(page.getByRole('heading', { name: 'Review the tailored resume' })).toBeVisible();
  await expect(page.getByTestId('guard-notes')).toContainText('Kubernetes');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(5, 5);
  await picture(page, '3-tailor');

  // 4. Job lists followed on GitHub: two new since the last look.
  let rows = OLD_ROWS;
  await app.context.route('https://raw.githubusercontent.com/**', (route) =>
    new URL(route.request().url()).pathname === '/example-lists/internships-2027/HEAD/README.md'
      ? route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: list(rows) })
      : route.fulfill({ status: 404, body: '404: Not Found' }),
  );
  await app.request<Feed>('feeds.add', { input: 'example-lists/internships-2027' });
  rows = [...NEW_ROWS, ...OLD_ROWS];
  await app.request('feeds.check', {});
  await page.evaluate(() => (window.location.hash = '#/feeds'));
  const feed = page.getByTestId('feed');
  await expect(feed.getByTestId('posting')).toHaveCount(7);
  await expect(feed.getByText('New', { exact: true })).toHaveCount(2);
  await page.evaluate((top) => window.scrollTo(0, top), await feed.evaluate((el) => el.getBoundingClientRect().top + window.scrollY - 24));
  await page.mouse.move(5, 5);
  await picture(page, '4-job-lists');

  // 5. Who you know at the company.
  await page.evaluate(() => (window.location.hash = '#/referrals/acme'));
  await page.getByTestId('connections-input').setInputFiles({ name: 'Connections.csv', mimeType: 'text/csv', buffer: Buffer.from(CONNECTIONS) });
  await expect(page.getByTestId('connections-status')).toContainText('6 connections, imported');
  await expect(page.getByTestId('person')).toHaveCount(4);
  const finder = page.getByRole('heading', { name: 'Find someone to refer you' });
  await page.evaluate((top) => window.scrollTo(0, top), await finder.evaluate((el) => el.closest('section')!.getBoundingClientRect().top + window.scrollY - 24));
  await page.mouse.move(5, 5);
  await picture(page, '5-referrals');

  // 6. What works, and how long it takes.
  await page.evaluate(() => (window.location.hash = '#/jobs'));
  await expect(page.getByTestId('what-works')).toBeVisible();
  await page.evaluate(() => {
    const grid = document.querySelector('[data-testid="what-works"]')!.closest('.grid')!;
    window.scrollTo(0, grid.getBoundingClientRect().top + window.scrollY - 24);
  });
  await page.mouse.move(5, 5);
  await picture(page, '6-what-works');

  // 7. Reminders.
  await page.evaluate(() => (window.location.hash = '#/settings'));
  await page.getByRole('switch', { name: 'Remind me to follow up' }).click();
  await page.getByRole('switch', { name: 'Remind me the day before a step' }).click();
  const card = page.locator('section').filter({ hasText: 'Remind me to follow up' });
  await page.evaluate((top) => window.scrollTo(0, top), await card.evaluate((el) => el.getBoundingClientRect().top + window.scrollY - 140));
  await page.mouse.move(5, 5);
  await picture(page, '7-reminders');

  // The promo tiles and the store icon.
  const mark = /const svg = `([\s\S]*?)`;/.exec(readFileSync(resolve(import.meta.dirname, '../../scripts/make-icons.mjs'), 'utf8'))![1]!;
  const tile = await app.context.newPage();
  const draw = async (name: string, width: number, height: number, html: string) => {
    await tile.setViewportSize({ width, height });
    await tile.setContent(html);
    await picture(tile, name, width, height);
  };
  const font = `font-family: Inter, 'Segoe UI', system-ui, sans-serif;`;
  const background = 'background: radial-gradient(circle at 20% 15%, #8a6dff 0%, #5f3ae9 45%, #372582 100%);';
  await draw(
    'promo-small-440x280',
    440,
    280,
    `<body style="margin:0;width:440px;height:280px;${background}${font}display:flex;align-items:center;justify-content:center;gap:18px;color:#fff">
      <div style="width:96px;height:96px;filter:drop-shadow(0 6px 14px rgba(20,10,60,.35))">${mark.replace('<svg ', '<svg width="96" height="96" ')}</div>
      <div style="font-size:44px;font-weight:700;letter-spacing:-0.8px">SmartSubmit</div>
    </body>`,
  );
  await draw(
    'promo-marquee-1400x560',
    1400,
    560,
    `<body style="margin:0;width:1400px;height:560px;${background}${font}display:flex;align-items:center;justify-content:center;gap:48px;color:#fff">
      <div style="width:200px;height:200px;filter:drop-shadow(0 12px 30px rgba(20,10,60,.4))">${mark.replace('<svg ', '<svg width="200" height="200" ')}</div>
      <div><div style="font-size:88px;font-weight:700;letter-spacing:-1.5px">SmartSubmit</div>
      <div style="font-size:34px;opacity:.92;margin-top:10px">Apply faster. Track every application.</div></div>
    </body>`,
  );
  // The store icon: the mark at 96x96 with 16 pixels of transparent space around it.
  await tile.setViewportSize({ width: 128, height: 128 });
  await tile.setContent(`<style>html,body{margin:0;background:transparent}</style><div style="padding:16px">${mark.replace('<svg ', '<svg width="96" height="96" style="display:block" ')}</div>`);
  await tile.screenshot({ path: `${OUT}/store-icon-128.png`, omitBackground: true });
  await tile.close();
});
