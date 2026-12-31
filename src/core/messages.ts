/**
 * Typed request/response messaging between the background script and every
 * other context (dashboard, popup, content scripts).
 *
 * Content scripts never read storage directly. They ask the background for
 * exactly what they need, and no handler ever returns a secret (sync session,
 * encryption key, or an AI service's API key).
 */
import { browser } from 'wxt/browser';
import type { JobForPrompt } from './ai/prompts';
import type { TailorJob, TailorOutcome } from './ai/tailor';
import type { EmailMessage } from './jobs/email';
import type { Referrer } from './autofill/values';
import type { JobCapture } from './jobs/extract';
import type { MatchReport } from './jobs/keywords';
import type { ResumeRating } from './resume/rating';
import type { SiteId } from './sites';
import type { Mutation } from './storage/db';
import type {
  Feed,
  FeedsMeta,
  Job,
  JobStatus,
  Profile,
  ReferralStatus,
  ResumeDoc,
  RichBlock,
  SavedAnswer,
  Settings,
  TailoredResume,
} from './types';

/** What a content script needs in order to fill a form. */
export interface Snapshot {
  profile: Profile;
  answers: SavedAnswer[];
  resumes: ResumeSummary[];
  settings: {
    autofill: Settings['autofill'];
    panel: Settings['panel'];
    aiReady: boolean;
    aiProvider: Settings['ai']['provider'];
  };
  onboarded: boolean;
}

export interface ResumeSummary {
  id: string;
  name: string;
  isDefault: boolean;
  /** True when the structured form exists, so it can be tailored. */
  structured: boolean;
}

/** What a tab's content script reports about its page. */
export interface PageStatus {
  site: SiteId;
  hasForm: boolean;
  fieldCount: number;
  /** Whether the reply came from the top frame rather than an embedded one. */
  top: boolean;
}

export interface NewAnswer {
  question: string;
  kind: SavedAnswer['kind'];
  answer: string | string[];
  options: string[];
}

export interface FilePayload {
  name: string;
  mime: string;
  base64: string;
}

export interface DraftRequest {
  question: string;
  job: JobForPrompt | null;
  /** The resume to draw on; the default one when null. */
  resume: ResumeRef | null;
  maxLength: number | null;
}

export interface SyncStatus {
  /** A sync server is set, in settings or built in. */
  configured: boolean;
  state: 'signedOut' | 'confirming' | 'ready';
  /** The account's email, or the one last used on this browser. */
  email: string;
  lastSyncAt: number | null;
  syncing: boolean;
  /** Local changes not sent yet. */
  pending: number;
  /** Why the last sync failed, or why sync stopped. */
  error: string;
  /** This browser still holds the account's key, so a password reset here keeps the cloud copy. */
  holdsKey: boolean;
  /** What the account held after the last sync, as the server counts it. */
  remote: { items: number; files: number; at: number } | null;
}

export type AuthResult = { ok: true; needsConfirmation?: boolean } | { ok: false; error: string };

/** The email open in a tab, read when the person asked from the toolbar popup. */
export interface EmailFound {
  message: EmailMessage;
  /** The mail site's message view, or text the person selected. */
  source: 'mail' | 'selection';
}

/** Every message the background understands: request payload → response. */
export interface Protocol {
  'db.mutate': [{ mutations: Mutation[] }, void];
  snapshot: [void, Snapshot];
  'tab.open': [{ url: string }, void];
  'dashboard.open': [{ route?: string }, void];

  /** Remember answers the user gave on a form. Returns the stored records. */
  'answers.save': [{ items: NewAnswer[]; host: string }, SavedAnswer[]];
  /** Note that saved answers were used, for the "times used" count. */
  'answers.used': [{ ids: string[] }, void];
  'panel.hideHost': [{ host: string }, void];
  /**
   * The application-account email and password, for a sign-in or create-account
   * page. Only answered for the application systems that have such accounts.
   */
  'account.credentials': [void, { email: string; password: string } | null];
  /** Ask a tab whether it holds an application form. Null if SmartSubmit is not running there. */
  'page.status': [{ tabId: number }, PageStatus | null];
  /** Open the panel in a tab (injecting SmartSubmit first if needed) and optionally autofill. */
  'page.activate': [{ tabId: number; run: boolean }, PageStatus | null];
  /**
   * Read the email open in a tab (a webmail page the person clicked the toolbar
   * button on), or the text selected there. Null when no email is open.
   */
  'email.read': [{ tabId: number }, EmailFound | null];

