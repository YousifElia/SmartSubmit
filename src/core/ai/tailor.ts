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
import { addSkills } from '../resume/addSkills';
import { parseResumeText } from '../resume/heuristics';
import { rateResume } from '../resume/rating';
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
  /** The missing keywords the person says they have. */
  confirmed: string[];
  prompt: Prompt;
}

/** The missing keywords that can be listed as skills. Soft skills are shown in what you did, not listed. */
export const addable = (missing: Keyword[]): Keyword[] => missing.filter((k) => k.kind === 'hard');

export function planTailor(resume: Pick<Resume, 'doc' | 'text'>, job: TailorJob, strength: TailorStrength, add: string[] = []): TailorPlan {
  const original = resume.doc ?? parseResumeText(resume.text);
  const originalText = resumeText(original, resume.text);
  const keywords = jobKeywords(job.blocks);
  const before = matchResume(keywords, originalText);
  // Only what this posting asks for and the resume lacks can be confirmed.
  const confirmed = addable(before.missing).map((k) => k.name).filter((name) => add.includes(name));
  const prompt = tailorPrompt({
    resume: original,
    job: { title: job.title, company: job.company, location: job.location, description: job.description },
    strength,
    keywords: {
      matched: before.matched.map((k) => k.name),
      missing: before.missing.map((k) => k.name),
      confirmed,
      wording: wordingToMatch(before.matched, job.description, originalText),
    },
  });
  return { original, originalText, keywords, before, confirmed, prompt };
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
  /** Missing keywords the person said they have, which were added as skills. */
  confirmed: string[];
  /** SmartSubmit's rating for this job, before and after. */
  rating: { before: number; after: number };
}

/** Check a reply against the original and measure what it changed. */
export function judgeTailor(plan: TailorPlan, reply: TailorReply): TailorOutcome {
  const guard = guardTailored(plan.original, plan.originalText, reply.doc, reply, plan.confirmed);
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
    confirmed: plan.confirmed,
    rating: { before: rateResume(plan.original, plan.before).score, after: rateResume(guard.doc, after).score },
  };
}

/** Add the confirmed keywords to the skills and change nothing else. Needs no AI. */
export function addKeywordsOnly(plan: TailorPlan): TailorReply {
  const { doc, added } = addSkills(plan.original, plan.confirmed);
  const groups = new Map<string, string[]>();
  for (const { skill, category } of added) groups.set(category, [...(groups.get(category) ?? []), skill]);
  return {
    doc,
    changes: [...groups].map(([category, skills]) => ({
      section: category ? `Skills: ${category}` : 'Skills',
      before: '',
      after: `Added ${skills.join(', ')}`,
      reason: 'The posting asks for it, and you said you have it',
    })),
    gaps: [],
  };
}
