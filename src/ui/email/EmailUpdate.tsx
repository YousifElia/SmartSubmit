/**
 * Confirming a status update from one email, in the toolbar popup and in the
 * dashboard: what the email says, the application it's about, and the change,
 * which the person can adjust. Nothing changes until they press the button,
 * and nothing of the email is kept.
 */
import { useMemo, useState } from 'react';
import { Check, Mail } from 'lucide-react';
import {
  chosen,
  describe,
  formatWhen,
  KIND_LABELS,
  matchApplications,
  patchFor,
  propose,
  readEmail,
  type EmailMessage,
  type Proposal,
} from '@/core/jobs/email';
import { JOB_STATUSES, statusLabel } from '@/core/jobs/status';
import { send } from '@/core/messages';
import type { Job, JobStatus } from '@/core/types';
import { Button, cx } from '@/ui/kit';

const pad = (n: number) => String(n).padStart(2, '0');
/** A moment as an <input type="date"> or "datetime-local"> value, here. */
const inputValue = (at: number, withTime: boolean) => {
  const d = new Date(at);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
};
/** An input's value back to a moment: a day alone is noon, as the tracker keeps days. */
const fromInput = (value: string, withTime: boolean): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return new Date(Number(y), Number(mo) - 1, Number(d), withTime && h ? Number(h) : 12, withTime && mi ? Number(mi) : 0).getTime();
};

const jobName = (job: Job) => [job.company, job.title].filter(Boolean).join(' – ') || 'Untitled application';

