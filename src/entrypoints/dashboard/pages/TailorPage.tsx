/**
 * Tailoring a resume to one job: see how the resume in use does against the
 * posting's keywords, tick the missing ones you have, run it on a model or
 * through claude.ai, review what changed, then save it as a version for that
 * application, as a PDF or as LaTeX.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Braces, Cpu, Eye, ListPlus, MessageSquareQuote, ShieldCheck, Sparkles, Square, Trash2 } from 'lucide-react';
import { providerInfo } from '@/core/ai/catalog';
import { handoffText } from '@/core/ai/prompts';
import { AiError, isOnline, readyClient } from '@/core/ai/providers';
import { runTailor } from '@/core/ai/run';
import { readTailorReply, type TailorReply } from '@/core/ai/schema';
import { addable, addKeywordsOnly, judgeTailor, planTailor } from '@/core/ai/tailor';
import { matchResume, mentions, resumeText, wordingToMatch, type MatchReport } from '@/core/jobs/keywords';
import { send, type TailorResult, type TailorStrength } from '@/core/messages';
import { looksStructured } from '@/core/resume/heuristics';
import { rateResume } from '@/core/resume/rating';
import * as db from '@/core/storage/db';
import type { Job, Resume, ResumeDoc, TailorChange, TailoredResume } from '@/core/types';
import { newId } from '@/core/util/id';
import { Handoff } from '@/ui/ai/Handoff';
import { OllamaOriginsHelp } from '@/ui/ai/AiSetup';
import { Badge, Button, Card, cx, EmptyState, Notice, PageHeader, Segmented, SelectField, Spinner } from '@/ui/kit';
import { useCollection, useLive, useSettings } from '@/ui/hooks';
import { Chips, MissingKeywords } from '@/ui/resumes/Keywords';
import { LatexDialog } from '@/ui/resumes/LatexDialog';
import { PdfPreview } from '@/ui/resumes/PdfPreview';
import { RatingView } from '@/ui/resumes/Rating';
import { ResumeEditor } from '@/ui/resumes/ResumeEditor';

const STRENGTHS: { value: TailorStrength; label: string; hint: string }[] = [
  { value: 'light', label: 'Light', hint: 'Reorders for relevance and adjusts a few words. Your wording stays.' },
  { value: 'balanced', label: 'Balanced', hint: 'Rephrases bullets toward the posting’s language and trims what matters least.' },
  { value: 'strong', label: 'Strong', hint: 'Rewrites bullets and the summary around what this role needs most.' },
];

type Engine = 'model' | 'claude';

/** How a saved version was made, for its line in the list. */
function madeWith(via: TailoredResume['via']): string {
  if (via === 'claude-handoff') return 'Claude';
  if (via === 'manual') return 'keywords added by hand';
  return providerInfo(via)?.name ?? 'a model';
}

type Wording = { posting: string; resume: string }[];

/** The posting's keywords against the chosen resume, with the missing ones to tick. */
function KeywordSummary({ report, wording, have, onToggle }: { report: MatchReport; wording: Wording; have: ReadonlySet<string>; onToggle: (name: string) => void }) {
  if (report.matched.length + report.missing.length === 0) {
    return <p className="mt-4 text-xs text-slate-500">SmartSubmit found no skills or tools named in this posting, so tailoring works from its wording alone.</p>;
  }
  return (
    <div className="mt-5 space-y-4 text-[13px]" data-testid="keywords">
      {report.missing.length > 0 && (
        <div>
          <p className="text-sm font-medium text-ink">Missing from this resume</p>
          <p className="mb-2.5 mt-0.5 text-xs leading-relaxed text-slate-500">
            {addable(report.missing).length > 0
              ? 'Tick the ones you really have, and they’re added to your skills. The rest are left out. Ones on your profile are ticked already.'
              : 'The posting asks for these.'}
          </p>
          <MissingKeywords missing={report.missing} have={have} onToggle={onToggle} />
        </div>
      )}
      {report.matched.length > 0 && (
        <div data-testid="keywords-matched">
          <p className="mb-1.5 text-sm font-medium text-ink">Already in it</p>
          <Chips keywords={report.matched} tone="green" />
        </div>
      )}
      {wording.length > 0 && (
        <p className="text-xs text-slate-500" data-testid="wording">
          Named differently: {wording.map((w) => `${w.resume} → ${w.posting}`).join(', ')}. Tailoring uses the posting’s name.
        </p>
      )}
    </div>
  );
}

