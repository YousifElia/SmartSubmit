import { browser } from 'wxt/browser';
import type { FilePayload, Handlers, JobMatch, JobPatch, ResumeRef } from '@/core/messages';
import type { JobCapture } from '@/core/jobs/extract';
import { jobKeywords, matchResume, resumeText } from '@/core/jobs/keywords';
import { jobFileName, renderJobPdf } from '@/core/pdf/jobTemplate';
import * as db from '@/core/storage/db';
import { isClosed, RANK, rankOf, STAGES, withStatus } from '@/core/jobs/status';
import { looksStructured, parseResumeText } from '@/core/resume/heuristics';
import { rateResume } from '@/core/resume/rating';
import type { Job, JobStatus, Rec, ResumeDoc, RichBlock } from '@/core/types';
import { bytesToBase64 } from '@/core/util/base64';
import { deepEqual } from '@/core/util/equal';
import { newId } from '@/core/util/id';
import { loadFonts } from './fonts';

// Reading every job to find one gets slow with hundreds tracked (each holds
// its description), so the background keeps which id has which key: read once,
// then kept current as jobs change, whoever changes them (a page, sync).
const JOB_PREFIX = 'r/jobs/';
let ids: Map<string, string> | null = null;
let reading: Promise<Map<string, string>> | null = null;
let changes = 0;

function onJobsChanged(changed: Record<string, { newValue?: unknown }>, area: string): void {
  if (area !== 'local') return;
  for (const [storageKey, change] of Object.entries(changed)) {
    if (!storageKey.startsWith(JOB_PREFIX)) continue;
    changes++;
    if (!ids) continue;
    const id = storageKey.slice(JOB_PREFIX.length);
    for (const [key, at] of ids) if (at === id) ids.delete(key);
    const rec = change.newValue as Rec<Job> | undefined;
    if (rec && !rec.deleted && rec.data?.key) ids.set(rec.data.key, id);
  }
}

async function jobIds(): Promise<Map<string, string>> {
  if (!browser.storage.onChanged.hasListener(onJobsChanged)) {
    browser.storage.onChanged.addListener(onJobsChanged);
    ids = null;
  }
  if (ids) return ids;
  reading ??= (async () => {
    const before = changes;
    const map = new Map<string, string>();
    try {
      for (const r of await db.list('jobs')) map.set(r.data.key, r.id);
      // Keep it only if no job changed while it was being read.
      if (changes === before) ids = map;
      return map;
    } finally {
      reading = null;
    }
  })();
  return reading;
}

export async function findJobByKey(key: string): Promise<Job | null> {
  const id = (await jobIds()).get(key);
  const job = id ? await db.get('jobs', id) : null;
  return job?.key === key ? job : null;
}

// One at a time: two saves of the same posting close together (a page and a
// list, or a fill and its submit) make one job, not two.
let upserting: Promise<unknown> = Promise.resolve();

export function upsertJob(capture: JobCapture, status?: JobStatus, resume?: ResumeRef | null): Promise<Job> {
  const next = upserting.then(() => upsertNow(capture, status, resume));
  upserting = next.catch(() => undefined);
  return next;
}

async function upsertNow(capture: JobCapture, status?: JobStatus, resume?: ResumeRef | null): Promise<Job> {
  const existing = await findJobByKey(capture.key);
  const now = Date.now();
  let job: Job = existing
    ? {
        ...existing,
        url: existing.url || capture.url,
        // What the user corrected in the tracker wins over what a page says.
        title: existing.title || capture.title,
        company: existing.company || capture.company,
        location: existing.location || capture.location,
        // Keep the fullest description seen: a page can load without it.
        ...(capture.description.length > existing.description.length ? { description: capture.description, blocks: capture.blocks } : {}),
      }
    : {
        id: newId(),
        key: capture.key,
        site: capture.site,
        url: capture.url,
        title: capture.title,
        company: capture.company,
        location: capture.location,
        description: capture.description,
        blocks: capture.blocks,
        capturedAt: now,
        status: 'saved',
        appliedAt: null,
        resumeRef: null,
        notes: '',
        score: null,
      };
  // A page only ever moves an application forward, and never past an ending.
  if (status && rankOf(status) > rankOf(job.status) && rankOf(job.status) < RANK.accepted) {
    job = withStatus(job, status, now);
    if (rankOf(status) >= RANK.applied && !job.appliedAt) job.appliedAt = now;
  }
  if (resume) job.resumeRef = resume;
  if (!existing || !deepEqual(existing, job)) {
    await db.put('jobs', job.id, job);
    // Known at once, rather than when the browser reports the change.
    ids?.set(job.key, job.id);
  }
  return job;
}

