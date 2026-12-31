/**
 * A resume as LaTeX: the person's own file with the changes in it when they
 * have one, or SmartSubmit's template.
 */
import { useMemo, useRef, useState } from 'react';
import { Check, ClipboardCopy, Download, ExternalLink, Upload } from 'lucide-react';
import { resumeFileName } from '@/core/pdf/resumeTemplate';
import { editLatex } from '@/core/resume/editLatex';
import { latexToText } from '@/core/resume/latex';
import { resumeToLatex } from '@/core/resume/toLatex';
import * as db from '@/core/storage/db';
import type { ResumeDoc } from '@/core/types';
import { copyText } from '../clipboard';
import { downloadText } from '../download';
import { useLive } from '../hooks';
import { Button, Modal, Notice, Segmented, Spinner } from '../kit';

type Version = 'own' | 'template';

export function LatexDialog({
  doc,
  resumeId,
  pageSize,
  company,
  onClose,
}: {
  doc: ResumeDoc;
  /** The resume it comes from, whose LaTeX (if it has one) the changes go into. */
  resumeId: string;
  pageSize: 'letter' | 'a4';
  company?: string;
  onClose: () => void;
}) {
  const resume = useLive(
    () => db.get('resumes', resumeId),
    (c) => c.kind === 'record' && c.collection === 'resumes',
    [resumeId],
  );
  const [version, setVersion] = useState<Version>('own');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const source = resume?.tex ?? '';
  const edit = useMemo(() => (source ? editLatex(source, doc) : null), [source, doc]);
  const template = useMemo(() => resumeToLatex(doc, { pageSize }), [doc, pageSize]);
  const own = version === 'own' && edit;
  const tex = own ? edit.tex : template;
  const fileName = resumeFileName(doc.basics.name, company).replace(/\.pdf$/, '.tex');

  const attach = async (file: File) => {
    setError('');
    const text = await file.text();
    if (file.size > 1024 * 1024 || latexToText(text).replace(/\s/g, '').length < 40) {
      setError('Too little of a resume could be read from that file. If yours is split over several files, use SmartSubmit’s template instead.');
      return;
    }
    const current = await db.get('resumes', resumeId);
    if (current) await db.put('resumes', resumeId, { ...current, tex: text });
    setVersion('own');
  };

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="LaTeX"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button icon={<Download size={15} />} onClick={() => downloadText(tex, 'application/x-tex', fileName)}>
            Download {fileName}
          </Button>
          <Button
            variant="primary"
            icon={copied ? <Check size={15} /> : <ClipboardCopy size={15} />}
            onClick={async () => {
              setCopied(await copyText(tex));
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? 'Copied' : 'Copy LaTeX'}
          </Button>
        </>
      }
    >
      {resume === undefined ? (
        <Spinner className="h-5 w-5 text-slate-400" />
      ) : (
        <div className="space-y-4">
          {edit && (
            <Segmented<Version>
              label="Which file"
              value={version}
              onChange={(v) => setVersion(v || 'own')}
              options={[
                { value: 'own', label: 'Your LaTeX, edited' },
                { value: 'template', label: 'SmartSubmit’s template' },
              ]}
              hint={own ? 'Your own file and layout, with the changes put in.' : 'A plain one-column layout that applicant tracking systems read well.'}
            />
          )}
          {source && !edit && <Notice tone="amber">The changes couldn’t be put into your own LaTeX file safely, so this is SmartSubmit’s template.</Notice>}
          {own && edit.done.length > 0 && (
            <Notice tone="green">
              <ul className="list-disc space-y-0.5 pl-4" data-testid="latex-done">
                {edit.done.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Notice>
          )}
          {own && edit.todo.length > 0 && (
            <Notice tone="amber">
              <p className="font-semibold">To do by hand</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4" data-testid="latex-todo">
                {edit.todo.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Notice>
          )}
          <textarea
            readOnly
            aria-label="LaTeX source"
            rows={18}
            spellCheck={false}
            value={tex}
            onFocus={(e) => e.target.select()}
            className="block w-full rounded-lg bg-ink px-3 py-2.5 font-mono text-[12px] leading-relaxed text-slate-100 outline-none focus:ring-2 focus:ring-brand-500"
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-slate-600">
            <span>
              To get a PDF, paste it into a new project on{' '}
              <a className="inline-flex items-center gap-1 font-medium text-brand-700 underline" href="https://www.overleaf.com/project" target="_blank" rel="noreferrer">
                Overleaf <ExternalLink size={11} />
              </a>{' '}
              or compile it with pdfLaTeX.
            </span>
            {resume && (
              <Button size="sm" icon={<Upload size={14} />} onClick={() => input.current?.click()}>
                {source ? 'Replace your .tex file' : 'Use your own .tex file'}
              </Button>
            )}
            <input
              ref={input}
              type="file"
              accept=".tex,application/x-tex,text/x-tex"
              className="hidden"
              data-testid="tex-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void attach(file);
                e.target.value = '';
              }}
            />
          </div>
          {!source && <p className="text-xs text-slate-500">If you wrote this resume in LaTeX, add its .tex file and SmartSubmit puts the changes into your own layout.</p>}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
      )}
    </Modal>
  );
}