  /** The file to attach for a resume or a tailored version. */
  'resume.file': [{ kind: 'resume' | 'tailored'; id: string; company?: string }, FilePayload | null];
  /** The same resume as plain text, for a form that asks for it pasted in. */
  'resume.text': [{ kind: 'resume' | 'tailored'; id: string }, string | null];
  'pdf.resume': [{ doc: ResumeDoc; fileName?: string }, FilePayload];
  'pdf.job': [{ jobId: string }, FilePayload | null];

  /**
   * Record a captured posting, or refresh the record of one seen before.
   * `status` only ever moves a job forward (saved → started → applied).
   */
  'job.upsert': [{ job: JobCapture; status?: JobStatus; resume?: ResumeRef | null }, Job];
  'job.update': [{ id: string; patch: JobPatch }, Job | null];
  /** The tracked record for a posting, if there is one. Never creates one. */
  'job.find': [{ key: string }, Job | null];
  /**
   * Keyword match between a resume and a job: a tracked one (its score is
   * stored) or a posting captured on the current page and not yet tracked.
   */
  'job.match': [{ jobId?: string; blocks?: RichBlock[]; resume: ResumeRef }, JobMatch];
  'tailored.forJob': [{ jobId: string }, TailoredResume[]];
  /**
   * How many people the user knows at a company, and where their saved
   * referrals there stand. Counts only: the panel sits inside the
   * employer's page, so names stay in the dashboard.
   */
  'referrals.summary': [{ company: string }, ReferralSummary];
  /**
   * Who to name as having referred the user at a company: someone who
   * referred them, or agreed to. Asked for only when a form has a referral
   * question, whose answer is that name.
   */
  'referrals.referrer': [{ company: string }, Referrer | null];

  /** Follow a job list on GitHub: "owner/name" or a link. Reads it once, as the baseline. */
  'feeds.add': [{ input: string }, Feed];
  /** Check one list, or all of them, now. */
  'feeds.check': [{ id?: string }, FeedsMeta];
  /**
   * Show any reminders about applications that are due now, or as of `now`
   * (for tests). Resolves to how many were shown.
   */
  'reminders.check': [{ now?: number } | void, number];
  /** The person has looked: nothing is waiting any more. */
  'feeds.seen': [void, void];
  /** Track a posting from a list as an application. */
  'feeds.track': [{ feedId: string; key: string }, Job];

  /**
   * Draft an answer to an application question with the model that is set up. Tailoring
   * and resume reading run in the dashboard instead, where a long generation
   * is not cut short by the background script's lifetime.
   */
  'ai.draftAnswer': [DraftRequest, string];
  /** The same request as one message to paste into claude.ai. */
  'ai.draftPrompt': [DraftRequest, string];
  'ai.cancel': [void, void];

  /** What tailoring would work from, and the request to paste into Claude. */
  'tailor.prepare': [TailorRequest, TailorPreview];
  /** Tailor with the model that is set up. */
  'tailor.run': [TailorRequest, TailorResult];
  /** Add the confirmed keywords to the skills and change nothing else. No AI. */
  'tailor.add': [TailorRequest, TailorResult];
  /** Read a reply copied from Claude. */
  'tailor.read': [TailorRequest & { reply: string }, TailorResult];
  /** Keep a tailored version for a job, and attach it to that application. Checked again first. */
  'tailor.save': [{ jobId: string; result: TailorResult }, TailoredResume];

  'sync.status': [void, SyncStatus];
  'sync.now': [void, SyncStatus];
  'auth.signUp': [{ email: string; password: string }, AuthResult];
  'auth.signIn': [{ email: string; password: string }, AuthResult];
  /**
   * Finish a sign-up. `proof` is what the email carried: its link, the address
   * of the page the link opened, or a code. Empty once the link has been opened.
   */
  'auth.confirm': [{ proof: string }, AuthResult];
  'auth.cancelSignUp': [void, AuthResult];
  'auth.signOut': [void, AuthResult];
  'auth.changePassword': [{ current: string; next: string }, AuthResult];
  'auth.requestReset': [{ email: string }, AuthResult];
  'auth.completeReset': [{ email: string; proof: string; password: string }, AuthResult];
  'auth.deleteAccount': [{ password: string }, AuthResult];
}

/** Tailor a resume (or the one a tailored version came from) to a posting. */
export interface TailorRequest {
  resume: ResumeRef;
  job: TailorJob;
  strength: TailorStrength;
  /** Keywords the resume is missing that the person says they have, to add as skills. */
  add?: string[];
}

/** How a resume does against a posting, and SmartSubmit's rating of it for that job. */
export interface JobMatch extends MatchReport {
  rating: ResumeRating | null;
}

