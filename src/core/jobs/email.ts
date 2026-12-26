/**
 * Status updates from email.
 *
 * Given one email the person chose (the message open in their webmail, or
 * text they pasted), this works out what it says (a rejection, an online
 * assessment, a recruiter screen, an interview, an offer, or that the
 * application arrived), which tracked application it's about, and the change
 * to make, with the day it happened or is booked for. It runs on the person's
 * computer, nothing of the email is kept, and nothing changes until they
 * confirm.
 *
 * English only. Recruiters' usual phrases are matched, and the sentence that
 * decided it is shown with the suggestion, so a wrong reading is easy to spot.
 */
import type { JobPatch } from '../messages';
import { normalizeCompany } from '../referrals/match';
import type { Job, JobStage, JobStatus } from '../types';
import { isClosed, isStage, RANK, rankOf, reachedOf, ROUNDS, statusLabel } from './status';

export interface EmailMessage {
  subject: string;
  fromName: string;
  fromAddress: string;
  /** When it was sent, or null when that isn't known. */
  sentAt: number | null;
  /** The message itself, without the earlier emails it quotes. */
  body: string;
}

export type EmailKind = 'rejection' | 'offer' | 'interview' | 'screen' | 'oa' | 'received' | 'unknown';

export interface EmailReading {
  kind: EmailKind;
  /** The sentence that says so, as written. Empty when nothing did. */
  evidence: string;
  /** For an interview: the round it names (2 for "second round"), "next" for a later one, or null. */
  round: number | 'next' | null;
  /** For an interview: it invites to one, rather than confirming, moving or reminding about a booking. */
  invites: boolean;
  /** The day (and time) it books the step for, when it names exactly one that's coming up. */
  scheduledAt: number | null;
  /** Whether that includes a time of day (otherwise it's noon). */
  hasTime: boolean;
}

export const KIND_LABELS: Record<EmailKind, string> = {
  rejection: 'A rejection',
  offer: 'An offer',
  interview: 'An interview',
  screen: 'A recruiter screen',
  oa: 'An online assessment',
  received: 'Your application arrived',
  unknown: 'Not sure what this says',
};

const DAY = 86_400_000;

// ───────────────────────────── Reading the text ─────────────────────────────

/** One line per paragraph: emails wrap lines at 76 characters, sentences don't. */
function flatten(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\n[ \t]*\n\s*/g, '\u2029')
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\u2029/g, '\n')
    .trim();
}

/** Where earlier emails start, in a reply or a forward. */
const QUOTED = /^\s*(?:On\s.{5,160}\swrote:|-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}|_{8,}|>)/im;

/** The message without the emails it quotes. */
export function withoutQuotes(body: string): string {
  const lines = body.replace(/\r/g, '').split('\n');
  // Past the first lines: a forward's own header block comes first.
  for (let i = 1; i < lines.length; i++) {
    if (QUOTED.test(lines[i]!)) return lines.slice(0, i).join('\n').trim();
    // An Outlook reply: a From line, then Sent or Date.
    if (/^\s*From:\s/i.test(lines[i]!) && /^\s*(?:Sent|Date):\s/i.test(lines[i + 1] ?? '')) return lines.slice(0, i).join('\n').trim();
  }
  return body.trim();
}

/** The sentence around a match, trimmed to a readable length. */
function sentenceAt(text: string, index: number, length: number): string {
  let start = index;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1]!)) start--;
  let end = index + length;
  while (end < text.length && !/[.!?\n]/.test(text[end]!)) end++;
  if (end < text.length && /[.!?]/.test(text[end]!)) end++;
  let sentence = text.slice(start, end).trim();
  if (sentence.length > 220) {
    const at = index - start;
    const from = Math.max(0, at - 90);
    sentence = `${from > 0 ? '…' : ''}${sentence.slice(from, at + length + 90).trim()}${at + length + 90 < sentence.length ? '…' : ''}`;
  }
  return sentence;
}

interface Hit {
  index: number;
  length: number;
}

/** A step or ending the email only talks about: "if you're selected for an interview". */
const HYPOTHETICAL: RegExp[] = [
  /\b(?:if|should|once|when|in the event)\b[^.!?\n]{0,48}\b(?:selected|shortlisted|chosen|successful|qualified|invited|advance|advanced|move forward|moving forward|progress)\b/i,
  /\bif\s+(?:there(?:'s|’s| is)\s+(?:a\s+)?(?:fit|match|interest)|your\s+(?:qualifications|experience|background|skills|profile|application)\s+(?:match|matches|align|aligns|meet|meets|fit|fits|is a))/i,
  /\b(?:only|selected)\s+(?:candidates|applicants)\b/i,
  /\bwill\s+(?:contact|reach out to|be in touch with)\s+you\s+(?:if|should|when|once)\b/i,
  /\bif\s+your\s+[^.!?\n]{0,40}?\b(?:match|matches|align|aligns|meet|meets|fit|fits|are a|is a)\b/i,
  /\b(?:may|might|could|can)\s+(?:include|involve|consist)\b/i,
  // Advice, not news: "how to prepare for a technical interview".
  /\b(?:how to|tips (?:for|on|to)|interview tips|guide to)\b/i,
];

function firstHit(text: string, patterns: RegExp[], skip?: (hit: Hit) => boolean): Hit | null {
  let best: Hit | null = null;
  for (const pattern of patterns) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const hit = { index: m.index, length: m[0].length };
      if (skip?.(hit)) continue;
      if (!best || hit.index < best.index) best = hit;
      break;
    }
  }
  return best;
}

