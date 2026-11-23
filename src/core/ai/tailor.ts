/**
 * Tailoring one resume to one job, start to finish, wherever it runs (the
 * panel, through the background, or the dashboard): what to ask the model,
 * and what to make of its reply.
 *
 * The request carries the posting's keywords, split into those the resume
 * shows and those it doesn't, and the skills the resume names differently.
 * The reply is checked against the original resume (see guard.ts) and
 * measured against the same keywords, so the person sees what it gained.
 */
import { jobKeywords, matchResume, resumeText, wordingToMatch, type Keyword, type MatchReport } from '../jobs/keywords';
import type { TailorStrength } from '../messages';
import { parseResumeText } from '../resume/heuristics';
import type { Resume, ResumeDoc, RichBlock, TailorChange } from '../types';
import { guardTailored } from './guard';
import { tailorPrompt, type Prompt } from './prompts';
import type { TailorReply } from './schema';

/** The posting, as captured from the page or tracked. */
export interface TailorJob {
  title: string;
  company: string;
  location: string;
  description: string;
  blocks: RichBlock[];
}

export interface TailorPlan {
  original: ResumeDoc;
  originalText: string;
  keywords: Keyword[];
  before: MatchReport;
  prompt: Prompt;
}

export function planTailor(resume: Pick<Resume, 'doc' | 'text'>, job: TailorJob, strength: TailorStrength): TailorPlan {
  const original = resume.doc ?? parseResumeText(resume.text);
  const originalText = resumeText(original, resume.text);
  const keywords = jobKeywords(job.blocks);
  const before = matchResume(keywords, originalText);
  const prompt = tailorPrompt({
    resume: original,
    job: { title: job.title, company: job.company, location: job.location, description: job.description },
    strength,
    keywords: {
      matched: before.matched.map((k) => k.name),
      missing: before.missing.map((k) => k.name),
      wording: wordingToMatch(before.matched, job.description, originalText),
    },
  });
  return { original, originalText, keywords, before, prompt };
}

export interface TailorOutcome {
  /** The tailored resume, already checked against the original. */
  doc: ResumeDoc;
  changes: TailorChange[];
  /** What the posting asks for that the resume doesn't show: listed, never added. */
  gaps: string[];
  /** Taken out because the original doesn't have them. */
  removed: string[];
  /** Put back to the original's wording. */
  restored: string[];
  /** Keyword match with the posting, 0–100, before and after. */
  before: number;
  after: number;
  /** Keywords the tailored resume names that the original didn't, and the reverse. */
  gained: string[];
  lost: string[];
}

/** Check a reply against the original and measure what it changed. */
export function judgeTailor(plan: TailorPlan, reply: TailorReply): TailorOutcome {
  const guard = guardTailored(plan.original, plan.originalText, reply.doc, reply);
  const after = matchResume(plan.keywords, resumeText(guard.doc, ''));
  const had = new Set(plan.before.matched.map((k) => k.name));
  const has = new Set(after.matched.map((k) => k.name));
  // What the resume doesn't show, before or after (a keyword tailoring dropped
  // is a loss, not a gap): the posting's hard skills first, then the model's
  // own list, without repeats.
  const missingBefore = new Set(plan.before.missing.map((k) => k.name));
  const stillMissing = after.missing.filter((k) => k.kind === 'hard' && missingBefore.has(k.name)).map((k) => k.name);
  const seen = new Set<string>();
  const gaps = [...stillMissing, ...guard.gaps].filter((gap) => {
    const key = gap.toLowerCase();
    if (seen.has(key) || [...seen].some((s) => key.includes(s))) return false;
    seen.add(key);
    return true;
  });
  return {
    doc: guard.doc,
    changes: guard.changes,
    gaps,
    removed: guard.removed,
    restored: guard.restored,
    before: plan.before.score,
    after: after.score,
    gained: after.matched.filter((k) => !had.has(k.name)).map((k) => k.name),
    lost: plan.before.matched.filter((k) => !has.has(k.name)).map((k) => k.name),
  };
}
