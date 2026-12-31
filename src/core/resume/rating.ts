/**
 * Rating a resume: a score out of 100, made of checks a person can verify,
 * each with what to change. For a job, how many of the posting's keywords
 * the resume shows is half of it.
 *
 * It is SmartSubmit's own rating, worked out here without AI. No employer
 * uses it, and the pages that show it say so.
 */
import type { MatchReport } from '../jobs/keywords';
import type { ResumeDoc } from '../types';

export interface RatingPart {
  id: 'keywords' | 'results' | 'verbs' | 'sections' | 'contact' | 'length' | 'clarity';
  label: string;
  /** 0–100 for this part alone. */
  score: number;
  /** Its share of the whole, in percent. */
  weight: number;
  /** What was found, in a sentence. */
  detail: string;
  /** What to change, most useful first. Empty when there is nothing to fix. */
  fixes: string[];
}

export interface ResumeRating {
  score: number;
  label: 'Strong' | 'Good' | 'Fair' | 'Needs work';
  parts: RatingPart[];
  /** The few changes that would raise it most. */
  top: string[];
}

export const ratingTone = (score: number): 'green' | 'amber' | 'red' => (score >= 70 ? 'green' : score >= 50 ? 'amber' : 'red');

const WEAK = /^(responsible for|worked (on|with)|helped( to)?|assisted( with| in)?|involved in|participated in|duties included|tasked with|in charge of|was |were |had |did )/i;

/** Verbs that open a bullet well, by stem; any tense counts. */
const STRONG = new Set(
  (
    'accelerat achiev adapt administ advis analy architect assembl audit author automat boost budget build built calculat captur champion chang clean cod collaborat collect compil complet compos conduct configur consolidat construct convert coordinat creat cut debug decreas defin deliver deploy design detect develop devis diagnos direct document doubl draft drove driv earn edit elimin enabl engineer enhanc establish evaluat examin execut expand extend extract facilitat fix forecast form found gather generat grew grow guid halv held handl host identif implement improv increas initiat inspect install integrat interview introduc invent investigat kept launch lead learn led lower maintain manag map measur mentor merg migrat minimiz model moderniz monitor negotiat operat optimiz orchestrat organiz overhaul oversaw own perform pilot plan port prepar present prioritiz process produc profil program promot propos prototyp prov publish ran raise raised rais read rebuil rebuilt recommend record recruit redesign reduc refactor releas replac report represent research resolv restor restructur review revis rewr rewrote run sav scal schedul secur serv set ship shipp shorten simplif solv spearhead standardiz start stream strengthen structur supervis support synthesi taught teach test track train transform translat troubleshoot tun turn updat upgrad us validat visualiz won writ wrote'
  ).split(' '),
);

function opensWell(bullet: string): boolean {
  if (WEAK.test(bullet)) return false;
  const first = /^[^A-Za-z]*([A-Za-z-]+)/.exec(bullet)?.[1]?.toLowerCase().replace(/^(re-|co-)/, '') ?? '';
  if (!first) return false;
  for (let n = first.length; n >= 2; n--) if (STRONG.has(first.slice(0, n)) && first.length - n <= 5) return true;
  return first.length > 4 && first.endsWith('ed');
}

