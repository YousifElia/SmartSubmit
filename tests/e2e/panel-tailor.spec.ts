import type { Page } from '@playwright/test';
import type { Job, ResumeDoc, Settings, TailoredResume } from '../../src/core/types';
import { sampleResumeDoc } from '../fixtures/sampleResume';
import { startFakeOllama, type FakeOllama } from './fakeOllama';
import { expect, PAGES, test, type App } from './harness';

const withOllama = (url: string) => (s: Settings): Settings => ({ ...s, ai: { ...s.ai, provider: 'ollama', ollamaUrl: url, ollamaModel: 'qwen2.5:7b' } });

/** A reply that also tries to invent a skill and a job, as models sometimes do. */
function reply(): string {
  const doc: ResumeDoc = sampleResumeDoc();
  doc.skills = [{ category: 'Languages', items: ['TypeScript', 'Python', 'Java', 'Kubernetes'] }];
  doc.experience.push({ company: 'Google', title: 'Staff Engineer', location: 'Toronto, ON', start: '2020', end: '2023', bullets: ['Led a team of 12'] });
  return JSON.stringify({
    resume: doc,
    changes: [{ section: 'Skills', before: 'Python, TypeScript', after: 'TypeScript, Python', reason: 'TypeScript first, as the posting lists it' }],
    gaps: ['Kubernetes'],
  });
}

const records = <T>(app: App, collection: string) =>
  app.dashboard.evaluate(async (c) => {
    const api = (globalThis as unknown as { chrome: { storage: { local: { get(k: null): Promise<Record<string, { data: unknown; deleted?: boolean }>> } } } }).chrome;
    const all = await api.storage.local.get(null);
    return Object.entries(all)
      .filter(([key, rec]) => key.startsWith(`r/${c}/`) && !rec.deleted)
      .map(([, rec]) => rec.data);
  }, collection) as Promise<T[]>;

async function openTailor(app: App): Promise<Page> {
  const page = await app.open(PAGES.greenhouse);
  const panel = page.locator('smartsubmit-panel');
  await panel.locator('.launcher').click();
  const tailor = panel.getByRole('button', { name: 'Tailor', exact: true });
  await expect(tailor).toBeEnabled();
  await tailor.click();
  return page;
}

let ollama: FakeOllama;
test.beforeEach(async () => {
  ollama = await startFakeOllama();
});
test.afterEach(async () => {
  await ollama.close();
});

test.describe('Tailor, beside Attach', () => {
  test('tailors with the model on this computer, keeps it to the facts, and attaches it', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc(), settings: withOllama(ollama.url) });
    ollama.respond = reply;
    const page = await openTailor(app);
    const panel = page.locator('smartsubmit-panel');
    const section = panel.getByTestId('panel-tailor');
    await expect(section).toContainText('From “General resume”. Keyword match now');
    await expect(section).toContainText('Already in it:');
    await section.getByRole('radio', { name: 'Strong' }).click();
    await section.getByRole('button', { name: 'Tailor with qwen2.5:7b' }).click();

    const review = panel.getByTestId('tailor-review');
    await expect(review).toContainText('keyword match');
    await expect(review).toContainText('Kept to your facts: took out 2 things your resume doesn’t have');
    await expect(review).toContainText('Asked for, not in your resume (left out): Kubernetes');
    // The request carried the posting's keywords, and asked for strong edits.
    const chat = ollama.requests.find((r) => r.path === '/api/chat')!.body as { messages: { content: string }[] };
    expect(chat.messages[1]!.content).toMatch(/Already in the resume: .*TypeScript/);
    expect(chat.messages[0]!.content).toContain('at most 4 bullets per role');

    await review.getByRole('button', { name: 'Use and attach' }).click();
    await expect(panel.locator('.notice')).toContainText('Tailored resume saved and attached to this application');
    await expect(panel.locator('#ss-resume')).toHaveValue(/^tailored:/);
    const [tailored] = await records<TailoredResume>(app, 'tailored');
    expect(tailored).toMatchObject({ via: 'ollama' });
    expect(tailored!.doc.experience.map((e) => e.company)).not.toContain('Google');
    expect(tailored!.doc.skills.flatMap((g) => g.items)).not.toContain('Kubernetes');
    expect((await records<Job>(app, 'jobs'))[0]!.resumeRef).toEqual({ kind: 'tailored', id: tailored!.id });
    // The section closes once it's attached.
    await expect(panel.getByTestId('panel-tailor')).toHaveCount(0);
  });

  test('without a model, explains the setup and tailors with Claude by copy and paste', async ({ app }) => {
    await app.seed({ resume: sampleResumeDoc() });
    const page = await openTailor(app);
    const panel = page.locator('smartsubmit-panel');
    const section = panel.getByTestId('panel-tailor');
    // No model here: the setup steps are open, and Claude is the way.
    await expect(section).toContainText('No model is set up yet: see below for a free one, or use Claude.');
    await expect(section.locator('.tailor-help')).toHaveAttribute('open', '');
    await expect(section.locator('.tailor-help')).toContainText('paste a free key from Google AI Studio');
    await expect(section.getByRole('button', { name: /Tailor with qwen/ })).toHaveCount(0);

    await section.getByRole('button', { name: 'Tailor with Claude' }).click();
    await section.getByRole('button', { name: 'Copy the request' }).click();
    await expect(section.getByRole('button', { name: 'Copied' })).toBeVisible();
    const claude = app.context.waitForEvent('page');
    await section.getByRole('button', { name: 'Open Claude' }).click();
    expect((await claude).url()).toBe('https://claude.ai/new');

    // A reply as copied from a chat: prose around a fenced block.
    await section.getByLabel('Claude’s reply').fill(`Here is your tailored resume:\n\n\`\`\`json\n${reply()}\n\`\`\`\n\nGood luck!`);
    await section.getByRole('button', { name: 'Review the changes' }).click();
    await expect(panel.getByTestId('tailor-review')).toContainText('Kept to your facts');

    const dashboard = app.context.waitForEvent('page');
    await panel.getByTestId('tailor-review').getByRole('button', { name: 'Edit in dashboard' }).click();
    const job = await expect.poll(async () => (await records<Job>(app, 'jobs')).length).toBe(1).then(() => records<Job>(app, 'jobs'));
    expect((await dashboard).url()).toContain(`#/tailor/${job[0]!.id}`);
    await expect.poll(async () => (await records<TailoredResume>(app, 'tailored'))[0]?.via).toBe('claude-handoff');
  });

  test('the AI page has the step-by-step setup guide', async ({ app }) => {
    await app.seed();
    const page = app.dashboard;
    await page.evaluate(() => (window.location.hash = '#/ai'));
    const guide = page.getByTestId('tailor-guide');
    await expect(guide).toContainText('Get a key from Google AI Studio');
    await expect(guide).toContainText('press Tailor, beside Attach');
    await guide.getByText('With a model on your computer').click();
    await expect(guide).toContainText('ollama pull qwen2.5:7b');
    await guide.getByRole('tab', { name: 'Windows' }).click();
    await expect(guide).toContainText('SetEnvironmentVariable("OLLAMA_ORIGINS"');
  });
});