function ScoreChange({ before, after }: { before: MatchReport; after: MatchReport }) {
  const delta = after.score - before.score;
  const had = new Set(before.matched.map((k) => k.name));
  const has = new Set(after.matched.map((k) => k.name));
  const gained = after.matched.filter((k) => !had.has(k.name));
  const lost = before.matched.filter((k) => !has.has(k.name));
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 text-sm">
        <span className="tabular-nums text-slate-500">{before.score}%</span>
        <ArrowRight size={15} className="text-slate-400" />
        <span className="text-2xl font-semibold tabular-nums text-ink" data-testid="tailored-score">
          {after.score}%
        </span>
        <Badge tone={delta > 0 ? 'green' : delta < 0 ? 'red' : 'neutral'}>
          {delta > 0 ? `+${delta}` : delta} points
        </Badge>
        <span className="text-xs text-slate-500">keyword match with the posting</span>
      </div>
      {gained.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px]" data-testid="keywords-gained">
          <span className="text-slate-600">Now names:</span>
          <Chips keywords={gained} tone="green" />
        </p>
      )}
      {lost.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px]" data-testid="keywords-lost">
          <span className="text-slate-600">No longer names (your original did; put them back below if they matter):</span>
          <Chips keywords={lost} tone="amber" />
        </p>
      )}
    </div>
  );
}

function Changes({ changes }: { changes: TailorChange[] }) {
  if (changes.length === 0) return <p className="text-[13px] text-slate-500">The model didn’t list its changes. Compare the sections below with your original.</p>;
  return (
    <ul className="space-y-3">
      {changes.map((change, i) => (
        <li key={i} className="rounded-lg bg-slate-50 p-3 text-[13px] ring-1 ring-slate-200/70">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{change.section || 'Change'}</p>
          {change.before && <p className="mt-1 text-slate-500 line-through decoration-slate-300">{change.before}</p>}
          {change.after && <p className="mt-1 text-ink">{change.after}</p>}
          {change.reason && <p className="mt-1 text-xs italic text-slate-500">{change.reason}</p>}
        </li>
      ))}
    </ul>
  );
}

