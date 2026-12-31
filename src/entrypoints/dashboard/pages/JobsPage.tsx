import { useEffect, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, Download, ExternalLink, FileDown, ListFilter, Mail, Search, Sparkles, Trash2, UsersRound, X } from 'lucide-react';
import { jobsToCsv } from '@/core/jobs/csv';
import { applicationFlow, applications, pickedJobs, type FlowPick } from '@/core/jobs/flow';
import { groupJobs, type GroupPick } from '@/core/jobs/insights';
import { rangePhrase, rangeStart, withinRange } from '@/core/jobs/range';
import { isApplied, isClosed, JOB_STATUSES, ROUNDS, STATUS_GROUPS, statusLabel, stepsReached } from '@/core/jobs/status';
import { send, type JobMatch } from '@/core/messages';
import { fullName } from '@/core/referrals/linkedin';
import { rankForRole } from '@/core/referrals/match';
import { ratingTone } from '@/core/resume/rating';
import { SITE_NAMES, type SiteId } from '@/core/sites';
import * as db from '@/core/storage/db';
import type { Job, JobStatus, Resume, RichBlock, TailoredResume } from '@/core/types';
import { downloadBase64, downloadText } from '@/ui/download';
import { EmailDialog } from '@/ui/email/EmailDialog';
import { Badge, Button, cx, EmptyState, Modal, Notice, PageHeader, SelectField, Spinner, TextArea, TextField } from '@/ui/kit';
import { useCollection, useConnections, usePeopleAt, useSettings } from '@/ui/hooks';
import { Chips, MissingKeywords } from '@/ui/resumes/Keywords';
import { ApplicationFlowCard, useChartSettings } from './ApplicationFlow';
import { TimingCard, WhatWorksCard } from './Insights';

/** Applications picked in the charts to list: a part of the flow chart, or a group of those compared. */
type Picked = { flow: FlowPick } | { group: GroupPick };

type Filter = 'all' | 'active' | 'applied' | 'oa' | 'interviews' | 'offers' | 'closed';

const FILTERS: { value: Filter; label: string; test: (status: JobStatus) => boolean }[] = [
  { value: 'all', label: 'All', test: () => true },
  { value: 'active', label: 'In progress', test: (s) => !isClosed(s) },
  { value: 'applied', label: 'Applied', test: (s) => s === 'applied' },
  { value: 'oa', label: 'OA', test: (s) => s === 'oa' },
  { value: 'interviews', label: 'Interviews', test: (s) => s === 'screen' || (ROUNDS as JobStatus[]).includes(s) },
  { value: 'offers', label: 'Offers', test: (s) => s === 'offer' || s === 'accepted' || s === 'declined' },
  { value: 'closed', label: 'Closed', test: (s) => s === 'rejected' || s === 'ghosted' || s === 'withdrawn' },
];

const matches = (filter: Filter, job: Job) => (FILTERS.find((f) => f.value === filter) ?? FILTERS[0]!).test(job.status);