// The phrases, strongest first within each. Each is a whole phrase, not a
// word: "unfortunately" alone also starts "the interviewer is unavailable".
const REJECTION: RegExp[] = [
  /\b(?:decided|chosen|elected|opted|made the (?:difficult )?decision)\s+(?:not\s+to|to\s+not)\s+(?:move|proceed|advance|continue|pursue|progress|go)\b/i,
  /\b(?:decided|chosen|elected|opted)\s+to\s+(?:move|go|proceed|continue)\s+(?:forward\s+)?with\s+(?:other|another|a different|different|more qualified)\b/i,
  /\b(?:move|moving|go|going|proceed|proceeding)\s+forward\s+with\s+(?:other|another|a different|different|more qualified|candidates whose)\b/i,
  /\b(?:not|won't|will not|unable to|cannot|can't|are not able to|not be able to)\s+(?:be\s+)?(?:moving|move|proceeding|proceed|progressing|progress|advancing|advance|continuing|continue)\s+(?:forward\s+)?(?:(?:with\s+)?(?:your|you)\b|further|to\s+the\s+next|in\s+the\s+process|at\s+this\s+time)/i,
  /\b(?:not|won't|will not|unable to|cannot|can't)\s+be\s+(?:moving|proceeding|progressing|advancing)\s+forward\s*[.!,;]/i,
  /\b(?:not|unable to|won't|will not|cannot|can't)\s+(?:be\s+able\s+to\s+)?(?:move|advance|progress)\s+your\s+(?:application|candidacy|profile)\s+(?:forward|further)/i,
  /\b(?:close|closed|cancel(?:l)?ed|cancel)\s+(?:the|this)\s+(?:position|role|opening|requisition|req|search)\b/i,
  /\b(?:have|has)\s+not\s+been\s+(?:selected|shortlisted|chosen|successful)\b/i,
  /\b(?:were|was|are)\s+not\s+(?:selected|shortlisted|chosen|successful)\b/i,
  /\bregret\s+to\s+(?:inform|tell|advise|let)\b/i,
  /\b(?:unable|not able|won't be able|will not be able|cannot|can't|not in a position)\s+to\s+(?:offer|extend|make)\s+(?:you\s+)?(?:an?\s+|the\s+)?(?:offer|position|role|interview)/i,
  /\b(?:position|role|job|opening|requisition|vacancy)\s+(?:has\s+been|was|is\s+now|is)\s+(?:filled|closed|cancelled|canceled|put on hold|no longer available)\b/i,
  /\b(?:filled|closed)\s+(?:the|this)\s+(?:position|role|opening)\b/i,
  /\b(?:pursue|pursuing|go with|going with|gone with|selected|chosen|hired)\s+(?:an?\s+|other\s+|another\s+)(?:other\s+)?(?:candidates?|applicants?)\b/i,
  /\bno\s+longer\s+(?:being\s+)?(?:under\s+)?consider(?:ed|ing|ation)\b/i,
  /\b(?:decided|chosen|elected|opted|going|will)\s+(?:to\s+)?(?:pursue|move forward with|proceed with|go with)\s+(?:other\s+|another\s+|a\s+different\s+)?(?:candidates?|applicants?)\s+(?:whose|who|that|with)\b/i,
  /\b(?:your|the)\s+application\s+(?:was|has been|is)\s+(?:unsuccessful|declined|rejected|not successful)\b/i,
  /\b(?:been|were|was)\s+unsuccessful\b/i,
  /\bin\s+a\s+different\s+direction\b/i,
  /\b(?:will\s+not|won't)\s+be\s+(?:offering|extending|inviting|scheduling|progressing)\b/i,
];

const OFFER: RegExp[] = [
  /\b(?:pleased|happy|excited|delighted|thrilled|glad)\s+to\s+(?:extend|offer|make|present)\s+(?:you\s+)?(?:with\s+)?(?:an?\s+|the\s+|our\s+|your\s+)?(?:formal\s+|written\s+|verbal\s+|official\s+|conditional\s+)?(?:job\s+|internship\s+|co-?op\s+|employment\s+)?offer\b/i,
  /\b(?:pleased|happy|excited|delighted|thrilled|glad)\s+to\s+offer\s+you\s+(?:the|a|an)\s+(?:position|role|job|internship)\b/i,
  /\boffer\s+(?:letter|of\s+employment)\b/i,
  /\bextend(?:ing)?\s+(?:you\s+)?(?:an?\s+|the\s+)?(?:formal\s+|verbal\s+|written\s+)?offer\b/i,
  /\b(?:your|the)\s+(?:job|internship|co-?op|employment)\s+offer\b/i,
  /\bcongratulations\b[^.!?\n]{0,80}\boffer\b/i,
  /\b(?:like|love|want)\s+to\s+(?:extend|make)\s+(?:you\s+)?an?\s+(?:formal\s+|verbal\s+)?offer\b/i,
];

/** A later round, and the kinds of interview that usually come after a first. */
const ROUND_WORDS = /\b(?:(?:second|2nd|third|3rd|fourth|4th|next|final|last)\s+(?:round|interview|stage)s?|on-?site|superday|panel interview)\b/i;

const INTERVIEW: RegExp[] = [
  /\b(?:technical|on-?site|virtual on-?site|panel|final|second|2nd|third|3rd|fourth|4th|next|behaviou?ral|hiring manager|team|coding|system design|case)\s+(?:round\s+)?interviews?\b/i,
  /\b(?:second|2nd|third|3rd|fourth|4th|next|final|last)\s+round\b/i,
  /\bsuperday\b/i,
  /\binvit(?:e|ed|ing)\s+you\s+(?:to|for)\s+(?:an?\s+|the\s+)?(?:[\w-]+\s+){0,3}interviews?\b/i,
  /\b(?:schedule|reschedule|book|set\s+up|arrange|coordinate|confirm|move)\s+(?:an?\s+|your\s+|the\s+|some\s+time\s+for\s+(?:an?\s+)?)?(?:[\w-]+\s+){0,2}interviews?\b/i,
  /\binterviews?\s+(?:invitation|invite|request|confirmation|confirmed|scheduled|details|availability|slot|time)\b/i,
  /\b(?:availability|available)\s+(?:for|to)\s+(?:an?\s+|the\s+)?(?:[\w-]+\s+){0,2}interviews?\b/i,
  /\b(?:move|moving|advance|advancing|progress)\s+(?:you\s+)?(?:forward\s+)?to\s+the\s+(?:next|interview)\s+(?:round|stage|step)\b/i,
  /\byour\s+(?:upcoming\s+)?interview\s+(?:with|on|for|is|at|has|was|will)\b/i,
  /\binterview\s+with\s+(?:us|our|the)\b/i,
  /\btechnical\s+(?:phone\s+)?(?:screen(?:ing)?|call)\b/i,
  // A calendar invitation or a label: "Invitation: Interview with Acme @ Tue Jan 5", "Interview: January 5".
  /\b(?:invitation|updated invitation|reminder|confirmed|confirmation|scheduled)\s*:\s*[^\n]{0,60}?\binterview\b/i,
  /\binterview\s*[:@]\s*(?=\S)/i,
  /\b(?:karat|coderpad)\b/i,
  /\b(?:virtual\s+)?on-?site\b|\binterview\s+loop\b/i,
  /\b(?:call|chat|conversation|meeting)\s+with\s+(?:the|our|a)\s+(?:hiring|engineering)\s+manager\b/i,
];

const SCREEN: RegExp[] = [
  /\b(?:phone|recruiter|recruiting|initial|introductory|intro|preliminary|exploratory|screening|hr|talent)\s+(?:screen(?:ing)?|call|chat|conversation|interview|phone call)\b/i,
  /\bphone\s+interview\b/i,
  /\b(?:book|schedule|set\s+up|arrange|find\s+(?:a\s+)?time\s+for|hop\s+on|jump\s+on)\s+(?:a\s+|an\s+)?(?:quick\s+|brief\s+|short\s+|initial\s+|introductory\s+|intro\s+)?(?:\d+[-\s]?(?:minute|min)\s+)?(?:phone\s+|video\s+|zoom\s+|intro\s+)?(?:call|chat|conversation)\b/i,
  /\b(?:I|we)\s*(?:'|’)?(?:d| would)\s+(?:love|like)\s+to\s+(?:chat|connect|speak|talk)\b/i,
  /\b(?:quick|brief|short)\s+(?:phone\s+)?(?:call|chat)\s+(?:with\s+(?:me|our|a)\s+(?:recruit|talent)|to\s+(?:learn|discuss|talk|get to know))/i,
];

const OA: RegExp[] = [
  /\b(?:online|technical|coding|programming|skills?|cognitive|aptitude|personality|psychometric|digital|game-based|pre-employment)\s+(?:assessments?|tests?|challenges?|exercises?|evaluations?)\b/i,
  /\b(?:hackerrank|codesignal|codility|hackerearth|testgorilla|pymetrics|hirevue|mettl|harver|coderbyte|imocha|vervoe)\b/i,
  /\b(?:video|one-way|recorded|asynchronous|on-demand)\s+(?:interview|assessment)s?\b/i,
  /\btake[- ]?home\s+(?:assignment|project|challenge|exercise|test|assessment)\b/i,
  /\bassessment\s+(?:link|invitation|invite|request)\b/i,
  /\bcomplete\s+(?:the|an|this|our|a|your)\s+(?:[\w-]+\s+){0,2}assessment\b/i,
  /\bOA\b/,
];

const RECEIVED: RegExp[] = [
  /\b(?:we(?:'ve| have)?\s+)?received\s+your\s+(?:job\s+)?application\b/i,
  /\bthank(?:s| you)\s+(?:so much\s+)?for\s+(?:applying|your\s+(?:recent\s+)?application|submitting\s+your\s+application)\b/i,
  /\byour\s+application\s+(?:has\s+been|was)\s+(?:received|submitted|successfully submitted|sent)\b/i,
  /\bapplication\s+(?:received|confirmation|submitted)\b/i,
  /\bsuccessfully\s+(?:submitted|applied)\b/i,
];

/** Wording that confirms or moves a booking, rather than inviting to a new one. */
const CONFIRMING = /\b(?:confirm(?:ed|ation|ing)?|reminder|reschedul\w*|calendar invit\w*|updated?\s+(?:time|invite|invitation))\b/i;
/** Wording that invites to something new. */
const INVITING = /\b(?:invit\w*|next steps?|move (?:you )?forward|advance|pleased|excited|congratulations|like to (?:schedule|meet|set up))\b/i;

/** Mail about jobs in general, not about an application: job alerts, newsletters. */
const NEWSLETTER =
  /\b(?:job alerts?|new jobs?|jobs? (?:for you|you may|that match)|recommended (?:jobs?|for you)|is hiring|hiring now|newsletter|webinar|digest|career fair)\b/i;

/** Who's on the call says it's an interview, not a recruiter's screen. */
const INTERVIEWERS = /\b(?:hiring manager|engineering manager|technical|coding|system design|team lead|panel)\b/i;

/** What one email says, with the sentence that says it. */
export function readEmail(message: EmailMessage, now = Date.now()): EmailReading {
  const none: EmailReading = {
    kind: 'unknown',
    evidence: '',
    round: null,
    invites: false,
    scheduledAt: null,
    hasTime: false,
  };
  if (NEWSLETTER.test(message.subject)) return none;
  const text = flatten(`${message.subject}\n\n${message.body}`);
  const subjectEnd = text.indexOf('\n');
  const sentence = (hit: Hit) => sentenceAt(text, hit.index, hit.length);
  const maybe = (hit: Hit) => HYPOTHETICAL.some((re) => re.test(sentence(hit)));
  /** The sentence to show: one in the message itself, rather than the subject, when there is one. */
  const evidence = (patterns: RegExp[], hit: Hit, skip = maybe) => {
    if (subjectEnd < 0 || hit.index > subjectEnd) return sentence(hit);
    const inBody = firstHit(text, patterns, (h) => h.index <= subjectEnd || skip(h));
    return sentence(inBody ?? hit);
  };

  // How it ended, or an offer: whichever the email says first.
  const rejection = firstHit(text, REJECTION, maybe);
  const offer = firstHit(text, OFFER, maybe);
  if (rejection || offer) {
    const kind = rejection && (!offer || rejection.index <= offer.index) ? 'rejection' : 'offer';
    return {
      ...none,
      kind,
      evidence: kind === 'rejection' ? evidence(REJECTION, rejection!) : evidence(OFFER, offer!),
    };
  }

  // A step: the first one the email names is the one it's about ("complete
  // the assessment; then we'll set up interviews").
  const notScreen = (hit: Hit) =>
    maybe(hit) || /technical\s+$/i.test(text.slice(Math.max(0, hit.index - 12), hit.index)) || INTERVIEWERS.test(sentence(hit));
  let interview = firstHit(text, INTERVIEW, maybe);
  const screen = firstHit(text, SCREEN, notScreen);
  const oa = firstHit(text, OA, maybe);
  // "Schedule a phone interview" is a recruiter screen, and a recorded video
  // interview is an assessment, unless the sentence names a later round.
  const sameSentence = (a: Hit | null, b: Hit | null) => !!a && !!b && sentence(a) === sentence(b);
  if (interview && !ROUND_WORDS.test(sentence(interview)) && (sameSentence(interview, screen) || sameSentence(interview, oa))) interview = null;
  const steps = (
    [
      ['interview', interview, INTERVIEW, maybe],
      ['screen', screen, SCREEN, notScreen],
      ['oa', oa, OA, maybe],
    ] as const
  ).filter((step) => !!step[1]);
  if (steps.length > 0) {
    const [kind, hit, patterns, skip] = steps.reduce((a, b) => (b[1]!.index < a[1]!.index ? b : a));
    const when = upcomingDate(text, message.sentAt ?? now, kind);
    return {
      kind,
      evidence: evidence(patterns, hit!, skip),
      round: kind === 'interview' ? roundIn(text) : null,
      invites: kind === 'interview' && !CONFIRMING.test(text) && INVITING.test(text),
      scheduledAt: when?.at ?? null,
      hasTime: when?.hasTime ?? false,
    };
  }

  const received = firstHit(text, RECEIVED, maybe);
  if (received)
    return {
      ...none,
      kind: 'received',
      evidence: evidence(RECEIVED, received),
    };
  return none;
}

function roundIn(text: string): number | 'next' | null {
  if (/\b(?:fourth|4th)\s+(?:round|interview|stage)/i.test(text)) return 4;
  if (/\b(?:third|3rd)\s+(?:round|interview|stage)/i.test(text)) return 3;
  if (/\b(?:second|2nd)\s+(?:round|interview|stage)/i.test(text)) return 2;
  return ROUND_WORDS.test(text) ? 'next' : null;
}

// ───────────────────────────── Dates ─────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const WEEKDAY_NAME = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?';
const WEEKDAY = `(?:${WEEKDAY_NAME},?\\s+)?`;
const MONTH_FIRST = new RegExp(`\\b${WEEKDAY}${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi');
const DAY_FIRST = new RegExp(`\\b${WEEKDAY}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4})\\b)?`, 'gi');
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const WEEKDAY_ONLY = new RegExp(`\\b(?:this\\s+|next\\s+|on\\s+)?(${WEEKDAY_NAME})\\b`, 'gi');
/**
 * A time of day: "at 2:00 PM ET", ", 14:00 GMT", "2–3pm (EST)", "Time: 2:00
 * PM - 3:00 PM Eastern Time", "10am (GMT-05:00)".
 */
const TIME = new RegExp(
  [
    String.raw`^[\s,]*(?:time\s*:\s*)?(?:at|@|from|starting at|beginning at|[-–⋅·|])?\s*`,
    String.raw`(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?`,
    String.raw`(?:\s*(?:[-–]|to|until)\s*\d{1,2}(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?)?`,
    String.raw`(?:\s*\(?\s*(?:`,
    String.raw`(e[sd]?t|c[sd]?t|m[sd]?t|p[sd]?t|ak[sd]t|hst|a[sd]t|n[sd]t|bst|cet|cest)\b`,
    String.raw`|(gmt|utc)(?:\s*([+-]\d{1,2})(?::?(\d{2}))?)?\b`,
    String.raw`|(eastern|central|mountain|pacific)(?:\s+(?:standard|daylight))?\s+time\b`,
    String.raw`))?`,
  ].join(''),
  'i',
);

const FIXED_ZONES: Record<string, number> = {
  est: -5,
  edt: -4,
  cst: -6,
  cdt: -5,
  mst: -7,
  mdt: -6,
  pst: -8,
  pdt: -7,
  akst: -9,
  akdt: -8,
  hst: -10,
  ast: -4,
  adt: -3,
  nst: -3.5,
  ndt: -2.5,
  gmt: 0,
  utc: 0,
  bst: 1,
  cet: 1,
  cest: 2,
};
const NAMED_ZONES: Record<string, string> = {
  et: 'America/New_York',
  ct: 'America/Chicago',
  mt: 'America/Denver',
  pt: 'America/Los_Angeles',
};

/** Minutes a time zone is ahead of UTC at a moment. */
function zoneOffset(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - at) / 60_000;
}

/** A wall-clock time to a moment: at the offset or in the zone named, or this computer's. */
function moment(y: number, m: number, d: number, h: number, min: number, zone?: string, offset?: number): number {
  if (offset !== undefined) return Date.UTC(y, m, d, h, min) - offset * 60_000;
  const key = zone?.toLowerCase();
  if (key && key in FIXED_ZONES) return Date.UTC(y, m, d, h, min) - FIXED_ZONES[key]! * 3_600_000;
  if (key && key in NAMED_ZONES) {
    const wall = Date.UTC(y, m, d, h, min);
    const first = wall - zoneOffset(NAMED_ZONES[key]!, wall) * 60_000;
    return wall - zoneOffset(NAMED_ZONES[key]!, first) * 60_000;
  }
  return new Date(y, m, d, h, min).getTime();
}

interface TimeOfDay {
  hour: number;
  minute: number;
  zone?: string;
  /** Minutes ahead of UTC, for "GMT-05:00". */
  offset?: number;
}

const LONG_ZONES: Record<string, string> = {
  eastern: 'et',
  central: 'ct',
  mountain: 'mt',
  pacific: 'pt',
};

/** A time right after a date: "at 2:00 PM ET", ", 14:00", "2–3pm". */
function timeAfter(text: string): TimeOfDay | null {
  const m = TIME.exec(text.slice(0, 64));
  if (!m) return null;
  const [, h, min, meridiem, rangeMeridiem, abbreviation, utc, offsetHours, offsetMinutes, long] = m;
  // A bare number is a day or a count, not a time.
  if (!min && !meridiem) return null;
  let hour = Number(h);
  const minute = min ? Number(min) : 0;
  if (hour > 23 || minute > 59) return null;
  const half = (meridiem ?? rangeMeridiem ?? '').toLowerCase().replace(/\./g, '');
  if (half === 'pm' && hour < 12) hour += 12;
  else if (half === 'am' && hour === 12) hour = 0;
  // "3:00" with nothing after: interviews happen in the afternoon, not at 3 at night.
  else if (!half && hour >= 1 && hour <= 7) hour += 12;
  const zone = abbreviation || (long ? LONG_ZONES[long.toLowerCase()] : undefined);
  const sign = offsetHours?.startsWith('-') ? -1 : 1;
  const offset = utc ? (offsetHours ? Number(offsetHours) * 60 + sign * Number(offsetMinutes ?? 0) : 0) : undefined;
  return { hour, minute, zone, offset };
}

export interface FoundDate {
  at: number;
  hasTime: boolean;
  index: number;
}

/**
 * Every date the text names, with its time when one follows. A date with no
 * year is the next one on or after `ref` less a week ('future'), or the last
 * one before `ref` ('past').
 */
export function datesIn(text: string, ref: number, direction: 'future' | 'past' = 'future'): FoundDate[] {
  const found: FoundDate[] = [];
  const refYear = new Date(ref).getFullYear();
  const add = (index: number, end: number, y: number | null, m: number, d: number) => {
    if (m < 0 || m > 11 || d < 1 || d > 31) return;
    const time = timeAfter(text.slice(end));
    const build = (year: number) => (time ? moment(year, m, d, time.hour, time.minute, time.zone, time.offset) : new Date(year, m, d, 12).getTime());
    let year = y ?? refYear;
    if (y === null && direction === 'future' && build(year) < ref - 7 * DAY) year++;
    if (y === null && direction === 'past' && build(year) > ref + DAY) year--;
    // A day that doesn't exist (February 30): not a date.
    if (new Date(Date.UTC(year, m, d)).getUTCDate() !== d) return;
    found.push({ at: build(year), hasTime: !!time, index });
  };
  for (const m of text.matchAll(MONTH_FIRST))
    add(m.index, m.index + m[0].length, m[3] ? Number(m[3]) : null, MONTHS[m[1]!.slice(0, 3).toLowerCase()]!, Number(m[2]));
  for (const m of text.matchAll(DAY_FIRST)) {
    if (found.some((f) => Math.abs(f.index - m.index) < 4)) continue;
    add(m.index, m.index + m[0].length, m[3] ? Number(m[3]) : null, MONTHS[m[2]!.slice(0, 3).toLowerCase()]!, Number(m[1]));
  }
  for (const m of text.matchAll(ISO_DATE)) add(m.index, m.index + m[0].length, Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // "Thursday at 2pm": the next Thursday, only with a time (else it's "Monday to Friday").
  for (const m of text.matchAll(WEEKDAY_ONLY)) {
    if (found.some((f) => f.index <= m.index + m[0].length && m.index <= f.index + 12)) continue;
    const time = timeAfter(text.slice(m.index + m[0].length));
    if (!time) continue;
    const target = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(m[1]!.slice(0, 3).toLowerCase());
    const base = new Date(ref);
    const ahead = (target - base.getDay() + 7) % 7 || 7;
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (direction === 'future' ? ahead : ahead - 7));
    found.push({
      at: moment(day.getFullYear(), day.getMonth(), day.getDate(), time.hour, time.minute, time.zone, time.offset),
      hasTime: true,
      index: m.index,
    });
  }
  return found.sort((a, b) => a.index - b.index);
}

const dayKey = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * The one day the email books, if it names one: dates with a time count
 * first ("Your interview: Tuesday, January 6 at 2:00 PM. Reply by January
 * 3."). Several days to choose from book none, and so does "the week of". A
 * deadline is the day for an assessment, and not for a meeting.
 */
function upcomingDate(text: string, ref: number, kind: 'interview' | 'screen' | 'oa'): FoundDate | null {
  const startOfDay = new Date(new Date(ref).setHours(0, 0, 0, 0)).getTime();
  const before = (f: FoundDate) => text.slice(Math.max(0, f.index - 24), f.index);
  const upcoming = datesIn(text, ref).filter(
    (f) =>
      f.at >= startOfDay &&
      f.at <= ref + 120 * DAY &&
      !/\b(?:week|weeks)\s+of\s*$/i.test(before(f)) &&
      (kind === 'oa' || !/\b(?:by|before|until|no later than|deadline:?|due:?)\s*$/i.test(before(f))),
  );
  const timed = upcoming.filter((f) => f.hasTime);
  const pool = timed.length > 0 ? timed : upcoming;
  return new Set(pool.map((f) => dayKey(f.at))).size === 1 ? pool[0]! : null;
}

/**
 * When a header says it was sent: "Tue, Dec 23, 2025, 3:14 PM", or Outlook's
 * "Tue 12/23/2025 3:14 PM" (month first, unless the first number can't be one).
 */
export function sentDate(text: string, now = Date.now()): number | null {
  const flat = flatten(text);
  const [first] = datesIn(flat, now, 'past');
  if (first && first.at <= now + DAY) return first.at;
  const numeric = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/.exec(flat);
  if (!numeric) return null;
  let [month, day] = [Number(numeric[1]), Number(numeric[2])];
  if (month > 12) [month, day] = [day, month];
  const year = numeric[3]!.length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3]);
  const time = timeAfter(flat.slice(numeric.index + numeric[0].length));
  const at = time ? moment(year, month - 1, day, time.hour, time.minute, time.zone, time.offset) : new Date(year, month - 1, day, 12).getTime();
  return month >= 1 && month <= 12 && new Date(at).getDate() === day && at <= now + DAY ? at : null;
}

// ───────────────────────────── Pasted and page text ─────────────────────────────

const HEADER = /^\s*(from|sent|date|to|cc|subject):\s*(.*)$/i;

/** "Acme Recruiting <jobs@acme.com>" → its name and address. */
export function parseSender(text: string): { name: string; address: string } {
  const address = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text)?.[0] ?? '';
  const name = text
    .replace(/<[^>]*>/g, '')
    .replace(address, '')
    .replace(/["'()[\]]/g, '')
    .trim();
  return { name, address };
}

const SENDER_LINE = /^(.{0,80}?)\s*<\s*([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\s*>/;

/**
 * An email pasted as text, with its From, Date and Subject lines if they came
 * along: as headers ("From: …"), or as a webmail copy starts (the subject,
 * then "Name <address>", the date and "to me").
 */
export function messageFromText(text: string, now = Date.now()): EmailMessage {
  const lines = text.replace(/\r/g, '').split('\n');
  const header: Record<string, string> = {};
  let i = 0;
  while (i < lines.length && !lines[i]!.trim()) i++;
  const top = i;
  for (; i < lines.length && i < top + 20; i++) {
    const m = HEADER.exec(lines[i]!);
    if (!m) break;
    header[m[1]!.toLowerCase()] ??= m[2]!.trim();
  }
  if (Object.keys(header).length > 0) {
    const sender = parseSender(header.from ?? '');
    const when = header.date ?? header.sent;
    return {
      subject: header.subject ?? '',
      fromName: sender.name,
      fromAddress: sender.address,
      sentAt: when ? sentDate(when, now) : null,
      body: withoutQuotes(lines.slice(i).join('\n')),
    };
  }

  // A webmail copy: a sender line near the top.
  const head = lines.slice(top, top + 8);
  const at = head.findIndex((line) => SENDER_LINE.test(line.trim()));
  if (at >= 0) {
    const sender = parseSender(head[at]!);
    const before = head
      .slice(0, at)
      .map((l) => l.trim())
      .filter(Boolean);
    let end = top + at + 1;
    let sentAt: number | null = null;
    // The date and "to me" lines that follow it.
    for (let j = end; j < Math.min(lines.length, end + 3); j++) {
      const line = lines[j]!.trim();
      const date = line.length < 60 ? sentDate(line, now) : null;
      if (date !== null && sentAt === null) {
        sentAt = date;
        end = j + 1;
      } else if (/^to\s+(?:me|you)\b/i.test(line) || /^to:?\s/i.test(line)) end = j + 1;
      else if (line) break;
    }
    return {
      subject: before.find((l) => sentDate(l, now) === null) ?? '',
      fromName: sender.name,
      fromAddress: sender.address,
      sentAt,
      body: withoutQuotes(lines.slice(end).join('\n')),
    };
  }
  return {
    subject: '',
    fromName: '',
    fromAddress: '',
    sentAt: null,
    body: withoutQuotes(text),
  };
}

/** Mail sites, where the toolbar popup offers to read the open email. */
export function isWebmail(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname;
  if (host === 'www.icloud.com' || host === 'icloud.com') return parsed.pathname.startsWith('/mail');
  return /^(?:mail\.google\.com|outlook\.(?:live|office|office365)\.com|outlook\.cloud\.microsoft|mail\.yahoo\.com|mail\.aol\.com|mail\.proton\.me|app\.fastmail\.com|mail\.zoho\.(?:com|eu|in|com\.au)|webmail\.[\w.-]+)$/.test(
    host,
  );
}

// ───────────────────────────── Which application ─────────────────────────────

/** Senders that say nothing about the employer: application systems, mail services, job sites. */
const NOT_THE_EMPLOYER =
  /(?:^|\.)(?:greenhouse(?:-mail)?\.io|lever\.co|myworkday(?:jobs|site)?\.com|workday\.com|icims\.com|smartrecruiters\.com|ashbyhq\.com|workable(?:mail)?\.com|jobvite\.com|taleo\.net|successfactors\.(?:com|eu)|bamboohr\.com|breezy\.hr|recruitee\.com|teamtailor(?:-mail)?\.com|jazzhr\.com|applytojob\.com|gem\.com|paradox\.ai|eightfold\.ai|phenompeople\.com|avature\.net|oraclecloud\.com|ultipro\.com|dayforcehcm\.com|rippling\.com|pinpointhq\.com|gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|live\.com|yahoo\.com|icloud\.com|proton(?:mail)?\.(?:me|com)|linkedin\.com|indeed\.com|glassdoor\.com|joinhandshake\.com|handshake\.com|wellfound\.com|ziprecruiter\.com|hackerrank\.com|codesignal\.com|codility\.com|hirevue\.com|calendly\.com|goodtime\.io|zoom\.us)$/i;

/** Parts of a sender's domain that aren't a name: "careers", "mail", "com". */
const DOMAIN_NOISE = new Set([
  'mail',
  'email',
  'e',
  'careers',
  'career',
  'jobs',
  'job',
  'recruiting',
  'recruitment',
  'talent',
  'hr',
  'hire',
  'hiring',
  'notifications',
  'notification',
  'noreply',
  'no-reply',
  'us',
  'eu',
  'ca',
  'uk',
  'www',
  'team',
  'people',
  'apply',
]);
/** Words too common in a job title to tell two apart. */
const TITLE_NOISE = new Set([
  'intern',
  'internship',
  'co',
  'op',
  'coop',
  'the',
  'and',
  'for',
  'of',
  'summer',
  'fall',
  'winter',
  'spring',
  'new',
  'grad',
  'graduate',
  'student',
  'term',
  'months',
  'month',
]);

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const has = (haystack: string, needle: string) => !!needle && ` ${haystack} `.includes(` ${needle} `);

export interface Candidate {
  job: Job;
  score: number;
}

/**
 * The tracked applications an email could be about, the likeliest first. An
 * application only counts when the email names its company: in the sender,
 * the subject, the sender's address or, for a name that's hard to mistake, the
 * text. Its job title, and still being open, then rank it.
 */
export function matchApplications(message: EmailMessage, jobs: Job[]): Candidate[] {
  const from = normalizeCompany(message.fromName);
  const subject = normalizeCompany(message.subject);
  const body = normalizeCompany(message.body);
  const words = plain(`${message.subject} ${message.body}`);
  const domain = message.fromAddress.split('@')[1]?.toLowerCase() ?? '';
  const labels =
    domain && !NOT_THE_EMPLOYER.test(domain)
      ? domain
          .split('.')
          .slice(0, -1)
          .filter((l) => !DOMAIN_NOISE.has(l))
      : [];

  const scored: Candidate[] = [];
  for (const job of jobs) {
    const company = normalizeCompany(job.company);
    if (!company) continue;
    const compact = company.replace(/ /g, '');
    const distinctive = company.includes(' ') || company.length >= 6;
    let named = 0;
    if (has(from, company)) named += 3;
    if (has(subject, company)) named += 3;
    if (
      labels.some((l) => l.replace(/-/g, '') === compact || (compact.length >= 5 && l.includes(compact)) || (l.length >= 5 && compact.startsWith(l)))
    )
      named += 3;
    if (has(body, company)) named += distinctive ? 2 : 1;
    if (named === 0) continue;

    const title = plain(job.title);
    const titleWords = title.split(' ').filter((w) => w.length >= 3 && !TITLE_NOISE.has(w));
    let titled = 0;
    if (title && has(words, title)) titled = 3;
    else if (titleWords.length > 0 && titleWords.filter((w) => has(words, w)).length / titleWords.length >= 0.75) titled = 1.5;

    const score = named + titled + (isClosed(job.status) ? 0 : 0.5) + (rankOf(job.status) >= RANK.applied ? 0.25 : 0);
    if (named + titled >= 2) scored.push({ job, score });
  }
  const recency = (j: Job) => j.appliedAt ?? j.capturedAt;
  return scored.sort((a, b) => b.score - a.score || recency(b.job) - recency(a.job));
}

// ───────────────────────────── The change ─────────────────────────────

export type Proposal =
  /** Move the application to a status, as of a day. */
  | { type: 'status'; status: JobStatus; at: number }
  /** Keep its status, and note (or move) the day of a step. */
  | { type: 'step'; stage: JobStage; at: number }
  /** Nothing to change. */
  | { type: 'none'; reason: string };

const sameDay = (a: number | undefined, b: number) => typeof a === 'number' && a > 0 && dayKey(a) === dayKey(b);

export const STAGE_NAMES: Record<JobStage, string> = {
  oa: 'the OA',
  screen: 'the recruiter screen',
  interviewing: 'the 1st interview',
  interview2: 'the 2nd interview',
  interview3: 'the 3rd interview',
  interview4: 'the 4th interview',
  offer: 'the offer',
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A step it's already at or past: note its day if that's news. A day already
 * noted only moves for an email that names the new one.
 */
function noteStep(job: Job, stage: JobStage, at: number, dated: boolean): Proposal {
  const noted = reachedOf(job)[stage];
  if (typeof noted === 'number' && noted > 0 && (!dated || sameDay(noted, at))) {
    return {
      type: 'none',
      reason: `${capitalize(STAGE_NAMES[stage])} is already noted${sameDay(noted, at) ? ' for that day' : ''}.`,
    };
  }
  return { type: 'step', stage, at };
}

/** Closed for good: an email about a step doesn't reopen it. Ghosted does reopen. */
const settled = (status: JobStatus) => isClosed(status) && status !== 'ghosted';

/**
 * What to change on an application for what an email says. It moves an
 * application forward, and never back: for a step it's already past, or one
 * that came before how it ended, it notes the step's day and keeps the status.
 */
export function propose(job: Job, reading: EmailReading, sentAt: number): Proposal {
  const dated = reading.scheduledAt !== null;
  const at = reading.scheduledAt ?? sentAt;
  const already = (): Proposal => ({
    type: 'none',
    reason: `It’s already marked “${statusLabel(job.status)}”.`,
  });
  switch (reading.kind) {
    case 'rejection':
      return settled(job.status) ? already() : { type: 'status', status: 'rejected', at: sentAt };
    case 'offer':
      return job.status === 'offer' || job.status === 'accepted' || job.status === 'declined'
        ? already()
        : { type: 'status', status: 'offer', at: sentAt };
    case 'received':
      return rankOf(job.status) >= RANK.applied ? already() : { type: 'status', status: 'applied', at: sentAt };
    case 'oa':
    case 'screen':
      if (job.status === reading.kind || settled(job.status) || (rankOf(job.status) > rankOf(reading.kind) && job.status !== 'ghosted')) {
        return noteStep(job, reading.kind, at, dated);
      }
      return { type: 'status', status: reading.kind, at };
    case 'interview':
      return interviewChange(job, reading, sentAt, at, dated);
    default:
      return {
        type: 'none',
        reason: 'SmartSubmit couldn’t tell what this email says. Choose the status yourself.',
      };
  }
}

function interviewChange(job: Job, reading: EmailReading, sentAt: number, at: number, dated: boolean): Proposal {
  const reached = reachedOf(job);
  if (isStage(job.status)) reached[job.status] ??= 0;
  const latest = ROUNDS.reduce((n, round, i) => (typeof reached[round] === 'number' ? i : n), -1);
  let target: JobStage;
  if (latest < 0) target = 'interviewing';
  else if (typeof reading.round === 'number') target = ROUNDS[Math.min(reading.round, ROUNDS.length) - 1]!;
  else {
    // Another round when the email names one, or invites to an interview after
    // the last one happened; otherwise it's about that same round.
    const lastAt = reached[ROUNDS[latest]!] ?? 0;
    const next = reading.round === 'next' || (reading.invites && lastAt > 0 && lastAt < sentAt - DAY / 2);
    target = ROUNDS[next ? Math.min(latest + 1, ROUNDS.length - 1) : latest]!;
  }
  if (settled(job.status) || (rankOf(job.status) >= rankOf(target) && job.status !== 'ghosted')) return noteStep(job, target, at, dated);
  return { type: 'status', status: target, at };
}

/**
 * The change for a status and day the person chose instead. Keeping the
 * status keeps the suggested step, or moves the day of the one it's at.
 */
export function chosen(job: Job, suggested: Proposal, status: JobStatus, at: number): Proposal {
  if (status !== job.status) return { type: 'status', status, at };
  if (suggested.type === 'step') return { type: 'step', stage: suggested.stage, at };
  if (isStage(status)) return noteStep(job, status, at, true);
  return {
    type: 'none',
    reason: `It’s already marked “${statusLabel(status)}”.`,
  };
}

/** The change as a tracker update. */
export function patchFor(job: Job, proposal: Proposal): JobPatch | null {
  if (proposal.type === 'none') return null;
  if (proposal.type === 'step') return { reached: { [proposal.stage]: proposal.at } };
  const { status, at } = proposal;
  const patch: JobPatch = { status };
  if (isStage(status)) patch.reached = { [status]: at };
  if (isClosed(status)) patch.endedAt = at;
  // Applied on that day; for a later step, by then at the latest.
  if (rankOf(status) >= RANK.applied && !job.appliedAt) patch.appliedAt = status === 'applied' ? at : Math.min(at, job.capturedAt);
  return patch;
}

/** "Tue, Jan 6 at 2:00 PM", or just the day for a time that's noon (no time given). */
export function formatWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  const day = d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}),
  });
  return d.getHours() === 12 && d.getMinutes() === 0 ? day : `${day} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** The change in words, for the person to confirm. */
export function describe(job: Job, proposal: Proposal, now = Date.now()): string {
  if (proposal.type === 'none') return proposal.reason;
  // An assessment's day is a deadline; a meeting's is when it happens.
  const when = (at: number, stage?: JobStatus) =>
    at <= now ? `on ${formatWhen(at, now)}` : stage === 'oa' ? `due by ${formatWhen(at, now)}` : `booked for ${formatWhen(at, now)}`;
  if (proposal.type === 'step') {
    const noted = reachedOf(job)[proposal.stage];
    const step = STAGE_NAMES[proposal.stage];
    const keeps = `Its status stays “${statusLabel(job.status)}”.`;
    return typeof noted === 'number' && noted > 0
      ? `Moves ${step} to ${formatWhen(proposal.at, now)}. ${keeps}`
      : `Notes ${step}, ${when(proposal.at, proposal.stage)}. ${keeps}`;
  }
  const { status, at } = proposal;
  if (status === 'applied' || isClosed(status)) return `Marks it “${statusLabel(status)}”, ${when(at)}.`;
  return `Moves it to “${statusLabel(status)}”, ${when(at, status)}.`;
}
