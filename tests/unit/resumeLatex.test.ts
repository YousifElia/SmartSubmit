import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSkills } from '@/core/resume/addSkills';
import { editLatex } from '@/core/resume/editLatex';
import { parseResumeText } from '@/core/resume/heuristics';
import { latexToText } from '@/core/resume/latex';
import { escapeLatex, resumeToLatex } from '@/core/resume/toLatex';
import { sampleResumeDoc } from '../fixtures/sampleResume';

const OWN = readFileSync(resolve(import.meta.dirname, '../fixtures/resume.tex'), 'utf8');
const read = (tex: string) => parseResumeText(latexToText(tex));

const MODERN = String.raw`\documentclass[11pt,a4paper]{moderncv}
\moderncvstyle{classic}
\name{Avery}{Testerson}
\email{avery@example.com}
\begin{document}
\makecvtitle
\section{Experience}
\cventry{Jan 2025--Apr 2025}{Software Developer}{Example Robotics}{Windsor}{}{%
\begin{itemize}
\item Built an internal dashboard in \emph{TypeScript} and React
\item Wrote Python services for 40 robots
\item Fixed bugs in the build
\end{itemize}}
\section{Skills}
\cvitem{Languages}{Python, TypeScript, Java}
\cvitem{Tools}{Docker, Git, Linux}
\end{document}`;

describe('addSkills', () => {
  const groups = (doc = sampleResumeDoc()) => Object.fromEntries(doc.skills.map((g) => [g.category, g.items]));

  it('puts each skill in the group it belongs with', () => {
    const { doc, added } = addSkills(sampleResumeDoc(), ['Go', 'Kubernetes', 'MongoDB', 'Agile']);
    expect(groups(doc).Languages).toEqual(['Python', 'TypeScript', 'Java', 'C', 'SQL', 'Go']);
    expect(groups(doc).Tools!.slice(-3)).toEqual(['Kubernetes', 'MongoDB', 'Agile']);
    expect(added).toHaveLength(4);
  });

  it('leaves out what is listed already, under any name for it', () => {
    expect(addSkills(sampleResumeDoc(), ['Postgres', 'Python', ' ']).added).toEqual([]);
  });

  it('never puts a tool among spoken or programming languages', () => {
    const doc = { ...sampleResumeDoc(), skills: [{ category: 'Languages', items: ['English (native)', 'French'] }, { category: 'Programming Languages', items: ['Python', 'Java'] }] };
    expect(addSkills(doc, ['Go', 'Docker']).doc.skills).toEqual([
      { category: 'Languages', items: ['English (native)', 'French'] },
      { category: 'Programming Languages', items: ['Python', 'Java', 'Go'] },
      { category: 'Tools', items: ['Docker'] },
    ]);
  });

  it('starts a skills section when there is none', () => {
    const doc = { ...sampleResumeDoc(), skills: [], order: ['experience'] };
    const next = addSkills(doc, ['Docker', 'Python']).doc;
    expect(next.skills).toEqual([{ category: '', items: ['Docker', 'Python'] }]);
    expect(next.order).toContain('skills');
  });
});