function day(ms: number | null): string {
  return ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

/** A time as the value of a date field, the day it falls on here: "2026-12-20". Empty for none. */
function dateValue(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A date field's value as a time: midday that day, so it stays the same day an hour or two away. Null unless a full, likely date. */
function dateTime(value: string): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return null;
  const [year, month, date] = parts.slice(1).map(Number) as [number, number, number];
  if (year < 1970) return null;
  const at = new Date(year, month - 1, date, 12);
  return at.getMonth() === month - 1 ? at.getTime() : null;
}

/** A day the user can correct. Saved when they leave the field; left empty, it's not known, unless it has to be. */
function DateField({ label, at, required, onSave }: { label: string; at: number | null; required?: boolean; onSave: (at: number) => void }) {
  const [value, setValue] = useState(dateValue(at));
  const editing = useRef(false);
  // Keeps up with changes made elsewhere, unless it's being typed in.
  useEffect(() => {
    if (!editing.current) setValue(dateValue(at));
  }, [at]);
  const save = () => {
    editing.current = false;
    const next = value ? dateTime(value) : required ? null : 0;
    if (next === null) setValue(dateValue(at));
    else if (dateValue(next) !== dateValue(at)) onSave(next);
  };
  // A day typed in is kept even when the details close before the field is left.
  const saveOnClose = useRef(save);
  saveOnClose.current = save;
  useEffect(
    () => () => {
      if (editing.current) saveOnClose.current();
    },
    [],
  );
  return <TextField type="date" label={label} value={value} onChange={setValue} onFocus={() => (editing.current = true)} onBlur={save} />;
}

/** When it was applied to, when it reached each step since, and when it ended. */
function StepDates({ job }: { job: Job }) {
  const [settings] = useSettings();
  if (!isApplied(job.status)) return null;
  const ahead = isClosed(job.status)
    ? ''
    : settings?.reminders.upcoming
      ? ' Put one that’s booked on its day ahead and you’ll be reminded the day before.'
      : ' Put one that’s booked on its day ahead; Reminders in Settings can tell you the day before.';
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-slate-500">Dates</legend>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <DateField label="Applied" at={job.appliedAt} required onSave={(appliedAt) => void send('job.update', { id: job.id, patch: { appliedAt } })} />
        {stepsReached(job).map(({ stage, at }) => (
          <DateField key={stage} label={statusLabel(stage)} at={at} onSave={(day) => void send('job.update', { id: job.id, patch: { reached: { [stage]: day } } })} />
        ))}
        {isClosed(job.status) && (
          <DateField
            key={`ended-${job.status}`}
            label={statusLabel(job.status)}
            at={job.endedAt ?? 0}
            onSave={(endedAt) => void send('job.update', { id: job.id, patch: { endedAt } })}
          />
        )}
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
        Each starts as the day the status changed. Change it if it happened on another day.{ahead}
      </p>
    </fieldset>
  );
}

function scoreTone(score: number): 'green' | 'amber' | 'red' {
  return score >= 70 ? 'green' : score >= 45 ? 'amber' : 'red';
}

function resumeLabel(job: Job, resumes: Resume[], tailored: TailoredResume[]): string {
  const ref = job.resumeRef;
  if (!ref) return '';
  if (ref.kind === 'resume') return resumes.find((r) => r.id === ref.id)?.name ?? 'Deleted resume';
  const t = tailored.find((x) => x.id === ref.id);
  return t ? `${resumes.find((r) => r.id === t.resumeId)?.name ?? 'Resume'} (tailored)` : 'Tailored resume';
}

/** The job description, rendered as plain elements (never as HTML). */
export function Description({ blocks }: { blocks: RichBlock[] }) {
  if (blocks.length === 0) return <p className="text-sm italic text-slate-500">The description could not be read from the posting.</p>;
  return (
    <div className="space-y-2 text-[13.5px] leading-relaxed text-slate-700">
      {blocks.map((block, i) => {
        if (block.type === 'heading') {
          return (
            <h4 key={i} className="pt-2 text-sm font-semibold text-ink">
              {block.text}
            </h4>
          );
        }
        const runs = block.runs.map((run, j) => (
          <span key={j} className={cx(run.bold && 'font-semibold text-ink', run.italic && 'italic')}>
            {run.text}
          </span>
        ));
        if (block.type === 'bullet') {
          return (
            <p key={i} className="relative pl-5" style={{ marginLeft: block.level * 18 }}>
              <span className="absolute left-1 text-slate-400">{block.level === 0 ? '•' : '–'}</span>
              {runs}
            </p>
          );
        }
        return <p key={i}>{runs}</p>;
      })}
    </div>
  );
}