/** Only the steps there are, each with a time or 0 for not known. */
function stepDates(reached: NonNullable<JobPatch['reached']>): NonNullable<Job['reached']> {
  const clean: NonNullable<Job['reached']> = {};
  for (const stage of STAGES) {
    const at = reached[stage];
    if (typeof at === 'number' && Number.isFinite(at) && at >= 0) clean[stage] = at;
  }
  return clean;
}

export async function updateJob(id: string, patch: JobPatch): Promise<Job | null> {
  const job = await db.get('jobs', id);
  if (!job) return null;
  const now = Date.now();
  const { status, reached, endedAt, ...rest } = patch;
  // A new status also notes the step it reaches (see `withStatus`).
  let next: Job = status && status !== job.status ? { ...withStatus(job, status, now), ...rest } : { ...job, ...rest };
  // The days the user gave for steps go over the ones noted.
  if (reached) next = { ...next, reached: { ...next.reached, ...stepDates(reached) } };
  // And the day it ended, for one that has.
  if (typeof endedAt === 'number' && Number.isFinite(endedAt) && endedAt >= 0 && isClosed(next.status)) next = { ...next, endedAt };
  // Moving to "applied" or beyond stamps the date, unless the user set one.
  if (status && rankOf(status) >= RANK.applied && !next.appliedAt && patch.appliedAt === undefined) next.appliedAt = now;
  if (status && rankOf(status) < RANK.applied && patch.appliedAt === undefined) next.appliedAt = null;
  await db.put('jobs', id, next);
  return next;
}

/** Whichever resume a reference points at: its text, and its sections. */
async function resumeOf(ref: ResumeRef): Promise<{ text: string; doc: ResumeDoc } | null> {
  if (ref.kind === 'tailored') {
    const tailored = await db.get('tailored', ref.id);
    return tailored ? { text: resumeText(tailored.doc, ''), doc: tailored.doc } : null;
  }
  const resume = await db.get('resumes', ref.id);
  return resume ? { text: resumeText(resume.doc, resume.text), doc: resume.doc ?? parseResumeText(resume.text) } : null;
}

export async function matchJob(input: { jobId?: string; blocks?: RichBlock[]; resume: ResumeRef }): Promise<JobMatch> {
  const job = input.jobId ? await db.get('jobs', input.jobId) : null;
  if (input.jobId && !job) throw new Error('That job is no longer tracked.');
  const blocks = job?.blocks ?? input.blocks ?? [];
  const resume = await resumeOf(input.resume);
  if (!resume) throw new Error('That resume no longer exists.');
  const report = matchResume(jobKeywords(blocks), resume.text);
  if (job && job.score !== report.score) await db.put('jobs', job.id, { ...job, score: report.score });
  // Rated only when its sections could be read: a rating of nothing would mislead.
  return { ...report, rating: looksStructured(resume.doc) ? rateResume(resume.doc, report) : null };
}

export async function jobPdf(jobId: string): Promise<FilePayload | null> {
  const job = await db.get('jobs', jobId);
  if (!job) return null;
  const [fonts, settings] = await Promise.all([loadFonts(), db.getSettings()]);
  const bytes = await renderJobPdf(job, { fonts, pageSize: settings.pdf.pageSize });
  return { name: jobFileName(job.company, job.title), mime: 'application/pdf', base64: bytesToBase64(bytes) };
}

export const jobHandlers = {
  'job.upsert': ({ job, status, resume }) => upsertJob(job, status, resume),
  'job.update': ({ id, patch }) => updateJob(id, patch),
  'job.find': ({ key }) => findJobByKey(key),
  'job.match': (input) => matchJob(input),
  'pdf.job': ({ jobId }) => jobPdf(jobId),
  'tailored.forJob': async ({ jobId }) => (await db.list('tailored')).map((r) => r.data).filter((t) => t.jobId === jobId),
} satisfies Partial<Handlers>;