describe('resumeToLatex', () => {
  it('reads back as the same resume', () => {
    const doc = sampleResumeDoc();
    const back = read(resumeToLatex(doc));
    expect(back.basics).toMatchObject({ name: doc.basics.name, email: doc.basics.email, phone: doc.basics.phone, location: doc.basics.location });
    expect(back.experience).toEqual(doc.experience);
    expect(back.education).toEqual(doc.education);
    expect(back.projects).toEqual(doc.projects);
    expect(back.skills).toEqual(doc.skills);
    expect(back.extras).toEqual(doc.extras);
  });

  it('escapes everything LaTeX would act on', () => {
    expect(escapeLatex('100% of $5 & C# a_b {x} ~ ^ \\input')).toBe(
      '100\\% of \\$5 \\& C\\# a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}input',
    );
    const doc = sampleResumeDoc();
    doc.experience[0]!.bullets = ['\\write18{rm -rf} 50% \\end{document}', '[Bracketed] first'];
    doc.basics.links = ['https://x.example/a b}\\input{/etc/passwd}'];
    const tex = resumeToLatex(doc);
    expect(tex).not.toMatch(/\\write18|\\input\{\/etc/);
    expect(tex.match(/\\end\{document\}/g)).toHaveLength(1);
    // An item can't start with a bracket: LaTeX would read it as the item's label.
    expect(tex).toContain('\\item {}[Bracketed] first');
  });

  it('says when a resume needs a newer LaTeX engine', () => {
    const doc = sampleResumeDoc();
    expect(resumeToLatex(doc)).toMatch(/^\\documentclass\[letterpaper/);
    expect(resumeToLatex(doc, { pageSize: 'a4' })).toContain('a4paper');
    doc.basics.name = 'محمد';
    expect(resumeToLatex(doc)).toMatch(/^% This resume has letters pdfLaTeX can't set/);
  });
});

describe('editLatex', () => {
  it('adds skills to the person’s own file and touches nothing else', () => {
    const { doc } = addSkills(read(OWN), ['Kubernetes', 'Go']);
    const edit = editLatex(OWN, doc)!;
    const changed = edit.tex.split('\n').filter((line, i) => line !== OWN.split('\n')[i]);
    expect(changed).toEqual([
      expect.stringContaining('\\textbf{Languages}{: Java, Python, C/C++, SQL, TypeScript, Go}'),
      expect.stringContaining('\\textbf{Developer Tools}{: Git, Docker, AWS, Kubernetes}'),
    ]);
    expect(edit.done).toEqual(['Added Go to your skills under Languages', 'Added Kubernetes to your skills under Developer Tools']);
    expect(edit.todo).toEqual([]);
  });

  it('rewords, reorders and drops bullets, keeping bold where the words remain', () => {
    const doc = read(OWN);
    const [first, second] = doc.experience[0]!.bullets;
    doc.experience[0]!.bullets = [second!, 'Built a telemetry pipeline in Go & Kafka that handles 40% more events'];
    const edit = editLatex(OWN, doc)!;
    expect(edit.tex).toContain('\\textbf{Go} \\& \\textbf{Kafka} that handles 40\\% more events');
    const back = read(edit.tex);
    expect(back.experience[0]!.bullets).toEqual(doc.experience[0]!.bullets);
    expect(back.experience.slice(1)).toEqual(doc.experience.slice(1));
    expect(latexToText(edit.tex)).not.toContain(first!);
  });

  it('works with CV classes', () => {
    const { doc } = addSkills(read(MODERN), ['Kubernetes']);
    doc.experience[0]!.bullets = ['Wrote Python services that run 40 robots', 'Built an internal dashboard in TypeScript and React'];
    const edit = editLatex(MODERN, doc)!;
    expect(edit.todo).toEqual([]);
    expect(edit.tex).toContain('\\item Wrote Python services that run 40 robots\n\\item Built an internal dashboard in \\emph{TypeScript} and React\n\\end{itemize}}');
    expect(edit.tex).toContain('\\cvitem{Tools}{Docker, Git, Linux, Kubernetes}');
  });

  it('says what it couldn’t place instead of guessing', () => {
    const doc = read(OWN);
    const gone = doc.projects.shift()!;
    doc.summary = 'Developer who ships.';
    doc.experience[0]!.bullets = ['Something that shares nothing with what was there', ...doc.experience[0]!.bullets];
    const edit = editLatex(OWN, doc)!;
    expect(edit.todo).toEqual([
      expect.stringContaining('by hand'),
      `Your tailored version leaves out “${gone.name}”. It is still in this file.`,
      'Add this summary if you want it: “Developer who ships.”',
    ]);
    expect(edit.tex).toBe(OWN);
  });

  it('hands back an unchanged resume’s file as it was', () => {
    expect(editLatex(OWN, read(OWN))).toEqual({ tex: OWN, done: [], todo: [] });
  });
});