/** Whichever resume is in use for the job against its posting: tailored versions included. */
function MatchPanel({ job, resumes, tailored, onTailor }: { job: Job; resumes: Resume[]; tailored: TailoredResume[]; onTailor: () => void }) {
  const versions = tailored.filter((t) => t.jobId === job.id).sort((a, b) => b.createdAt - a.createdAt);
  const options = [
    ...versions.map((t) => ({
      value: `tailored:${t.id}`,
      label: `Tailored ${day(t.createdAt)}${job.resumeRef?.kind === 'tailored' && job.resumeRef.id === t.id ? ' (in use)' : ''}`,
    })),
    ...resumes.map((r) => ({ value: `resume:${r.id}`, label: `${r.name}${job.resumeRef?.kind === 'resume' && job.resumeRef.id === r.id ? ' (in use)' : ''}` })),
  ];
  const inUse = job.resumeRef ? `${job.resumeRef.kind}:${job.resumeRef.id}` : '';
  const fallback = resumes.find((r) => r.isDefault) ?? resumes[0];
  const [chosen, setChosen] = useState('');
  const value = [chosen, inUse, fallback ? `resume:${fallback.id}` : ''].find((v) => options.some((o) => o.value === v)) ?? '';
  const [report, setReport] = useState<JobMatch | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!value || job.blocks.length === 0) return;
    let alive = true;
    setError('');
    const at = value.indexOf(':');
    send('job.match', { jobId: job.id, resume: { kind: value.slice(0, at) as 'resume' | 'tailored', id: value.slice(at + 1) } }).then(
      (r) => alive && setReport(r),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : 'Could not compare.'),
    );
    return () => {
      alive = false;
    };
  }, [job.id, job.blocks.length, value]);

  if (job.blocks.length === 0) return null;
  if (options.length === 0) return <Notice>Add a resume to see how well it matches this job’s keywords.</Notice>;

  return (
    <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[13px] font-semibold text-ink">Keyword match</p>
          <p className="text-xs text-slate-500">How many of the skills and terms this posting asks for appear in a resume.</p>
        </div>
        <SelectField
          wrapClassName="w-56"
          aria-label="Resume to compare"
          placeholder={null}
          value={value}
          onChange={setChosen}
          options={options}
        />
      </div>
      {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
      {report && (
        <div className="mt-3 space-y-4">
          <div className="flex items-center gap-3">
            <span data-testid="match-score" className={cx('text-2xl font-semibold tabular-nums', { green: 'text-emerald-600', amber: 'text-amber-600', red: 'text-red-600' }[scoreTone(report.score)])}>
              {report.score}%
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-brand-600" style={{ width: `${report.score}%` }} />
            </div>
          </div>
          {report.missing.length > 0 && (
            <div>
              <p className="mb-2 text-[13px] font-medium text-slate-700">Missing from this resume</p>
              <MissingKeywords missing={report.missing} />
              {report.missing.some((k) => k.kind === 'hard') && (
                <Button size="sm" className="mt-3" icon={<Sparkles size={14} />} onClick={onTailor}>
                  Add the ones you have
                </Button>
              )}
            </div>
          )}
          {report.matched.length > 0 && (
            <div className="text-[13px]">
              <p className="mb-1.5 font-medium text-slate-700">Already in it</p>
              <Chips keywords={report.matched} tone="green" />
            </div>
          )}
          {report.matched.length + report.missing.length === 0 && <p className="text-[13px] text-slate-500">No skills or tools were recognised in this posting.</p>}
          {report.rating && (
            <div className="border-t border-slate-200/70 pt-3 text-[13px]" data-testid="job-rating">
              <p className="flex items-center gap-2 font-medium text-slate-700">
                Resume rating for this job: <span className="tabular-nums text-ink">{report.rating.score} / 100</span> <Badge tone={ratingTone(report.rating.score)}>{report.rating.label}</Badge>
              </p>
              {report.rating.top.length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-slate-600">
                  {report.rating.top.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Who the user knows where this job is, and whom to ask first. */
function PeopleThere({ job, onAsk }: { job: Job; onAsk: () => void }) {
  const connections = useConnections();
  const people = usePeopleAt()(job.company);
  if (!connections || !job.company.trim()) return null;
  const best = rankForRole(people, job.title)[0];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 text-[13px] ring-1 ring-slate-200/70" data-testid="people-there">
      {best ? (
        <p className="min-w-0 text-slate-600">
          <span className="font-semibold text-ink">
            You know {people.length === 1 ? 'someone' : `${people.length} people`} at {job.company}.
          </span>{' '}
          Ask {fullName(best.connection)} first{best.connection.position && `, ${best.connection.position}`}: {best.reason.charAt(0).toLowerCase() + best.reason.slice(1)}.
        </p>
      ) : (
        <p className="text-slate-600">None of your LinkedIn connections work at {job.company}.</p>
      )}
      <Button size="sm" icon={<UsersRound size={14} />} onClick={onAsk}>
        {best ? 'Ask for a referral' : 'Find someone'}
      </Button>
    </div>
  );
}

function JobDetails({ job, resumes, tailored, onClose, navigate }: { job: Job; resumes: Resume[]; tailored: TailoredResume[]; onClose: () => void; navigate: (route: string) => void }) {
  const [notes, setNotes] = useState(job.notes);
  const [title, setTitle] = useState(job.title);
  const [company, setCompany] = useState(job.company);
  const [location, setLocation] = useState(job.location);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (notes !== job.notes || title !== job.title || company !== job.company || location !== job.location) {
      await send('job.update', { id: job.id, patch: { notes, title, company, location } });
    }
  };

  return (
    <Modal
      open
      wide
      onClose={() => {
        void save();
        onClose();
      }}
      title={[job.title, job.company].filter(Boolean).join(' at ') || 'Job'}
      footer={
        <>
          <Button
            icon={<FileDown size={15} />}
            busy={busy}
            disabled={job.blocks.length === 0}
            onClick={async () => {
              setBusy(true);
              try {
                const file = await send('pdf.job', { jobId: job.id });
                if (file) downloadBase64(file.base64, file.mime, file.name);
              } finally {
                setBusy(false);
              }
            }}
          >
            Posting PDF
          </Button>
          <Button icon={<ExternalLink size={15} />} onClick={() => void send('tab.open', { url: job.url })}>
            Open posting
          </Button>
          <Button
            icon={<UsersRound size={15} />}
            onClick={() => {
              void save();
              navigate(`/referrals/${job.id}`);
            }}
          >
            Find a referral
          </Button>
          <Button
            variant="primary"
            icon={<Sparkles size={15} />}
            disabled={job.blocks.length === 0}
            onClick={() => {
              void save();
              navigate(`/tailor/${job.id}`);
            }}
          >
            Tailor a resume
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Job title" value={title} onChange={setTitle} onBlur={() => void save()} />
          <TextField label="Company" value={company} onChange={setCompany} onBlur={() => void save()} />
          <TextField label="Location" value={location} onChange={setLocation} onBlur={() => void save()} />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
          <span>From {SITE_NAMES[job.site as SiteId] ?? 'the web'}</span>
          <span>Saved {day(job.capturedAt)}</span>
          {job.resumeRef && <span>Resume: {resumeLabel(job, resumes, tailored)}</span>}
        </div>
        <StepDates job={job} />
        <TextArea label="Notes" rows={3} placeholder="Contacts, interview dates, follow-ups…" value={notes} onChange={setNotes} onBlur={() => void save()} />
        <PeopleThere
          job={job}
          onAsk={() => {
            void save();
            navigate(`/referrals/${job.id}`);
          }}
        />
        <MatchPanel
          job={job}
          resumes={resumes}
          tailored={tailored}
          onTailor={() => {
            void save();
            navigate(`/tailor/${job.id}`);
          }}
        />
        <div>
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-slate-500">Job description</h3>
          <Description blocks={job.blocks} />
        </div>
      </div>
    </Modal>
  );
}

export function JobsPage({ jobId = '', navigate }: { jobId?: string; navigate: (route: string) => void }) {
  const jobRecords = useCollection('jobs');
  const resumeRecords = useCollection('resumes');
  const tailoredRecords = useCollection('tailored');
  const referralRecords = useCollection('referrals');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(jobId || null);
  const [confirmDelete, setConfirmDelete] = useState<Job | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [chart, setChart] = useChartSettings();
  const [pick, setPick] = useState<Picked | null>(null);
  const notice = useRef<HTMLDivElement>(null);

  const jobs = useMemo(() => (jobRecords ?? []).map((r) => r.data).sort((a, b) => (b.appliedAt ?? b.capturedAt) - (a.appliedAt ?? a.capturedAt)), [jobRecords]);
  const resumes = useMemo(() => (resumeRecords ?? []).map((r) => r.data), [resumeRecords]);
  const tailored = useMemo(() => (tailoredRecords ?? []).map((r) => r.data), [tailoredRecords]);
  const referrals = useMemo(() => (referralRecords ?? []).map((r) => r.data), [referralRecords]);
  const context = useMemo(() => ({ referrals, resumes }), [referrals, resumes]);
  const peopleAt = usePeopleAt();

  // The charts cover the applications sent in the range picked; the list below has them all.
  const sent = useMemo(() => withinRange(jobs, rangeStart(chart.range, chart.since)), [jobs, chart.range, chart.since]);
  const when = rangePhrase(chart.range, chart.since);
  const flows = useMemo(
    () => ({
      all: applicationFlow(sent, { noAnswerAfterDays: chart.noAnswerAfterDays }),
      replied: applicationFlow(sent, { noAnswerAfterDays: chart.noAnswerAfterDays, hideUnanswered: true }),
    }),
    [sent, chart.noAnswerAfterDays],
  );
  const hiding = chart.hideUnanswered && flows.replied.hidden > 0;
  // What's picked in the charts, as the numbers stand now: null once it's gone from them.
  const picked = useMemo(() => {
    if (!pick) return null;
    if ('flow' in pick) return pickedJobs(hiding ? flows.replied : flows.all, pick.flow);
    return groupJobs(sent, pick.group, context);
  }, [pick, flows, hiding, sent, context]);
  const pickedIds = useMemo(() => (picked ? new Set(picked.ids) : null), [picked]);
  useEffect(() => {
    if (pick && !picked) setPick(null);
  }, [pick, picked]);

  const choose = (next: Picked | null) => {
    setPick(next);
    if (next) setFilter('all');
  };
  // Bring the list into view when something is picked, if it's further down the page.
  useEffect(() => {
    const element = notice.current;
    if (!pick || !element) return;
    if (element.getBoundingClientRect().top <= window.innerHeight - 160) return;
    element.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [pick]);

  const visible = (pickedIds ? jobs.filter((j) => pickedIds.has(j.id)) : jobs.filter((j) => matches(filter, j))).filter((j) => {
    const q = query.trim().toLowerCase();
    return !q || `${j.title} ${j.company} ${j.location} ${j.notes}`.toLowerCase().includes(q);
  });
  // A link to one application, as a reminder opens, shows its details.
  useEffect(() => {
    if (jobId) setOpenId(jobId);
  }, [jobId]);
  const open = jobs.find((j) => j.id === openId) ?? null;

  if (!jobRecords) return <Spinner className="h-6 w-6 text-slate-400" />;

  return (
    <>
      <PageHeader
        title="Applications"
        description="Every job you autofill is logged here, and marked as applied when you press the form’s submit button. Change the status as things move along."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button icon={<Mail size={15} />} disabled={jobs.length === 0} onClick={() => setEmailOpen(true)}>
              Update from an email
            </Button>
            <Button
              icon={<Download size={15} />}
              disabled={jobs.length === 0}
              onClick={() => downloadText(jobsToCsv(jobs, resumes, tailored), 'text/csv;charset=utf-8', `smartsubmit-applications-${new Date().toISOString().slice(0, 10)}.csv`)}
            >
              Export CSV
            </Button>
          </div>
        }
      />
      <EmailDialog open={emailOpen} onClose={() => setEmailOpen(false)} jobs={jobs} onOpenJob={(job) => navigate(`/jobs/${job.id}`)} />

      {jobs.length === 0 ? (
        <EmptyState icon={<BriefcaseBusiness size={18} />} title="No applications yet">
          Open a job application and press Autofill in the SmartSubmit panel. The job shows up here, with a copy of its description.
        </EmptyState>
      ) : (
        <>
          <ApplicationFlowCard
            all={flows.all}
            replied={flows.replied}
            hiding={hiding}
            settings={chart}
            onChange={setChart}
            when={when}
            pick={pick && 'flow' in pick ? pick.flow : null}
            onPick={(flow) => choose(flow ? { flow } : null)}
          />
          {flows.all.total > 0 && (
            <div className="mb-6 grid gap-6 xl:grid-cols-3">
              <WhatWorksCard
                className="xl:col-span-2"
                jobs={sent}
                context={context}
                when={when}
                pick={pick && 'group' in pick ? pick.group : null}
                onPick={(group) => choose(group ? { group } : null)}
              />
              <TimingCard jobs={sent} when={when} />
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Filter by status">
              {FILTERS.map((f) => {
                const count = jobs.filter((j) => matches(f.value, j)).length;
                return (
                  <button
                    key={f.value}
                    type="button"
                    role="tab"
                    aria-selected={!picked && filter === f.value}
                    onClick={() => {
                      setFilter(f.value);
                      setPick(null);
                    }}
                    className={cx(
                      'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors',
                      !picked && filter === f.value ? 'bg-white text-brand-700 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-ink',
                    )}
                  >
                    {f.label} <span className="ml-0.5 text-slate-400">{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="relative min-w-[200px] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                aria-label="Search applications"
                placeholder="Search company, title or notes"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="block w-full rounded-lg border-0 bg-white py-2 pl-9 pr-3 text-sm shadow-sm outline-none ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-600"
              />
            </div>
          </div>

          <div role="status" className="sr-only">
            {picked ? `Listing ${applications(picked.ids.length)}: ${picked.label}` : ''}
          </div>
          {picked && (
            <div
              ref={notice}
              data-testid="picked"
              className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-brand-50 py-1.5 pl-3 pr-1.5 text-[13px] text-brand-900 ring-1 ring-inset ring-brand-100"
            >
              <p className="flex min-w-0 items-center gap-2">
                <ListFilter size={15} className="shrink-0 text-brand-600" aria-hidden="true" />
                <span className="truncate">
                  <span className="font-medium">{picked.label}</span>
                  <span className="text-brand-800/80"> · {applications(picked.ids.length)}</span>
                </span>
              </p>
              <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={() => setPick(null)}>
                Show all
              </Button>
            </div>
          )}
          {visible.length === 0 ? (
            <p className="text-sm text-slate-500">No applications match.</p>
          ) : (
            <ul className="space-y-2">
              {visible.map((job) => {
                return (
                  <li key={job.id} data-testid="job-row" className="flex flex-wrap items-center gap-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpenId(job.id)}>
                      <p className="truncate text-sm font-semibold text-ink">{job.title || 'Untitled job'}</p>
                      <p className="truncate text-[13px] text-slate-500">{[job.company, job.location].filter(Boolean).join(' · ')}</p>
                      <p className="mt-1 text-xs text-slate-400">
                        {job.appliedAt ? `Applied ${day(job.appliedAt)}` : `Saved ${day(job.capturedAt)}`}
                        {job.resumeRef ? ` · ${resumeLabel(job, resumes, tailored)}` : ''}
                      </p>
                    </button>
                    {!isClosed(job.status) && peopleAt(job.company).length > 0 && (
                      <button
                        type="button"
                        onClick={() => navigate(`/referrals/${job.id}`)}
                        aria-label={`People you know at ${job.company}: ${peopleAt(job.company).length}`}
                        title="See who to ask for a referral"
                        className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100"
                      >
                        <UsersRound size={12} /> {peopleAt(job.company).length} you know
                      </button>
                    )}
                    {job.score !== null && <Badge tone={scoreTone(job.score)}>{job.score}% match</Badge>}
                    <select
                      aria-label={`Status of ${job.title}`}
                      value={job.status}
                      onChange={(e) => void send('job.update', { id: job.id, patch: { status: e.target.value as JobStatus } })}
                      className="rounded-lg border-0 bg-white py-1.5 pl-3 pr-8 text-[13px] font-medium shadow-sm outline-none ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600"
                    >
                      {STATUS_GROUPS.map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.statuses.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                      {/* A status from a newer version, kept until it's changed here. */}
                      {!JOB_STATUSES.some((s) => s.value === job.status) && <option value={job.status}>{statusLabel(job.status)}</option>}
                    </select>
                    <span className="sr-only">{statusLabel(job.status)}</span>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" aria-label={`Open the posting for ${job.title}`} icon={<ExternalLink size={15} />} onClick={() => void send('tab.open', { url: job.url })} />
                      <Button variant="ghost" size="sm" aria-label={`Delete ${job.title}`} icon={<Trash2 size={15} />} onClick={() => setConfirmDelete(job)} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {open && (
        <JobDetails
          job={open}
          resumes={resumes}
          tailored={tailored}
          onClose={() => {
            setOpenId(null);
            if (jobId) navigate('/jobs');
          }}
          navigate={navigate}
        />
      )}

      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="Remove this application?"
        footer={
          <>
            <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (confirmDelete) {
                  const mutations: db.Mutation[] = [{ op: 'remove', collection: 'jobs', id: confirmDelete.id }];
                  for (const t of tailored) if (t.jobId === confirmDelete.id) mutations.push({ op: 'remove', collection: 'tailored', id: t.id });
                  await db.mutate(mutations);
                }
                setConfirmDelete(null);
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          “{confirmDelete?.title}” at {confirmDelete?.company || 'this company'} will be removed from your tracker, along with its saved
          description and any resume tailored for it.
        </p>
      </Modal>
    </>
  );
}
