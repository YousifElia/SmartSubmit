/**
 * A resume as LaTeX source: one plain column with real headings, using only
 * packages every LaTeX install and Overleaf have. Compiles with pdfLaTeX,
 * XeLaTeX or LuaLaTeX.
 */
import { displayLink, sectionOrder } from '../pdf/resumeTemplate';
import type { ResumeDoc } from '../types';

const SPECIAL: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  '%': '\\%',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '<': '\\textless{}',
  '>': '\\textgreater{}',
  '|': '\\textbar{}',
  '"': '\\textquotedbl{}',
  '“': '``',
  '”': "''",
  '‘': '`',
  '’': "'",
  '–': '--',
  '—': '---',
  '…': '\\ldots{}',
  '•': '\\textbullet{}',
  '·': '\\textperiodcentered{}',
  '→': '$\\rightarrow$',
  '×': '$\\times$',
  '≥': '$\\geq$',
  '≤': '$\\leq$',
  '≈': '$\\approx$',
  '±': '$\\pm$',
  '−': '$-$',
  '°': '\\textdegree{}',
  '€': '\\texteuro{}',
  '£': '\\pounds{}',
  '™': '\\texttrademark{}',
  '®': '\\textregistered{}',
  '©': '\\copyright{}',
  '\u00a0': '~',
};

