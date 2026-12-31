import { describe, expect, it } from 'vitest';
import { emptyResumeDoc } from '@/core/defaults';
import { htmlToBlocks } from '@/core/jobs/html';
import { jobKeywords, matchResume, resumeText } from '@/core/jobs/keywords';
import { rateResume } from '@/core/resume/rating';
import { sampleResumeDoc } from '../fixtures/sampleResume';

const part = (rating: ReturnType<typeof rateResume>, id: string) => rating.parts.find((p) => p.id === id)!;

describe('rateResume', () => {
  it('rates a sound resume well, and its parts add up', () => {
    const rating = rateResume(sampleResumeDoc());
    expect(rating.score).toBeGreaterThanOrEqual(70);
    expect(part(rating, 'contact').score).toBe(100);
    expect(rating.parts.reduce((n, p) => n + p.weight, 0)).toBeCloseTo(100, 0);
    expect(rating.parts.some((p) => p.id === 'keywords')).toBe(false);
  });

  it('counts the job’s keywords for half, and names the required ones first', () => {
    const doc = sampleResumeDoc();
    const report = matchResume(jobKeywords(htmlToBlocks('<h3>Requirements</h3><ul><li>Kubernetes and Kafka</li></ul><h3>Nice to have</h3><ul><li>Figma</li></ul>')), resumeText(doc, ''));
    const rating = rateResume(doc, report);
    expect(part(rating, 'keywords')).toMatchObject({ weight: 50, score: 0, detail: 'Shows 0 of the 3 keywords the posting uses.' });
    expect(part(rating, 'keywords').fixes[0]).toMatch(/requirements name (Kubernetes, Kafka|Kafka, Kubernetes)/);
    expect(rating.top[0]).toBe(part(rating, 'keywords').fixes[0]);
    expect(rating.score).toBeLessThan(rateResume(doc).score);
    expect(rating.parts.reduce((n, p) => n + p.weight, 0)).toBeCloseTo(100, 0);
  });

  it('finds weak openings, missing numbers, “I”, and missing sections', () => {
    const doc = { ...emptyResumeDoc(), experience: [{ company: 'Acme', title: 'Clerk', location: '', start: '', end: '', bullets: ['Responsible for filing', 'I helped my team with reports', 'Worked on 3 spreadsheets in 2024'] }] };
    const rating = rateResume(doc);
    expect(rating.label).toBe('Needs work');
    expect(part(rating, 'verbs').score).toBe(0);
    expect(part(rating, 'results').detail).toContain('1 of 3 bullets has a number');
    expect(part(rating, 'clarity').fixes[0]).toContain('Leave out “I”');
    expect(part(rating, 'sections').fixes[0]).toContain('education and skills');
    expect(part(rating, 'sections').fixes[1]).toBe('Give dates for Clerk.');
    expect(part(rating, 'contact').fixes[0]).toContain('your name, an email address');
    expect(rating.top).toHaveLength(3);
  });

  it('doesn’t take a year for a result, or an ordinary verb for a weak one', () => {
    const doc = sampleResumeDoc();
    doc.projects = [];
    doc.experience = [{ ...doc.experience[0]!, bullets: ['Joined in 2024', 'Architected the billing system', 'Co-led a redesign', 'Taught labs', 'Ran payroll'] }];
    const rating = rateResume(doc);
    expect(part(rating, 'results').detail).toContain('0 of 5');
    expect(part(rating, 'verbs').score).toBe(100);
  });

  it('copes with an empty resume', () => {
    const rating = rateResume(emptyResumeDoc(), { score: 0, matched: [], missing: [] });
    expect(rating.score).toBeLessThan(30);
    expect(Number.isFinite(rating.score)).toBe(true);
  });
});