const FIRST_PERSON = /\b(I|I'm|I’m|I've|I’ve|me|my|mine|we|our)\b/;
const hasNumber = (text: string) => /\d/.test(text.replace(/\b(19|20)\d{2}\b/g, '')) || /\b(doubled|tripled|halved)\b/i.test(text);
const quote = (text: string) => `“${text.length > 70 ? `${text.slice(0, 67).trimEnd()}…` : text}”`;
const share = (n: number, of: number) => (of === 0 ? 0 : n / of);
const clamp = (n: number) => Math.round(Math.min(100, Math.max(0, n)));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function rateResume(doc: ResumeDoc, match?: MatchReport | null): ResumeRating {
  const entries = [...doc.experience, ...doc.projects];
  const bullets = entries.flatMap((e) => e.bullets).map((b) => b.trim()).filter(Boolean);
  const parts: RatingPart[] = [];

  if (match && match.matched.length + match.missing.length > 0) {
    const required = match.missing.filter((k) => k.section === 'required' && k.kind === 'hard').map((k) => k.name);
    const rest = match.missing.filter((k) => k.kind === 'hard' && !required.includes(k.name)).map((k) => k.name);
    parts.push({
      id: 'keywords',
      label: 'Keywords for this job',
      score: match.score,
      weight: 50,
      detail: `Shows ${match.matched.length} of the ${plural(match.matched.length + match.missing.length, 'keyword')} the posting uses.`,
      fixes: [
        ...(required.length ? [`The requirements name ${required.slice(0, 6).join(', ')}. Add the ones you have.`] : []),
        ...(rest.length ? [`It also mentions ${rest.slice(0, 6).join(', ')}.`] : []),
      ],
    });
  }

  const counted = bullets.filter(hasNumber).length;
  const bare = bullets.filter((b) => !hasNumber(b));
  parts.push({
    id: 'results',
    label: 'Results with numbers',
    score: clamp((share(counted, bullets.length) / 0.5) * 100),
    weight: 28,
    detail: bullets.length ? `${counted} of ${plural(bullets.length, 'bullet')} ${counted === 1 ? 'has' : 'have'} a number. About half is a good target.` : 'No bullets under your roles or projects.',
    fixes:
      share(counted, bullets.length) >= 0.5
        ? []
        : bare.length
          ? [`Say how much, how many or how fast, where you know it. For example in ${quote(bare[0]!)}.`]
          : ['Add two to four bullets under each role, saying what you did and what came of it.'],
  });

  const weak = bullets.filter((b) => !opensWell(b));
  parts.push({
    id: 'verbs',
    label: 'Strong openings',
    score: clamp(share(bullets.length - weak.length, bullets.length) * 100),
    weight: 20,
    detail: bullets.length ? `${bullets.length - weak.length} of ${plural(bullets.length, 'bullet')} ${bullets.length - weak.length === 1 ? 'opens' : 'open'} with what you did.` : 'No bullets to check.',
    fixes: weak.slice(0, 2).map((b) => `Start ${quote(b)} with a verb such as built, led or cut.`),
  });

  const skills = doc.skills.reduce((n, g) => n + g.items.length, 0);
  const missing = [
    doc.experience.length === 0 && doc.projects.length === 0 ? 'experience or projects' : '',
    doc.education.length === 0 ? 'education' : '',
    skills === 0 ? 'skills' : '',
  ].filter(Boolean);
  const undated = doc.experience.filter((e) => !e.start.trim() && !e.end.trim()).map((e) => e.title || e.company);
  parts.push({
    id: 'sections',
    label: 'Sections and dates',
    score: clamp(100 - missing.length * 35 - Math.min(undated.length, 3) * 10 - (skills > 0 && skills < 5 ? 10 : 0)),
    weight: 18,
    detail: missing.length ? `No ${missing.join(' or ')} section found.` : 'Experience, education and skills are all there.',
    fixes: [
      ...(missing.length ? [`Add a section for ${missing.join(' and ')}, under a plain heading.`] : []),
      ...(undated.length ? [`Give dates for ${undated.slice(0, 2).join(' and ')}.`] : []),
      ...(skills > 0 && skills < 5 ? ['List more of the tools and skills you use: there are fewer than five.'] : []),
    ],
  });

  const profile = doc.basics.links.some((l) => /linkedin|github|\./i.test(l));
  const absent = [!doc.basics.name.trim() && 'your name', !doc.basics.email.trim() && 'an email address', !doc.basics.phone.trim() && 'a phone number', !profile && 'a LinkedIn or portfolio link'].filter(
    (x): x is string => !!x,
  );
  parts.push({
    id: 'contact',
    label: 'Contact details',
    score: clamp(100 - absent.reduce((n, a) => n + (a === 'an email address' || a === 'your name' ? 40 : 20), 0)),
    weight: 12,
    detail: absent.length ? `Missing ${absent.join(', ')}.` : 'Name, email, phone and a link are at the top.',
    fixes: absent.length ? [`Add ${absent.join(', ')} at the top.`] : [],
  });

  const words = [doc.summary, ...entries.flatMap((e) => e.bullets), ...doc.education.flatMap((e) => [e.school, e.degree, ...e.details]), ...doc.skills.map((g) => g.items.join(' ')), ...doc.extras.flatMap((x) => x.items)]
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const long = bullets.filter((b) => b.split(/\s+/).length > 38);
  const lengthScore = words < 150 ? 40 : words < 230 ? 75 : words <= 700 ? 100 : words <= 950 ? 75 : 50;
  parts.push({
    id: 'length',
    label: 'Length',
    score: clamp(lengthScore - Math.min(long.length, 3) * 8),
    weight: 12,
    detail: `About ${Math.round(words / 10) * 10} words${words < 230 ? ', which is short' : words > 700 ? ', which is more than one page usually holds' : ', which suits one page'}.`,
    fixes: [
      ...(words < 230 ? ['Say more about what you did in each role or project.'] : words > 700 ? ['Cut what matters least for this kind of role.'] : []),
      ...(long.length ? [`Split or shorten ${quote(long[0]!)}.`] : []),
    ],
  });

  const personal = [doc.summary, ...bullets].filter((t) => FIRST_PERSON.test(t));
  const openings = new Map<string, number>();
  for (const b of bullets) {
    const word = /^[^A-Za-z]*([A-Za-z]+)/.exec(b)?.[1]?.toLowerCase();
    if (word) openings.set(word, (openings.get(word) ?? 0) + 1);
  }
  const repeated = [...openings].filter(([, n]) => n >= 4).sort((a, b) => b[1] - a[1])[0];
  parts.push({
    id: 'clarity',
    label: 'Wording',
    score: clamp(100 - Math.min(personal.length, 3) * 20 - (repeated ? 25 : 0)),
    weight: 10,
    detail: personal.length || repeated ? 'A few habits that make a resume harder to skim.' : 'No “I” or “my”, and the openings vary.',
    fixes: [
      ...(personal.length ? [`Leave out “I” and “my”, as in ${quote(personal[0]!)}.`] : []),
      ...(repeated ? [`${repeated[1]} bullets start with “${repeated[0]}”. Vary them.`] : []),
    ],
  });

  // The checks share whatever the keywords leave.
  const keywords = parts.find((p) => p.id === 'keywords');
  const room = 100 - (keywords?.weight ?? 0);
  for (const p of parts) if (p !== keywords) p.weight = Math.round((p.weight / 100) * room * 10) / 10;

  const score = clamp(parts.reduce((sum, p) => sum + (p.score * p.weight) / 100, 0));
  const top = parts
    .filter((p) => p.fixes.length > 0)
    .sort((a, b) => (100 - b.score) * b.weight - (100 - a.score) * a.weight)
    .slice(0, 3)
    .map((p) => p.fixes[0]!);
  return { score, label: score >= 85 ? 'Strong' : score >= 70 ? 'Good' : score >= 50 ? 'Fair' : 'Needs work', parts, top };
}
