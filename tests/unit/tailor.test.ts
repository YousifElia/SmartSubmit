import { describe, expect, it } from 'vitest';
import { judgeTailor, planTailor, type TailorJob } from '@/core/ai/tailor';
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