export function EmailUpdate({
  message,
  jobs,
  compact,
  onUpdated,
  onOpenJob,
}: {
  message: EmailMessage;
  jobs: Job[];
  /** The narrow popup. */
  compact?: boolean;
  onUpdated?: (job: Job) => void;
  /** Show the updated application, after the change. */
  onOpenJob?: (job: Job) => void;
}) {
  const now = useMemo(() => Date.now(), []);
  const reading = useMemo(() => readEmail(message, now), [message, now]);
  const sentAt = message.sentAt ?? now;
  const candidates = useMemo(() => matchApplications(message, jobs), [message, jobs]);
  const others = useMemo(() => {
    const matched = new Set(candidates.map((c) => c.job.id));
    return jobs.filter((j) => !matched.has(j.id)).sort((a, b) => (b.appliedAt ?? b.capturedAt) - (a.appliedAt ?? a.capturedAt));
  }, [candidates, jobs]);

  const [jobId, setJobId] = useState(candidates[0]?.job.id ?? '');
  const job = jobs.find((j) => j.id === jobId) ?? null;
  const suggested: Proposal | null = job ? propose(job, reading, sentAt) : null;

  // What the person changed: the status and the day. Picking another
  // application starts again from what's suggested for it.
  const [edits, setEdits] = useState<{
    jobId: string;
    status?: JobStatus;
    at?: number;
  }>({ jobId });
  const mine = edits.jobId === jobId ? edits : { jobId };
  const suggestedStatus = suggested?.type === 'status' ? suggested.status : (job?.status ?? 'applied');
  const suggestedAt = suggested && suggested.type !== 'none' ? suggested.at : (reading.scheduledAt ?? sentAt);
  const status = mine.status ?? suggestedStatus;
  const at = mine.at ?? suggestedAt;
  const edited = mine.status !== undefined || mine.at !== undefined;
  const proposal: Proposal | null = job && suggested ? (edited ? chosen(job, suggested, status, at) : suggested) : null;
  const withTime = reading.hasTime;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Job | null>(null);

  const apply = async () => {
    if (!job || !proposal) return;
    const patch = patchFor(job, proposal);
    if (!patch) return;
    setBusy(true);
    setError('');
    try {
      const updated = await send('job.update', { id: job.id, patch });
      if (!updated) throw new Error('That application is no longer tracked.');
      setDone(updated);
      onUpdated?.(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The application couldn’t be updated.');
    } finally {
      setBusy(false);
    }
  };

  const text = compact ? 'text-[13px]' : 'text-sm';
  const select =
    'block w-full rounded-lg border-0 bg-white px-2.5 py-1.5 text-[13px] text-ink shadow-sm outline-none ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600';
  const label = 'mb-1 block text-xs font-medium text-slate-600';

  if (done) {
    return (
      <div className="space-y-3" data-testid="email-update-done">
        <p className={cx('flex items-start gap-2 leading-relaxed text-emerald-700', text)}>
          <Check size={16} className="mt-0.5 shrink-0" />
          <span>
            Updated <span className="font-medium">{jobName(done)}</span>. It’s now “{statusLabel(done.status)}”.
          </span>
        </p>
        {onOpenJob && (
          <Button size="sm" className="w-full" onClick={() => onOpenJob(done)}>
            Open this application
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="email-update">
      <div className="rounded-lg bg-slate-50 px-3 py-2">
        <p className="flex items-center gap-1.5 truncate text-xs text-slate-500">
          <Mail size={12} className="shrink-0" />
          <span className="truncate">
            {message.fromName || message.fromAddress || 'Unknown sender'}
            {message.sentAt ? ` · ${formatWhen(message.sentAt, now)}` : ''}
          </span>
        </p>
        {message.subject && <p className={cx('mt-0.5 line-clamp-2 font-medium text-ink', text)}>{message.subject}</p>}
      </div>

      <div>
        <p className={cx('text-slate-700', text)}>
          This email says: <span className="font-semibold text-ink">{KIND_LABELS[reading.kind]}</span>
        </p>
        {reading.evidence && (
          <blockquote className="mt-1 line-clamp-3 border-l-2 border-slate-200 pl-2 text-xs italic leading-relaxed text-slate-500">
            {reading.evidence}
          </blockquote>
        )}
      </div>

      {jobs.length === 0 ? (
        <p className={cx('leading-relaxed text-slate-500', text)}>
          You aren’t tracking any applications yet. Applications you autofill, or add from a job list, show up here.
        </p>
      ) : (
        <>
          <div>
            <label className={label} htmlFor="email-update-job">
              Application
            </label>
            <select id="email-update-job" className={select} value={jobId} onChange={(e) => setJobId(e.target.value)}>
              {candidates.length === 0 && <option value="">Choose the application…</option>}
              {candidates.length > 0 && (
                <optgroup label="From this email">
                  {candidates.map(({ job: j }) => (
                    <option key={j.id} value={j.id}>
                      {jobName(j)} ({statusLabel(j.status)})
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={candidates.length > 0 ? 'Other applications' : 'Your applications'}>
                {others.map((j) => (
                  <option key={j.id} value={j.id}>
                    {jobName(j)} ({statusLabel(j.status)})
                  </option>
                ))}
              </optgroup>
            </select>
            {candidates.length === 0 && (
              <p className="mt-1 text-xs leading-relaxed text-slate-500">No tracked application matches this email. Choose the one it’s about.</p>
            )}
          </div>

          {job && (
            <div className={cx('grid gap-2', compact ? 'grid-cols-1' : 'grid-cols-2')}>
              <div>
                <label className={label} htmlFor="email-update-status">
                  Status
                </label>
                <select
                  id="email-update-status"
                  className={select}
                  value={status}
                  onChange={(e) =>
                    setEdits({
                      ...mine,
                      jobId,
                      status: e.target.value as JobStatus,
                    })
                  }
                >
                  {JOB_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                      {s.value === job.status ? ' (now)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="email-update-date">
                  {at <= now
                    ? 'On'
                    : status === 'oa' || (status === job.status && suggested?.type === 'step' && suggested.stage === 'oa')
                      ? 'Due by'
                      : 'Booked for'}
                </label>
                <input
                  id="email-update-date"
                  type={withTime ? 'datetime-local' : 'date'}
                  className={select}
                  value={inputValue(at, withTime)}
                  onChange={(e) => {
                    const next = fromInput(e.target.value, withTime);
                    if (next !== null) setEdits({ ...mine, jobId, at: next });
                  }}
                />
              </div>
            </div>
          )}

          {job && proposal && (
            <p
              className={cx('leading-relaxed', proposal.type === 'none' ? 'text-slate-500' : 'text-slate-700', text)}
              data-testid="email-update-change"
            >
              {describe(job, proposal, now)}
            </p>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}
          <Button
            variant="primary"
            className="w-full"
            busy={busy}
            disabled={!job || !proposal || proposal.type === 'none'}
            onClick={() => void apply()}
          >
            Update application
          </Button>
        </>
      )}
    </div>
  );
}
