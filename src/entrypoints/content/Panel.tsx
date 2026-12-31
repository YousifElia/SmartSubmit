import { useState, useSyncExternalStore } from 'react';
import { Check, ClipboardCopy, Cpu, ExternalLink, FileDown, LoaderCircle, MessageSquareQuote, Minus, Plus, Send, Sparkles, UsersRound, Wand2, X } from 'lucide-react';
import type { TailorResult, TailorStrength } from '@/core/messages';
import type { ReferralStatus } from '@/core/types';
import type { Candidate, FieldResult } from '@/core/autofill/engine';
import { isApplied, statusLabel } from '@/core/jobs/status';
import { SITE_NAMES } from '@/core/sites';
import { havingOf, type Controller, type Draft, type PanelState } from './controller';

function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="ss-panel-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#4f2bcc" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#ss-panel-g)" />
      <rect x="14" y="17" width="24" height="5" rx="2.5" fill="#fff" opacity=".55" />
      <rect x="14" y="29.5" width="15" height="5" rx="2.5" fill="#fff" opacity=".55" />
      <path d="M15.5 45.5l7.2 7 26-27.5" fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function answerText(answer: string | string[]): string {
  return Array.isArray(answer) ? answer.join(', ') : answer;
}

function DraftBox({ uid, draft, controller }: { uid: string; draft: Draft; controller: Controller }) {
  if (draft.state === 'working') {
    return (
      <p className="draft hint">
        <LoaderCircle size={13} className="spin" /> Writing a draft…
      </p>
    );
  }
  if (draft.state === 'error') {
    return (
      <div className="draft">
        <p className="error">{draft.error}</p>
        <button type="button" className="link" onClick={() => controller.dismissDraft(uid)}>
          Dismiss
        </button>
      </div>
    );
  }
  return (
    <div className="draft">
      {draft.state === 'handoff' ? (
        <p className="hint">The request is on your clipboard and claude.ai is open in a new tab. Paste it there, send it, then paste Claude’s answer here.</p>
      ) : null}
      <textarea
        aria-label="Draft answer"
        rows={5}
        value={draft.text}
        placeholder={draft.state === 'handoff' ? 'Paste Claude’s answer here' : ''}
        onChange={(e) => controller.updateDraft(uid, e.target.value)}
      />
      <div className="row">
        <button type="button" className="secondary" disabled={!draft.text.trim()} onClick={() => controller.insertDraft(uid)}>
          Insert into the form
        </button>
        <button type="button" className="link" onClick={() => controller.dismissDraft(uid)}>
          Discard
        </button>
      </div>
    </div>
  );
}

function ResultItem({ result, tone, onJump }: { result: FieldResult; tone: 'green' | 'amber' | 'sky'; onJump: () => void }) {
  return (
    <li>
      <button type="button" className="item" onClick={onJump} title="Show this field">
        <span className={`dot ${tone}`} />
        <span className="text">
          <span className="q">
            {result.label}
            {result.required && tone === 'sky' ? <span className="req"> *</span> : null}
          </span>
          {result.value && tone !== 'sky' ? <span className="v">{result.value}</span> : null}
          {result.note ? <span className="n">{result.note}</span> : null}
        </span>
      </button>
    </li>
  );
}

const REFERRAL_WORDS: Record<ReferralStatus, string> = {
  referred: 'someone referred you',
  agreed: 'someone agreed to refer you',
  asked: 'waiting to hear back',
  'to-ask': 'not asked yet',
  declined: 'declined so far',
};

/** Who the user knows there, as counts: names stay in the dashboard, out of the employer's page. */
function Referrals({ state, controller }: { state: PanelState; controller: Controller }) {
  const summary = state.referrals;
  const company = state.capture?.company;
  if (!summary || !company) return null;
  const people = summary.people === 0 ? '' : summary.people === 1 ? `You know 1 person at ${company}.` : `You know ${summary.people} people at ${company}.`;
  const saved = summary.saved === 0 || !summary.best ? '' : `Referral: ${REFERRAL_WORDS[summary.best]}.`;
  return (
    <div className="referrals" data-testid="panel-referrals">
      <p className="referral-note">{[saved, people].filter(Boolean).join(' ') || `Find someone at ${company} to refer you.`}</p>
      <button type="button" className="secondary" onClick={() => void controller.openReferrals()}>
        <UsersRound size={13} /> {summary.people > 0 && summary.saved === 0 ? 'Ask for a referral' : 'Referrals'}
      </button>
    </div>
  );
}