/** Text as LaTeX prints it, with every character that means something to LaTeX escaped. */
export function escapeLatex(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\u2028-\u202f\ufeff]/g, (c) => (c === '\u202f' || c === '\u2028' ? ' ' : ''))
    .replace(/[\\{}$&#_%~^<>|"“”‘’–—…•·→×≥≤≈±−°€£™®©\u00a0]/g, (c) => SPECIAL[c] ?? c);
}

/** A web address inside \href: only what ends or breaks the argument needs escaping. */
const escapeUrl = (url: string): string => url.trim().replace(/[\\{}\s]/g, (c) => encodeURIComponent(c)).replace(/([%#&_])/g, '\\$1');

const dates = (start: string, end: string): string => {
  const [a, b] = [start.trim(), end.trim()];
  return escapeLatex(a && b && a !== b ? `${a} – ${b}` : a || b);
};

const PREAMBLE = (paper: string) => String.raw`\documentclass[${paper},11pt]{article}
\usepackage{iftex}
\ifPDFTeX
  \usepackage[T1]{fontenc}
  \usepackage[utf8]{inputenc}
  \usepackage{lmodern}
  \input{glyphtounicode}
  \pdfgentounicode=1
\else
  \usepackage{fontspec}
\fi
\usepackage[margin=0.65in]{geometry}
\usepackage{titlesec}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}

\pagestyle{empty}
\setlength{\parindent}{0pt}
\raggedbottom
\titleformat{\section}{\large\bfseries}{}{0em}{}[\titlerule]
\titlespacing*{\section}{0pt}{9pt}{5pt}
\setlist[itemize]{leftmargin=1.2em, itemsep=1pt, topsep=2pt, parsep=0pt}

% One line, or two, with something on the left and something on the right.
\newcommand{\entryline}[2]{#1\hfill #2\par}
\newcommand{\entry}[4]{#1\hfill #2\\ #3\hfill #4\par}
`;

/** The whole document, ready to compile. */
export function resumeToLatex(doc: ResumeDoc, options: { pageSize: 'letter' | 'a4' } = { pageSize: 'letter' }): string {
  const out: string[] = [PREAMBLE(options.pageSize === 'a4' ? 'a4paper' : 'letterpaper'), '\\begin{document}', ''];
  const e = escapeLatex;
  const bullets = (items: string[]) => {
    const kept = items.map((i) => i.trim()).filter(Boolean);
    if (kept.length === 0) return;
    out.push('\\begin{itemize}', ...kept.map((i) => `  \\item ${safeItem(e(i))}`), '\\end{itemize}');
  };
  /** An entry's heading: one line, or two. Each is a pair of texts, left and right. */
  const heading = (first: [string, string], second: [string, string]) =>
    out.push(second[0] || second[1] ? `\\entry{${first[0]}}{${first[1]}}\n  {${second[0]}}{${second[1]}}` : `\\entryline{${first[0]}}{${first[1]}}`);
  const italic = (text: string) => (text ? `\\textit{${text}}` : '');

  const contact = [
    doc.basics.email.trim() && `\\href{mailto:${escapeUrl(doc.basics.email)}}{${e(doc.basics.email.trim())}}`,
    e(doc.basics.phone.trim()),
    e(doc.basics.location.trim()),
    ...doc.basics.links.filter((l) => l.trim()).map((l) => `\\href{${escapeUrl(/^[a-z][a-z0-9+.-]*:/i.test(l.trim()) ? l : `https://${l.trim()}`)}}{${e(displayLink(l))}}`),
  ].filter(Boolean);
  out.push('\\begin{center}');
  if (doc.basics.name.trim()) out.push(`  {\\LARGE\\bfseries ${e(doc.basics.name.trim())}}\\\\[3pt]`);
  if (contact.length) out.push(`  ${contact.join(' \\textbar{} ')}`);
  out.push('\\end{center}');

  for (const key of sectionOrder(doc)) {
    out.push('');
    switch (key) {
      case 'summary':
        out.push('\\section*{Summary}', `${e(doc.summary.trim())}\\par`);
        break;
      case 'education':
        out.push('\\section*{Education}');
        doc.education.forEach((x, i) => {
          if (i) out.push('\\smallskip');
          const [school, degree] = [x.school.trim(), x.degree.trim()];
          heading([`\\textbf{${e(school || degree)}}`, e(x.location.trim())], [school ? italic(e(degree)) : '', italic(dates(x.start, x.end))]);
          bullets(x.details);
        });
        break;
      case 'experience':
        out.push('\\section*{Experience}');
        doc.experience.forEach((x, i) => {
          if (i) out.push('\\smallskip');
          const [title, company] = [x.title.trim(), x.company.trim()];
          heading([`\\textbf{${e(title || company)}}`, dates(x.start, x.end)], [title ? italic(e(company)) : '', italic(e(x.location.trim()))]);
          bullets(x.bullets);
        });
        break;
      case 'projects':
        out.push('\\section*{Projects}');
        doc.projects.forEach((x, i) => {
          if (i) out.push('\\smallskip');
          heading([`\\textbf{${e(x.name.trim())}}${x.subtitle.trim() ? ` \\textbar{} ${italic(e(x.subtitle.trim()))}` : ''}`, dates(x.start, x.end)], ['', '']);
          bullets(x.bullets);
        });
        break;
      case 'skills':
        out.push('\\section*{Skills}');
        for (const g of doc.skills) {
          const items = g.items.map((s) => s.trim()).filter(Boolean);
          if (items.length) out.push(`${g.category.trim() ? `\\textbf{${e(g.category.trim())}:} ` : ''}${e(items.join(', '))}\\par`);
        }
        break;
      default: {
        const extra = doc.extras.find((x) => `extra:${x.title}` === key);
        if (!extra) break;
        out.push(`\\section*{${e(extra.title)}}`);
        if (extra.items.length === 1) out.push(`${e(extra.items[0]!.trim())}\\par`);
        else bullets(extra.items);
      }
    }
  }
  out.push('', '\\end{document}', '');
  const body = out.join('\n');
  // pdfLaTeX's fonts cover Latin scripts; anything else needs one of the newer engines.
  return /[^\u0000-\u024f\u1e00-\u1eff\u2010-\u2027]/.test(body)
    ? `% This resume has letters pdfLaTeX can't set. Compile it with XeLaTeX or LuaLaTeX\n% (in Overleaf: Menu, Compiler), with a font that has them: \\setmainfont{...}.\n${body}`
    : body;
}

/** An item that starts with "[" would be read as the item's label. */
export const safeItem = (text: string): string => (text.startsWith('[') ? `{}${text}` : text);