function Versions({ job, versions, resumes, onPreview, onLatex }: { job: Job; versions: TailoredResume[]; resumes: Resume[]; onPreview: (t: TailoredResume) => void; onLatex: (t: TailoredResume) => void }) {
  if (versions.length === 0) return null;
  return (
    <Card title="Saved versions for this job">
      <ul className="space-y-2">
        {versions.map((t) => {
          const inUse = job.resumeRef?.kind === 'tailored' && job.resumeRef.id === t.id;
          return (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70" data-testid="tailored-version">
              <div className="text-[13px]">
                <span className="font-medium text-ink">From “{resumes.find((r) => r.id === t.resumeId)?.name ?? 'a deleted resume'}”</span>
                <span className="text-slate-500">
                  {' '}
                  · {new Date(t.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ·{' '}
                  {madeWith(t.via)}
                </span>
                {inUse && (
                  <span className="ml-2">
                    <Badge tone="green">Attached to this application</Badge>
                  </span>
                )}
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" icon={<Eye size={14} />} onClick={() => onPreview(t)}>
                  Preview
                </Button>
                <Button variant="ghost" size="sm" icon={<Braces size={14} />} onClick={() => onLatex(t)}>
                  LaTeX
                </Button>
                {!inUse && (
                  <Button variant="ghost" size="sm" onClick={() => void send('job.update', { id: job.id, patch: { resumeRef: { kind: 'tailored', id: t.id } } })}>
                    Use for this application
                  </Button>
                )}
                <Button variant="ghost" size="sm" aria-label="Delete this version" icon={<Trash2 size={14} />} onClick={() => void db.remove('tailored', t.id)} />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function TailorPage({ jobId, navigate }: { jobId?: string; navigate: (route: string) => void }) {
  const jobs = useCollection('jobs');
  const resumeRecords = useCollection('resumes');
  const tailoredRecords = useCollection('tailored');
  const [settings] = useSettings();
  const profile = useLive(
    () => db.getProfile(),
    (c) => c.kind === 'record' && c.collection === 'profile',
  );

  const job = jobs?.find((r) => r.id === jobId)?.data ?? null;
  const resumes = useMemo(() => (resumeRecords ?? []).map((r) => r.data).sort((a, b) => Number(b.isDefault) - Number(a.isDefault)), [resumeRecords]);
  const versions = useMemo(
    () => (tailoredRecords ?? []).map((r) => r.data).filter((t) => t.jobId === jobId).sort((a, b) => b.createdAt - a.createdAt),
    [tailoredRecords, jobId],
  );

  const [resumeId, setResumeId] = useState('');
  const [strength, setStrength] = useState<TailorStrength>('balanced');
  const [engine, setEngine] = useState<Engine | ''>('');
  const [phase, setPhase] = useState<'setup' | 'running' | 'handoff' | 'review'>('setup');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [result, setResult] = useState<(TailorResult & { was: MatchReport }) | null>(null);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [latex, setLatex] = useState<{ doc: ResumeDoc; resumeId: string } | null>(null);
  const [edited, setEdited] = useState<ResumeDoc | null>(null);
  const [savedId, setSavedId] = useState('');
  const [preview, setPreview] = useState<{ title: string; doc?: ResumeDoc; tailoredId?: string } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const client = settings ? readyClient(settings.ai) : null;
  const chosenEngine: Engine = engine || (client ? 'model' : 'claude');
  // Start from the resume this application uses, or the one its tailored version came from.
  const attached = job?.resumeRef?.kind === 'tailored' ? (versions.find((t) => t.id === job.resumeRef?.id) ?? null) : null;
  const inUseId = attached?.resumeId ?? (job?.resumeRef?.kind === 'resume' ? job.resumeRef.id : '');
  const resume = resumes.find((r) => r.id === resumeId) ?? resumes.find((r) => r.id === inUseId) ?? resumes[0] ?? null;

  useEffect(() => () => abort.current?.abort(), []);

  const base = useMemo(() => (job && resume ? planTailor(resume, job, strength) : null), [job, resume, strength]);
  const before = base?.before ?? null;
  // The missing keywords the person has: what they ticked, else what their profile lists.
  const have = useMemo(() => {
    const listed = `, ${(profile?.skills ?? []).join(', ')},`;
    return new Set(addable(base?.before.missing ?? []).map((k) => k.name).filter((name) => ticked[name] ?? mentions(name, listed)));
  }, [base, profile, ticked]);
  const plan = useMemo(() => (job && resume ? planTailor(resume, job, strength, [...have]) : null), [job, resume, strength, have]);
  const rating = useMemo(() => (base && looksStructured(base.original) ? rateResume(base.original, base.before) : null), [base]);
  const current = edited ?? result?.doc ?? null;
  const after = useMemo(() => (current && base ? matchResume(base.keywords, resumeText(current, '')) : null), [base, current]);
  const ratingAfter = useMemo(() => (current && after ? rateResume(current, after) : null), [current, after]);
  const attachedMatch = useMemo(() => (attached && base ? matchResume(base.keywords, resumeText(attached.doc, '')) : null), [attached, base]);
  const wording = useMemo(() => (job && base ? wordingToMatch(base.before.matched, job.description, base.originalText) : []), [job, base]);

  if (!jobs || !resumeRecords || !tailoredRecords || !settings) return <Spinner className="h-6 w-6 text-slate-400" />;

  if (!job) {
    const candidates = jobs.map((r) => r.data).filter((j) => j.blocks.length > 0);
    return (
      <>
        <PageHeader title="Tailor a resume" description="Pick the job to tailor for. Jobs appear here once you autofill or save them from the SmartSubmit panel." />
        {candidates.length === 0 ? (
          <EmptyState icon={<Sparkles size={18} />} title="No saved jobs yet">
            Open a job application, then use “Tailor resume” in the SmartSubmit panel.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {candidates.map((j) => (
              <li key={j.id}>
                <button type="button" onClick={() => navigate(`/tailor/${j.id}`)} className="w-full rounded-xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200/70 hover:ring-brand-300">
                  <p className="text-sm font-semibold text-ink">{j.title}</p>
                  <p className="text-[13px] text-slate-500">{[j.company, j.location].filter(Boolean).join(' · ')}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  const accept = (reply: TailorReply, via: TailoredResume['via']) => {
    if (!plan || !resume) return;
    setResult({ ...judgeTailor(plan, reply), was: plan.before, resumeId: resume.id, via });
    setEdited(null);
    setSavedId('');
    setError(null);
    setPhase('review');
  };

  const runModel = async () => {
    if (!client || !plan) return;
    const { provider } = settings.ai;
    if (provider === 'none') return;
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setProgress(0);
    setPhase('running');
    try {
      accept(await runTailor(client, plan.prompt, { signal: controller.signal, onProgress: setProgress }), provider);
    } catch (e) {
      setPhase('setup');
      if (!(e instanceof AiError && e.kind === 'cancelled')) setError(e as Error);
    } finally {
      abort.current = null;
    }
  };

  const save = async () => {
    if (!result || !resume || !current) return;
    const record: TailoredResume = {
      id: newId(),
      resumeId: result.resumeId,
      jobId: job.id,
      doc: current,
      changes: result.changes,
      gaps: result.gaps,
      via: result.via,
      createdAt: Date.now(),
    };
    await db.put('tailored', record.id, record);
    await send('job.update', { id: job.id, patch: { resumeRef: { kind: 'tailored', id: record.id } } });
    setSavedId(record.id);
  };

  const gaps = (() => {
    const fromModel = result?.gaps ?? [];
    // Missing before and after: a keyword tailoring dropped is a loss (shown above), not a gap.
    const fromKeywords = after?.missing.filter((k) => k.kind === 'hard' && !!result?.was.missing.some((b) => b.name === k.name)).map((k) => k.name) ?? [];
    const seen = new Set<string>();
    return [...fromKeywords, ...fromModel].filter((g) => {
      const key = g.toLowerCase();
      if (seen.has(key) || [...seen].some((s) => key.includes(s))) return false;
      seen.add(key);
      return true;
    });
  })();

  return (
    <>
      <button type="button" onClick={() => navigate('/jobs')} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-500 hover:text-ink">
        <ArrowLeft size={14} /> Applications
      </button>
      <PageHeader title="Tailor your resume" description={`For ${job.title || 'this job'}${job.company ? ` at ${job.company}` : ''}. Nothing is invented: wording and order change, the facts stay yours, and only keywords you tick are added.`} />

      <div className="space-y-6">
        {resumes.length === 0 ? (
          <Notice>
            Add a resume first.{' '}
            <button type="button" className="font-medium text-brand-700 underline" onClick={() => navigate('/resumes')}>
              Go to Resumes
            </button>
          </Notice>
        ) : phase !== 'review' ? (
          <Card>
            <div className="grid gap-5 sm:grid-cols-2">
              <SelectField label="Resume to start from" placeholder={null} value={resume?.id ?? ''} onChange={setResumeId} options={resumes.map((r) => ({ value: r.id, label: r.name }))} />
              {before && (
                <div>
                  <p className="mb-1.5 text-[13px] font-medium text-slate-700">Keyword match now</p>
                  <p className="text-2xl font-semibold tabular-nums text-ink" data-testid="score-before">
                    {before.score}%
                  </p>
                  {attachedMatch && resume?.id === attached?.resumeId && (
                    <p className="mt-1 text-xs text-slate-500" data-testid="attached-match">
                      The tailored version attached to this application matches {attachedMatch.score}%.
                    </p>
                  )}
                </div>
              )}
            </div>
            {before && <KeywordSummary report={before} wording={wording} have={have} onToggle={(name) => setTicked({ ...ticked, [name]: !have.has(name) })} />}
            {resume && base && !looksStructured(base.original) && (
              <div className="mt-4">
                <Notice tone="amber">
                  SmartSubmit couldn’t find this resume’s sections.{' '}
                  <button type="button" className="font-medium underline" onClick={() => navigate(`/resumes/${resume.id}`)}>
                    Check them on the Resumes page
                  </button>{' '}
                  first, so the result keeps your structure.
                </Notice>
              </div>
            )}
            <div className="mt-5">
              <Segmented<TailorStrength> label="How much to change" value={strength} onChange={(v) => setStrength(v || 'balanced')} options={STRENGTHS} hint={STRENGTHS.find((s) => s.value === strength)?.hint} />
            </div>
            <div className="mt-5">
              <p className="mb-1.5 text-[13px] font-medium text-slate-700">Use</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    {
                      value: 'model',
                      icon: <Cpu size={17} />,
                      title: client ? (providerInfo(settings.ai.provider)?.name ?? 'Your model') : 'A free model',
                      body: client ? `Automatic, with ${client.model}. ${isOnline(settings.ai) ? 'Sends this resume, without your contact details, and the posting.' : 'Stays on your computer.'}` : 'Not set up yet. It takes a free key and a minute.',
                    },
                    { value: 'claude', icon: <MessageSquareQuote size={17} />, title: 'Claude', body: 'Copy and paste, on claude.ai or in Claude in Chrome, using your plan.' },
                  ] as const
                ).map((option) => {
                  const disabled = option.value === 'model' && !client;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={disabled}
                      aria-pressed={chosenEngine === option.value}
                      onClick={() => setEngine(option.value)}
                      className={cx(
                        'flex gap-3 rounded-xl p-3 text-left ring-1 transition-colors',
                        chosenEngine === option.value ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white ring-slate-200 hover:ring-slate-300',
                        disabled && 'cursor-not-allowed opacity-60',
                      )}
                    >
                      <span className="mt-0.5 text-brand-600">{option.icon}</span>
                      <span>
                        <span className="block text-sm font-medium text-ink">{option.title}</span>
                        <span className="block text-xs text-slate-500">
                          {option.body}{' '}
                          {disabled && (
                            <span role="link" tabIndex={0} className="font-medium text-brand-700 underline" onClick={() => navigate('/ai')}>
                              Set one up
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {phase === 'running' ? (
              <div className="mt-6 flex items-center gap-3">
                <Spinner className="h-5 w-5 text-brand-600" />
                <span className="text-sm text-slate-600" aria-live="polite">
                  {progress > 0 ? `Writing… ${progress.toLocaleString()} characters so far` : `Waiting for the model to start…${isOnline(settings.ai) ? '' : ' one on your computer can take a minute.'}`}
                </span>
                <Button size="sm" icon={<Square size={13} />} onClick={() => abort.current?.abort()}>
                  Stop
                </Button>
              </div>
            ) : phase === 'handoff' && plan ? (
              <div className="mt-6 border-t border-slate-100 pt-5">
                <Handoff request={handoffText(plan.prompt)} onReply={(reply) => accept(readTailorReply(reply), 'claude-handoff')} replyLabel="Review the changes" />
              </div>
            ) : (
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Button variant="primary" icon={<Sparkles size={15} />} disabled={!plan} onClick={() => (chosenEngine === 'model' ? void runModel() : setPhase('handoff'))}>
                  Tailor resume
                </Button>
                {plan && plan.confirmed.length > 0 && (
                  <Button icon={<ListPlus size={15} />} onClick={() => accept(addKeywordsOnly(plan), 'manual')}>
                    Just add {plan.confirmed.length === 1 ? plan.confirmed[0] : `the ${plan.confirmed.length} ticked keywords`}, no AI
                  </Button>
                )}
              </div>
            )}
            {error &&
              (error instanceof AiError && error.kind === 'origin' ? (
                <div className="mt-4">
                  <OllamaOriginsHelp />
                </div>
              ) : (
                <div className="mt-4">
                  <Notice tone="red">{error.message}</Notice>
                </div>
              ))}
          </Card>
        ) : null}

        {phase !== 'review' && rating && (
          <Card title="How this resume rates for this job" description="The keywords above are half of it.">
            <RatingView rating={rating} />
          </Card>
        )}

        {phase === 'review' && result && current && after && (
          <>
            <Card
              title="Review the tailored resume"
              description="Edit anything below before saving. The PDF is built from exactly what you see."
              actions={
                <>
                  <Button icon={<Eye size={15} />} onClick={() => setPreview({ title: 'Tailored resume (preview)', doc: current })}>
                    Preview PDF
                  </Button>
                  <Button icon={<Braces size={15} />} onClick={() => setLatex({ doc: current, resumeId: result.resumeId })}>
                    LaTeX
                  </Button>
                  <Button variant="ghost" onClick={() => setPhase('setup')}>
                    Start over
                  </Button>
                </>
              }
            >
              <ScoreChange before={result.was} after={after} />
              {result.confirmed.length > 0 && (
                <p className="mt-3 text-[13px] text-slate-600" data-testid="keywords-added">
                  Added because you said you have {result.confirmed.length === 1 ? 'it' : 'them'}: {result.confirmed.join(', ')}. Be ready to talk about {result.confirmed.length === 1 ? 'it' : 'each'} in an interview.
                </p>
              )}
              {(result.removed.length > 0 || result.restored.length > 0) && (
                <div className="mt-4">
                  <Notice tone="amber">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <ShieldCheck size={15} /> SmartSubmit kept the facts to what your resume says
                    </p>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5" data-testid="guard-notes">
                      {result.removed.map((r) => (
                        <li key={`r-${r}`}>Took out: {r}</li>
                      ))}
                      {result.restored.map((r) => (
                        <li key={`p-${r}`}>Put back as in your original: {r}</li>
                      ))}
                    </ul>
                  </Notice>
                </div>
              )}
              {gaps.length > 0 && (
                <div className="mt-4">
                  <Notice tone="sky">
                    <p className="font-semibold">The posting asks for things your resume doesn’t show</p>
                    <p className="mt-0.5">They were left out on purpose. If you have one of them, start over and tick it, or add it below.</p>
                    <p className="mt-1.5" data-testid="gaps">
                      {gaps.join(', ')}
                    </p>
                  </Notice>
                </div>
              )}
            </Card>

            {ratingAfter && (
              <Card title="How it rates for this job">
                <RatingView rating={ratingAfter} before={rating} />
              </Card>
            )}

            <Card title="What changed">
              <Changes changes={result.changes} />
            </Card>

            <ResumeEditor doc={current} onChange={(doc) => setEdited(doc)} />

            <Card>
              {savedId ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Badge tone="green">Saved and attached to this application</Badge>
                  <span className="text-[13px] text-slate-600">The SmartSubmit panel will attach this version when you autofill this job.</span>
                  <Button icon={<Eye size={15} />} onClick={() => setPreview({ title: 'Tailored resume', tailoredId: savedId })}>
                    Download PDF
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="primary" onClick={() => void save()}>
                    Save and use for this application
                  </Button>
                  <span className="text-xs text-slate-500">Your original resume is not changed.</span>
                </div>
              )}
            </Card>
          </>
        )}

        <Versions job={job} versions={versions} resumes={resumes} onPreview={(t) => setPreview({ title: 'Tailored resume', tailoredId: t.id })} onLatex={(t) => setLatex({ doc: t.doc, resumeId: t.resumeId })} />
      </div>

      {latex && <LatexDialog doc={latex.doc} resumeId={latex.resumeId} pageSize={settings.pdf.pageSize} company={job.company} onClose={() => setLatex(null)} />}

      {preview && (
        <PdfPreview
          title={preview.title}
          load={() =>
            preview.tailoredId
              ? send('resume.file', { kind: 'tailored', id: preview.tailoredId, company: job.company })
              : send('pdf.resume', { doc: preview.doc! })
          }
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}
