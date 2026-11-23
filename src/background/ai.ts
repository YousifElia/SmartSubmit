import { guardTailored } from '@/core/ai/guard';
import { draftAnswerPrompt, handoffText, resumeAsText } from '@/core/ai/prompts';
import { AiError, clientFor } from '@/core/ai/providers';
import { runDraft } from '@/core/ai/run';
import { jsonSchema, readTailorReply, TailorSchema } from '@/core/ai/schema';
import { judgeTailor, planTailor } from '@/core/ai/tailor';
import { resumeText } from '@/core/jobs/keywords';
import type { DraftRequest, Handlers, ResumeRef } from '@/core/messages';
import { parseResumeText } from '@/core/resume/heuristics';
import * as db from '@/core/storage/db';
import type { Resume, TailoredResume } from '@/core/types';
import { newId } from '@/core/util/id';
import { keepAwake } from './keepAwake';

let running: AbortController | null = null;

async function resumeTextFor(request: DraftRequest): Promise<string> {
  const ref = request.resume;
  if (ref?.kind === 'tailored') {
    const tailored = await db.get('tailored', ref.id);
    if (tailored) return resumeAsText(tailored.doc, '');
  }
  const resumes = (await db.list('resumes')).map((r) => r.data);
  const resume = (ref && resumes.find((r) => r.id === ref.id)) || resumes.find((r) => r.isDefault) || resumes[0];
  if (!resume) throw new Error('Add a resume in SmartSubmit first, so the draft has something to draw on.');
  return resumeAsText(resume.doc, resume.text);
}

/** The resume to tailor: the one chosen, or the one a tailored version came from. */
async function resumeToTailor(ref: ResumeRef): Promise<Resume> {
  const id = ref.kind === 'tailored' ? (await db.get('tailored', ref.id))?.resumeId : ref.id;
  const resume = id ? await db.get('resumes', id) : null;
  if (!resume) throw new Error('Choose one of your resumes to tailor.');
  return resume;
}

async function promptFor(request: DraftRequest) {
  return draftAnswerPrompt({ question: request.question, resumeText: await resumeTextFor(request), job: request.job, maxLength: request.maxLength });
}

export const aiHandlers = {
  'ai.draftAnswer': async (request) => {
    const settings = await db.getSettings();
    const client = clientFor(settings.ai);
    if (!client) throw new AiError('model', 'No local model is set up. Use “Copy for Claude” instead, or set one up in SmartSubmit’s AI settings.');
    running?.abort();
    const controller = new AbortController();
    running = controller;
    try {
      const input = { question: request.question, resumeText: await resumeTextFor(request), job: request.job, maxLength: request.maxLength };
      return await keepAwake(() => runDraft(client, input, { signal: controller.signal }));
    } finally {
      if (running === controller) running = null;
    }
  },
  'ai.draftPrompt': async (request) => handoffText(await promptFor(request)),

  'tailor.prepare': async ({ resume: ref, job, strength }) => {
    const resume = await resumeToTailor(ref);
    const plan = planTailor(resume, job, strength);
    const client = clientFor((await db.getSettings()).ai);
    return {
      resumeId: resume.id,
      resumeName: resume.name,
      request: handoffText(plan.prompt),
      before: plan.before.score,
      matched: plan.before.matched.map((k) => k.name),
      missing: plan.before.missing.map((k) => k.name),
      model: client?.model || null,
    };
  },
  'tailor.run': async ({ resume: ref, job, strength }) => {
    const settings = await db.getSettings();
    const client = clientFor(settings.ai);
    if (!client) throw new AiError('model', 'No model is set up on this computer. Use Claude instead, or set one up on SmartSubmit’s AI page.');
    const resume = await resumeToTailor(ref);
    const plan = planTailor(resume, job, strength);
    running?.abort();
    const controller = new AbortController();
    running = controller;
    try {
      const reply = await keepAwake(async () => readTailorReply(await client.chat({ prompt: plan.prompt, schema: jsonSchema(TailorSchema), signal: controller.signal })));
      return { ...judgeTailor(plan, reply), resumeId: resume.id, via: settings.ai.provider === 'ollama' ? ('ollama' as const) : ('openai-compat' as const) };
    } finally {
      if (running === controller) running = null;
    }
  },
  'tailor.read': async ({ resume: ref, job, strength, reply }) => {
    const resume = await resumeToTailor(ref);
    const plan = planTailor(resume, job, strength);
    return { ...judgeTailor(plan, readTailorReply(reply)), resumeId: resume.id, via: 'claude-handoff' as const };
  },
  'tailor.save': async ({ jobId, result }) => {
    const resume = await db.get('resumes', result.resumeId);
    if (!resume) throw new Error('The resume this was tailored from is gone.');
    // Checked against the original once more: only what it supports is kept.
    const original = resume.doc ?? parseResumeText(resume.text);
    const guard = guardTailored(original, resumeText(original, resume.text), result.doc, { changes: result.changes, gaps: [] });
    const record: TailoredResume = {
      id: newId(),
      resumeId: resume.id,
      jobId,
      doc: guard.doc,
      changes: guard.changes,
      gaps: result.gaps,
      via: result.via,
      createdAt: Date.now(),
    };
    const job = await db.get('jobs', jobId);
    await db.mutate([
      { op: 'put', collection: 'tailored', id: record.id, data: record },
      ...(job ? [{ op: 'put' as const, collection: 'jobs' as const, id: jobId, data: { ...job, resumeRef: { kind: 'tailored' as const, id: record.id } } }] : []),
    ]);
    return record;
  },
  'ai.cancel': () => {
    running?.abort();
    running = null;
  },
} satisfies Partial<Handlers>;