function JobCard({ state, controller }: { state: PanelState; controller: Controller }) {
  const capture = state.capture;
  if (!capture) return null;
  const job = state.job;
  const match = state.match;
  const meta = [capture.company, capture.location].filter(Boolean).join(' · ');
  const applied = job && isApplied(job.status);
  const appliedOn = job?.appliedAt ? new Date(job.appliedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  const tone = !match ? '' : match.score >= 70 ? 'green' : match.score >= 45 ? 'amber' : 'red';
  return (
    <section className="job" aria-label="This job">
      <p className="job-title">{capture.title || 'This job'}</p>
      {meta ? <p className="job-meta">{meta}</p> : null}
      {match && match.matched.length + match.missing.length > 0 ? (
        <details className="match">
          <summary>
            <span className={`score ${tone}`}>{match.score}%</span>
            <span>
              keyword match with this resume{match.missing.length > 0 ? <b className="missing-count"> · {match.missing.length} missing</b> : null}
            </span>
          </summary>
          {match.missing.length > 0 ? (
            <p className="kw">
              <b>Missing from this resume:</b> {match.missing.map((k) => k.name).join(', ')}
            </p>
          ) : null}
          {match.matched.length > 0 ? (
            <p className="kw">
              <b>Found:</b> {match.matched.map((k) => k.name).join(', ')}
            </p>
          ) : null}
          {match.rating ? (
            <div className="kw" data-testid="panel-rating">
              <b>Resume rating for this job:</b> {match.rating.score} out of 100, {match.rating.label.toLowerCase()}
              {match.rating.top.length > 0 ? (
                <ul className="tips">
                  {match.rating.top.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <p className="kw muted">Have some of the missing ones? Press Tailor below to add them.</p>
        </details>
      ) : capture.blocks.length === 0 ? (
        <p className="job-meta">The description couldn’t be read from this page.</p>
      ) : null}
      <div className="job-actions">
        <button type="button" className="secondary" disabled={state.jobBusy !== '' || capture.blocks.length === 0} onClick={() => void controller.savePostingPdf()}>
          <FileDown size={13} /> Save posting as PDF
        </button>
        {applied ? (
          <span className="tracked">
            <Check size={13} /> {job.status === 'applied' ? `Applied${appliedOn ? ` ${appliedOn}` : ''}` : `${statusLabel(job.status)}${appliedOn ? ` · applied ${appliedOn}` : ''}`}
          </span>
        ) : (
          <button type="button" className="secondary" disabled={state.jobBusy !== ''} onClick={() => void controller.markApplied()}>
            <Send size={13} /> Mark as applied
          </button>
        )}
      </div>
      {job && !applied ? <p className="job-meta">In your tracker as “{statusLabel(job.status)}”.</p> : null}
      <Referrals state={state} controller={controller} />
    </section>
  );
}

function SaveItem({ candidate, controller }: { candidate: Candidate; controller: Controller }) {
  return (
    <li className="save-item">
      <button type="button" className="text" style={{ textAlign: 'left' }} onClick={() => controller.jump(candidate.uid)} title="Show this field">
        <span className="q" style={{ display: 'block', fontWeight: 550 }}>
          {candidate.question}
        </span>
        <span className="v" style={{ display: 'block', color: '#64748b', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {answerText(candidate.answer)}
        </span>
      </button>
      <span className="actions">
        <button type="button" className="secondary" onClick={() => void controller.saveCandidates([candidate.uid])}>
          Save
        </button>
        <button type="button" className="icon-btn" aria-label="Don't save this answer" onClick={() => controller.dismissCandidate(candidate.uid)}>
          <X size={14} />
        </button>
      </span>
    </li>
  );
}

// ───────────────────────────── Tailor ─────────────────────────────

const STRENGTHS: { value: TailorStrength; label: string; hint: string }[] = [
  { value: 'light', label: 'Light', hint: 'Reorders and adjusts a few words. Your wording stays.' },
  { value: 'balanced', label: 'Balanced', hint: 'Rephrases toward the posting’s keywords and trims what matters least.' },
  { value: 'strong', label: 'Strong', hint: 'Rewrites around what this role asks for most.' },
];

const tone = (score: number) => (score >= 70 ? 'green' : score >= 45 ? 'amber' : 'red');

/** How to set tailoring up: a free key, nothing for Claude, or a model on this computer. */
function TailorHelp({ controller, open }: { controller: Controller; open?: boolean }) {
  return (
    <details className="tailor-help" open={open}>
      <summary>How to set it up</summary>
      <p>
        <b>A free key.</b> Automatic, in a few seconds. On SmartSubmit’s AI page, choose Google Gemini and paste a free key from Google AI Studio. Google may
        use what is sent on a free key; SmartSubmit leaves out your name and contact details.
      </p>
      <p>
        <b>Claude.</b> Nothing to install, and no API credits: it uses your own claude.ai plan, free or Pro. SmartSubmit writes the request; you paste it into a
        new chat on claude.ai, or into Claude in Chrome’s side panel, and copy the whole reply back here.
      </p>
      <p>
        <b>A model on your computer.</b> Free and private, with Ollama. The setup page has the steps.
      </p>
      <button type="button" className="link" onClick={() => controller.openDashboard('/ai')}>
        Open the setup page
      </button>
    </details>
  );
}

function TailorReview({ result, busy, controller }: { result: TailorResult; busy: boolean; controller: Controller }) {
  const delta = result.after - result.before;
  const checked = result.removed.length + result.restored.length;
  return (
    <div className="tailor-review" data-testid="tailor-review">
      <p className="tailor-score">
        <span className={`score ${tone(result.before)}`}>{result.before}%</span> → <span className={`score ${tone(result.after)}`}>{result.after}%</span>{' '}
        keyword match ({delta >= 0 ? `+${delta}` : delta})
      </p>
      <p className="kw">
        <b>Resume rating for this job:</b> {result.rating.before} → {result.rating.after} out of 100
      </p>
      {result.confirmed.length > 0 ? (
        <p className="kw">
          <b>Added, as you have them:</b> {result.confirmed.join(', ')}
        </p>
      ) : null}
      {result.gained.length > 0 ? (
        <p className="kw">
          <b>Now names:</b> {result.gained.join(', ')}
        </p>
      ) : null}
      {result.lost.length > 0 ? (
        <p className="kw warn">
          <b>No longer names:</b> {result.lost.join(', ')}. Edit it in the dashboard if they matter.
        </p>
      ) : null}
      {result.gaps.length > 0 ? (
        <p className="kw">
          <b>Asked for, not in your resume (left out):</b> {result.gaps.slice(0, 8).join(', ')}
        </p>
      ) : null}
      {checked > 0 ? (
        <p className="kw warn">
          <b>Kept to your facts:</b> {result.removed.length ? `took out ${result.removed.length} thing${result.removed.length === 1 ? '' : 's'} your resume doesn’t have` : ''}
          {result.removed.length && result.restored.length ? '; ' : ''}
          {result.restored.length ? `put ${result.restored.length} back as written` : ''}.
        </p>
      ) : null}
      {result.changes.length > 0 ? (
        <details className="tailor-changes">
          <summary>
            {result.changes.length} change{result.changes.length === 1 ? '' : 's'}
          </summary>
          <ul>
            {result.changes.slice(0, 12).map((c, i) => (
              <li key={i}>
                {c.after ? <span>{c.after}</span> : <s>{c.before}</s>}
                {c.reason ? <em> {c.reason}</em> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="tailor-actions">
        <button type="button" className="secondary strong" disabled={busy} onClick={() => void controller.useTailored()}>
          <Check size={13} /> Use and attach
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void controller.useTailored('dashboard')}>
          Edit in dashboard
        </button>
        <button type="button" className="link" onClick={() => controller.discardTailored()}>
          Discard
        </button>
      </div>
    </div>
  );
}

/** Beside Attach: what the chosen resume is missing for this job, and tailoring it, with the model set up or Claude. */
function TailorSection({ state, controller }: { state: PanelState; controller: Controller }) {
  const t = state.tailor;
  if (t.phase === 'closed') return null;
  const preview = t.preview;
  const having = havingOf(t);
  return (
    <section className="tailor" aria-label="Tailor your resume" data-testid="panel-tailor">
      <header className="tailor-head">
        <b>Tailor to this job</b>
        <button type="button" className="icon" aria-label="Close Tailor" onClick={() => void controller.toggleTailor()}>
          <X size={14} />
        </button>
      </header>
      {t.error ? <p className="error">{t.error}</p> : null}

      {t.phase === 'setup' ? (
        <>
          {preview ? (
            <>
              <p className="hint">
                From “{preview.resumeName}”. Keyword match now <span className={`score ${tone(preview.before)}`}>{preview.before}%</span>
              </p>
              {preview.matched.length > 0 ? (
                <p className="kw">
                  <b>Already in it:</b> {preview.matched.join(', ')}
                </p>
              ) : null}
              {preview.missing.length > 0 ? (
                <div className="kw" data-testid="panel-missing">
                  <b>Missing.</b> {preview.addable.length > 0 ? 'Tick the ones you really have to add them to your skills:' : preview.missing.join(', ')}
                  {preview.addable.length > 0 ? (
                    <div className="chips">
                      {preview.addable.map((name) => {
                        const on = having.includes(name);
                        return (
                          <button
                            key={name}
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            aria-label={`I have ${name}`}
                            className={`chip${on ? ' on' : ''}`}
                            onClick={() => void controller.toggleHave(name)}
                          >
                            {on ? <Check size={11} /> : <Plus size={11} />} {name}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {preview.addable.length > 0 && preview.missing.length > preview.addable.length ? (
                    <p className="hint">Show in your bullets: {preview.missing.filter((name) => !preview.addable.includes(name)).join(', ')}</p>
                  ) : null}
                </div>
              ) : null}
              <div className="segmented" role="radiogroup" aria-label="How much to change">
                {STRENGTHS.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={t.strength === s.value}
                    className={t.strength === s.value ? 'on' : ''}
                    onClick={() => void controller.setTailorStrength(s.value)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="hint">{STRENGTHS.find((s) => s.value === t.strength)?.hint}</p>
              <div className="tailor-actions">
                {preview.model ? (
                  <button type="button" className="secondary strong" onClick={() => void controller.tailorWithModel()}>
                    <Cpu size={13} /> Tailor with {preview.model}
                  </button>
                ) : null}
                <button type="button" className={`secondary${preview.model ? '' : ' strong'}`} onClick={() => controller.tailorWithClaude()}>
                  <MessageSquareQuote size={13} /> Tailor with Claude
                </button>
                {having.length > 0 ? (
                  <button type="button" className="secondary" disabled={t.busy} onClick={() => void controller.addKeywords()}>
                    <Plus size={13} /> Just add {having.length === 1 ? having[0] : `the ${having.length} keywords`}, no AI
                  </button>
                ) : null}
              </div>
              {preview.online ? <p className="hint">Sends this resume, without your name and contact details, and the posting to {preview.online}.</p> : null}
              {!preview.model ? <p className="hint">No model is set up yet: see below for a free one, or use Claude.</p> : null}
            </>
          ) : !t.error ? (
            <p className="hint loading">
              <LoaderCircle size={13} className="spin" /> Reading the posting…
            </p>
          ) : null}
          <TailorHelp controller={controller} open={!!preview && !preview.model} />
        </>
      ) : null}

      {t.phase === 'running' ? (
        <div className="row" aria-live="polite">
          <LoaderCircle size={14} className="spin" />
          <span className="hint" style={{ flex: 1 }}>
            Tailoring with {preview?.model ?? 'your model'}… {preview?.online ? 'This usually takes under a minute.' : 'A model on your computer can take a minute or two.'}
          </span>
          <button type="button" className="link" onClick={() => controller.stopTailor()}>
            Stop
          </button>
        </div>
      ) : null}

      {t.phase === 'handoff' ? <TailorHandoff copied={t.copied} busy={t.busy} controller={controller} /> : null}

      {t.phase === 'review' && t.result ? <TailorReview result={t.result} busy={t.busy} controller={controller} /> : null}
    </section>
  );
}

/** The claude.ai steps. The pasted reply belongs to this request only: a new one starts empty. */
function TailorHandoff({ copied, busy, controller }: { copied: boolean; busy: boolean; controller: Controller }) {
  const [reply, setReply] = useState('');
  return (
    <ol className="steps">
      <li>
        <button type="button" className="secondary" onClick={() => void controller.copyTailorRequest()}>
          {copied ? <Check size={13} /> : <ClipboardCopy size={13} />} {copied ? 'Copied' : 'Copy the request'}
        </button>
      </li>
      <li>
        <button type="button" className="secondary" onClick={() => controller.openClaude()}>
          <ExternalLink size={13} /> Open Claude
        </button>
        <span className="hint"> Paste it into a new chat and send it. Claude in Chrome’s side panel works too.</span>
      </li>
      <li>
        <span className="hint">Copy Claude’s whole reply and paste it here:</span>
        <textarea aria-label="Claude’s reply" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} />
        <div className="tailor-actions">
          <button type="button" className="secondary strong" disabled={!reply.trim() || busy} onClick={() => void controller.readTailorReply(reply)}>
            Review the changes
          </button>
          <button type="button" className="link" onClick={() => controller.discardTailored()}>
            Back
          </button>
        </div>
      </li>
    </ol>
  );
}

function Body({ state, controller }: { state: PanelState; controller: Controller }) {
  const { snapshot, results, summary, candidates } = state;
  const working = state.phase === 'working';
  const needs = results.filter((r) => r.status === 'unknown' || r.status === 'failed');
  const review = results.filter((r) => r.status === 'review');
  const filled = results.filter((r) => r.status === 'filled');
  const profileEmpty = snapshot ? !snapshot.profile.firstName && !snapshot.profile.email : false;

  return (
    <div className="body">
      {snapshot && (!snapshot.onboarded || profileEmpty) ? (
        <div className="card">
          <h3>Finish setting up</h3>
          <p>Add your details once and SmartSubmit can fill them in here.</p>
          <button type="button" className="secondary" onClick={() => controller.openDashboard(snapshot.onboarded ? '/profile' : '/welcome')}>
            Open setup
          </button>
        </div>
      ) : null}

      <button type="button" className="primary" disabled={working} onClick={() => void controller.autofill()}>
        {working ? <LoaderCircle size={16} className="spin" /> : <Wand2 size={16} />}
        {working ? 'Filling…' : state.phase === 'done' ? 'Autofill again' : 'Autofill this application'}
      </button>

      {snapshot && snapshot.resumes.length > 0 ? (
        <div className="row">
          <label htmlFor="ss-resume">Attach</label>
          <select id="ss-resume" value={controller.resumeChoice()} onChange={(e) => controller.setResume(e.target.value)}>
            {state.tailored.length > 0 ? (
              <optgroup label="Tailored for this job">
                {state.tailored.map((t) => (
                  <option key={t.id} value={`tailored:${t.id}`}>
                    {snapshot.resumes.find((r) => r.id === t.resumeId)?.name ?? 'Resume'}, tailored{' '}
                    {new Date(t.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Your resumes">
              {snapshot.resumes.map((r) => (
                <option key={r.id} value={`resume:${r.id}`}>
                  {r.name}
                  {r.isDefault ? ' (default)' : ''}
                </option>
              ))}
            </optgroup>
            <option value="">No resume</option>
          </select>
          <button
            type="button"
            className={`secondary tailor-toggle${state.tailor.phase !== 'closed' ? ' on' : ''}`}
            aria-expanded={state.tailor.phase !== 'closed'}
            disabled={!state.capture}
            title={state.capture ? 'Tailor this resume to the job’s keywords and qualifications' : 'Waiting for the job posting to be read'}
            onClick={() => void controller.toggleTailor()}
          >
            <Sparkles size={13} /> Tailor
          </button>
        </div>
      ) : snapshot ? (
        <p className="hint">
          No resume added yet.{' '}
          <button type="button" className="link" onClick={() => controller.openDashboard('/resumes')}>
            Add one
          </button>{' '}
          to have it attached for you.
        </p>
      ) : null}

      {snapshot && snapshot.resumes.length > 0 ? <TailorSection state={state} controller={controller} /> : null}

      <JobCard state={state} controller={controller} />

      {working && state.progress && state.progress.total > 0 ? (
        <div>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={state.progress.total} aria-valuenow={state.progress.done}>
            <span style={{ width: `${Math.round((state.progress.done / state.progress.total) * 100)}%` }} />
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            Field {state.progress.done} of {state.progress.total}
          </p>
        </div>
      ) : null}

      {state.error ? <p className="error">{state.error}</p> : null}
      {state.notice ? <p className="notice">{state.notice}</p> : null}

      {state.phase === 'idle' && !working ? (
        <p className="hint">
          {state.fieldCount > 0 ? `${state.fieldCount} questions found on this page. ` : ''}
          You review everything and submit yourself. SmartSubmit never submits for you.
        </p>
      ) : null}

      {state.phase === 'done' && state.results.length === 0 && !state.error ? (
        <p className="error">
          SmartSubmit didn’t find any questions it can fill on this page. If you can see a form here, it’s laid out in a way SmartSubmit doesn’t
          read yet: please report the site.
        </p>
      ) : null}

      {summary && state.phase === 'done' && state.results.length > 0 ? (
        <>
          <div className="stats">
            <div className="stat green">
              <b>{summary.filled}</b>
              <span>Filled</span>
            </div>
            <div className="stat amber">
              <b>{summary.review}</b>
              <span>Check</span>
            </div>
            <div className="stat sky">
              <b>{summary.needsYou}</b>
              <span>Needs you</span>
            </div>
          </div>

          {candidates.length > 0 ? (
            <section className="group">
              <header>
                Save for next time <span className="count">{candidates.length}</span>
                <span className="spacer" />
                {candidates.length > 1 ? (
                  <button type="button" className="link" onClick={() => void controller.saveCandidates(candidates.map((c) => c.uid))}>
                    Save all
                  </button>
                ) : null}
              </header>
              <ul className="items" style={{ gap: 6 }}>
                {candidates.map((c) => (
                  <SaveItem key={c.uid} candidate={c} controller={controller} />
                ))}
              </ul>
            </section>
          ) : null}

          {needs.length > 0 ? (
            <section className="group">
              <header>
                Needs your answer <span className="count">{needs.length}</span>
              </header>
              <ul className="items">
                {needs.map((r) => (
                  <li key={r.uid} className="need">
                    <ul className="items">
                      <ResultItem result={r} tone="sky" onJump={() => controller.jump(r.uid)} />
                    </ul>
                    {state.drafts[r.uid] ? (
                      <DraftBox uid={r.uid} draft={state.drafts[r.uid]!} controller={controller} />
                    ) : controller.canDraft(r.uid) ? (
                      <button type="button" className="draft-btn" onClick={() => void controller.draft(r.uid)}>
                        <Sparkles size={12} /> {state.snapshot?.settings.aiReady ? 'Draft with AI' : 'Draft with Claude'}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {review.length > 0 ? (
            <section className="group">
              <header>
                Check these <span className="count">{review.length}</span>
              </header>
              <ul className="items">
                {review.map((r) => (
                  <ResultItem key={r.uid} result={r} tone="amber" onJump={() => controller.jump(r.uid)} />
                ))}
              </ul>
            </section>
          ) : null}

          {filled.length > 0 ? (
            <details className="group">
              <summary>
                Filled <span className="count">{filled.length}</span>
              </summary>
              <ul className="items">
                {filled.map((r) => (
                  <ResultItem key={r.uid} result={r} tone="green" onJump={() => controller.jump(r.uid)} />
                ))}
              </ul>
            </details>
          ) : null}

          {needs.length === 0 && review.length === 0 && filled.length > 0 ? (
            <p className="notice" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Check size={14} /> Everything recognised was filled. Give it a read before you submit.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function Panel({ controller, onHide }: { controller: Controller; onHide: () => void }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const side = state.snapshot?.settings.panel.side ?? 'right';
  const attention = state.summary ? state.summary.needsYou + state.summary.review + state.candidates.length : 0;

  if (!state.open) {
    return (
      <div className="ss" data-side={side}>
        <button type="button" className="launcher" aria-label="Open SmartSubmit" title="SmartSubmit" onClick={() => controller.setOpen(true)}>
          <Mark size={30} />
          {attention > 0 ? <span className="badge">{attention}</span> : null}
        </button>
      </div>
    );
  }

  return (
    <div className="ss" data-side={side}>
      <div className="panel" role="dialog" aria-label="SmartSubmit">
        <div className="head">
          <Mark size={24} />
          <span className="title">SmartSubmit</span>
          <span className="site">{SITE_NAMES[state.site]}</span>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="Minimise" onClick={() => controller.setOpen(false)}>
            <Minus size={16} />
          </button>
        </div>
        <Body state={state} controller={controller} />
        <div className="foot">
          <button type="button" onClick={() => controller.openDashboard()}>
            Open dashboard
          </button>
          <button
            type="button"
            onClick={() => {
              void controller.hideOnThisSite();
              onHide();
            }}
          >
            Hide on this site
          </button>
        </div>
      </div>
    </div>
  );
}