export interface TailorPreview {
  resumeId: string;
  resumeName: string;
  /** The whole request, to paste into Claude. */
  request: string;
  /** Keyword match with the posting now, 0–100, and the keywords either way. */
  before: number;
  matched: string[];
  missing: string[];
  /** Of the missing ones, those that can be added as skills, and those the person's profile already lists. */
  addable: string[];
  inProfile: string[];
  /** The model that is set up, if any, and the online service it runs on (null when it runs on this computer). */
  model: string | null;
  online: string | null;
}

export interface TailorResult extends TailorOutcome {
  resumeId: string;
  via: TailoredResume['via'];
}

export interface ReferralSummary {
  /** Connections who work at the company. */
  people: number;
  /** Saved referrals at the company. */
  saved: number;
  /** The furthest along of those: someone who referred you beats someone asked. */
  best: ReferralStatus | null;
}

export type TailorStrength = 'light' | 'balanced' | 'strong';

export type ResumeRef = NonNullable<Job['resumeRef']>;

/**
 * The parts of a tracked job the user can change. `reached` is merged into
 * the job's: the day a step happened, or 0 for not known. `endedAt` is the
 * day it ended, for a job that has (0 for not known).
 */
export type JobPatch = Partial<Pick<Job, 'status' | 'appliedAt' | 'notes' | 'title' | 'company' | 'location' | 'resumeRef' | 'reached' | 'endedAt'>>;

export type MessageType = keyof Protocol;
type Req<K extends MessageType> = Protocol[K][0];
type Res<K extends MessageType> = Protocol[K][1];

interface Envelope {
  __smartsubmit: true;
  type: MessageType;
  payload: unknown;
}

type Reply = { ok: true; data: unknown } | { ok: false; error: string };

/** Send a request to the background script and wait for its answer. */
export async function send<K extends MessageType>(
  type: K,
  ...args: Req<K> extends void ? [] | [Req<K>] : [Req<K>]
): Promise<Res<K>> {
  const envelope: Envelope = { __smartsubmit: true, type, payload: args[0] };
  const reply = (await browser.runtime.sendMessage(envelope)) as Reply | undefined;
  if (!reply) throw new Error('SmartSubmit is restarting. Please try again.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.data as Res<K>;
}

/**
 * Requests only extension pages (dashboard, popup) may make. A content script
 * runs inside a web page's process, so it is given the narrow requests it
 * needs and nothing that rewrites the store or touches the sync account.
 */
const PAGE_ONLY: ReadonlySet<MessageType> = new Set<MessageType>([
  'db.mutate',
  'email.read',
  'feeds.add',
  'feeds.check',
  'feeds.seen',
  'feeds.track',
  'reminders.check',
  'sync.status',
  'auth.cancelSignUp',
  'auth.signUp',
  'auth.signIn',
  'auth.confirm',
  'auth.signOut',
  'auth.changePassword',
  'auth.requestReset',
  'auth.completeReset',
  'auth.deleteAccount',
  'sync.now',
]);

export type Handlers = {
  [K in MessageType]: (payload: Req<K>, sender: { tabId?: number; url?: string }) => Promise<Res<K>> | Res<K>;
};

/** Register the background's handlers. Call once, at the top level. */
export function serve(handlers: Partial<Handlers>): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const envelope = message as Partial<Envelope> | null;
    if (!envelope || envelope.__smartsubmit !== true || typeof envelope.type !== 'string') return undefined;
    const handler = handlers[envelope.type] as
      | ((payload: unknown, sender: { tabId?: number; url?: string }) => unknown)
      | undefined;
    if (!handler) {
      sendResponse({ ok: false, error: `Unknown request: ${envelope.type}` } satisfies Reply);
      return undefined;
    }
    const fromExtensionPage = (sender.url ?? '').startsWith(browser.runtime.getURL(''));
    if (PAGE_ONLY.has(envelope.type) && !fromExtensionPage) {
      sendResponse({ ok: false, error: 'This request is only available from the SmartSubmit dashboard.' } satisfies Reply);
      return undefined;
    }
    Promise.resolve()
      .then(() => handler(envelope.payload, { tabId: sender.tab?.id, url: sender.url }))
      .then(
        (data) => sendResponse({ ok: true, data } satisfies Reply),
        (error: unknown) =>
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          } satisfies Reply),
      );
    // Keep the channel open for the asynchronous reply.
    return true;
  });
}

/** Messages the background sends to a tab's content script. */
export type TabCommand = { __smartsubmit: true; command: 'toggle-panel' | 'autofill' | 'ping' };
