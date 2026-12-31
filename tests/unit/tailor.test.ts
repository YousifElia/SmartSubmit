import { describe, expect, it } from 'vitest';
import { addKeywordsOnly, judgeTailor, planTailor, type TailorJob } from '@/core/ai/tailor';
import { withoutContacts } from '@/core/ai/prompts';
import { htmlToBlocks } from '@/core/jobs/html';
import { sampleResumeDoc } from '../fixtures/sampleResume';

const JOB: TailorJob = {
  title: 'Software Developer Intern',
  company: 'Acme Robotics',
  location: 'Windsor, ON',
  description: 'Requirements: TypeScript, React, Postgres, Kubernetes.',
  blocks: htmlToBlocks('<h3>Requirements</h3><ul><li>TypeScript and React</li><li>Postgres</li><li>Kubernetes</li></ul>'),
};

describe('planTailor', () => {
  it('asks with the posting’s keywords: those the resume shows, those it doesn’t, and the ones it names differently', () => {
    const plan = planTailor({ doc: sampleResumeDoc(), text: '' }, JOB, 'balanced');
    expect(plan.before.matched.map((k) => k.name)).toEqual(expect.arrayContaining(['TypeScript', 'React', 'PostgreSQL']));
    expect(plan.before.missing.map((k) => k.name)).toEqual(['Kubernetes']);
    expect(plan.prompt.user).toContain('Asked for but not in the resume (do not add these unless the resume already supports them): Kubernetes');
    expect(plan.prompt.user).toContain(`In the resume under another name (use the posting's name): Postgres (the resume says "PostgreSQL")`);
    expect(plan.prompt.system).toContain('at most 5 bullets per role');
  });

  it('reads a resume that has only text', () => {
    const plan = planTailor({ doc: null, text: 'Avery Testerson\n\nSKILLS\nTypeScript, React' }, JOB, 'light');
    expect(plan.before.matched.map((k) => k.name)).toEqual(expect.arrayContaining(['TypeScript', 'React']));
  });
});

describe('judgeTailor', () => {
  it('checks the reply against the original and measures what it gained and lost', () => {
    const plan = planTailor({ doc: sampleResumeDoc(), text: '' }, JOB, 'balanced');
    const doc = sampleResumeDoc();
    // An invented skill, an "improved" title, and keywords dropped everywhere they appeared.
    doc.skills = [{ category: 'Languages', items: ['TypeScript', 'Python', 'Kubernetes'] }];
    doc.experience[0]!.title = 'Senior Software Engineer';
    for (const e of doc.experience) e.bullets = ['Wrote and shipped software in TypeScript.'];
    doc.projects = [];
    doc.summary = '';
    const outcome = judgeTailor(plan, { doc, changes: [{ section: 'Skills', before: '', after: 'TypeScript first', reason: 'The posting lists it first' }], gaps: ['Kubernetes'] });
    expect(outcome.removed).toEqual(expect.arrayContaining(['Skill: Kubernetes']));
    expect(outcome.restored.length).toBeGreaterThan(0);
    expect(outcome.doc.skills.flatMap((g) => g.items)).not.toContain('Kubernetes');
    expect(outcome.doc.experience[0]!.title).toBe('Software Developer Co-op');
    expect(outcome.gaps).toEqual(['Kubernetes']);
    // React and PostgreSQL appeared in the original; this reply dropped every mention.
    expect(outcome.lost).toEqual(expect.arrayContaining(['React', 'PostgreSQL']));
    expect(outcome.after).toBeLessThan(outcome.before);
    expect(outcome.gained).toEqual([]);
  });
});

describe('keywords the person says they have', () => {
  const resume = { doc: sampleResumeDoc(), text: '' };
  const skills = (doc: ReturnType<typeof sampleResumeDoc>) => doc.skills.flatMap((g) => g.items);

  it('asks for them in the skills, and only for ones this posting names and the resume lacks', () => {
    const plan = planTailor(resume, JOB, 'balanced', ['Kubernetes', 'Python', 'Rust']);
    expect(plan.confirmed).toEqual(['Kubernetes']);
    expect(plan.prompt.user).toContain('Confirmed by the candidate (add these to the skills): Kubernetes');
    expect(plan.prompt.user).toContain('unless the resume already supports them): none');
    expect(plan.prompt.system).toContain('Do not say or imply that they were used in any particular role');
  });

  it('keeps them as skills and in the summary, and out of the roles', () => {
    const plan = planTailor(resume, JOB, 'balanced', ['Kubernetes']);
    const doc = sampleResumeDoc();
    doc.summary = 'Developer who knows Kubernetes. Expert in Terraform.';
    doc.skills[1]!.items.push('Kubernetes', 'Terraform');
    doc.experience[0]!.bullets[1] = 'Wrote Python services on Kubernetes that stream telemetry from 40 warehouse robots into PostgreSQL, handling 2,000 messages per second.';
    const outcome = judgeTailor(plan, { doc, changes: [], gaps: ['Kubernetes'] });
    expect(skills(outcome.doc)).toContain('Kubernetes');
    expect(skills(outcome.doc)).not.toContain('Terraform');
    expect(outcome.doc.summary).toBe('Developer who knows Kubernetes.');
    expect(outcome.doc.experience[0]!.bullets.join(' ')).not.toContain('Kubernetes');
    expect(outcome.gained).toEqual(['Kubernetes']);
    expect(outcome.confirmed).toEqual(['Kubernetes']);
    expect(outcome.gaps).toEqual([]);
    expect(outcome.rating.after).toBeGreaterThan(outcome.rating.before);
  });

  it('adds one the model forgot', () => {
    const outcome = judgeTailor(planTailor(resume, JOB, 'light', ['Kubernetes']), { doc: sampleResumeDoc(), changes: [], gaps: [] });
    expect(skills(outcome.doc)).toContain('Kubernetes');
  });

  it('can add them without AI, changing nothing else', () => {
    const plan = planTailor(resume, JOB, 'balanced', ['Kubernetes']);
    const outcome = judgeTailor(plan, addKeywordsOnly(plan));
    const expected = sampleResumeDoc();
    expected.skills[1]!.items.push('Kubernetes');
    expect(outcome.doc).toEqual(expected);
    expect(outcome.after).toBe(100);
    expect(outcome.changes).toEqual([expect.objectContaining({ section: 'Skills: Tools', after: 'Added Kubernetes' })]);
    expect(outcome.removed).toEqual([]);
    expect(outcome.restored).toEqual([]);
  });

  it('puts the contact details back without remarking on it, since they were never sent', () => {
    const plan = planTailor(resume, JOB, 'light');
    const doc = sampleResumeDoc();
    doc.basics = { name: '', email: '', phone: '', location: '', links: [] };
    const outcome = judgeTailor(plan, { doc, changes: [], gaps: [] });
    expect(outcome.doc.basics).toEqual(sampleResumeDoc().basics);
    expect(outcome.restored).toEqual([]);
  });
});

describe('withoutContacts', () => {
  it('takes out addresses and phone numbers, and leaves the numbers that matter', () => {
    expect(withoutContacts('a.b+c@mail.example.com | (519) 555-0142 | +1 519 555 0142 | 519-555-0142')).toBe('[email] | [phone] | [phone] | [phone]');
    const kept = 'Handled 2,000,000 events, 2023 - 2027, 40 robots, $1,250,000 saved, 10 000 users';
    expect(withoutContacts(kept)).toBe(kept);
  });
});
