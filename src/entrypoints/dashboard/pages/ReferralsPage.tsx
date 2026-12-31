/**
 * Referrals: find someone you know at the company a job is with, ask them,
 * and keep track of who said yes. People you know come from LinkedIn's own
 * export of your connections; SmartSubmit never visits LinkedIn for you.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ClipboardCopy, ExternalLink, Pencil, Plus, Search, Sparkles, Trash2, Upload, UserRoundSearch, UsersRound } from 'lucide-react';
import { AiError, readyClient } from '@/core/ai/providers';
import { isClosed } from '@/core/jobs/status';
import { jobKeywords, matchResume, resumeText } from '@/core/jobs/keywords';
import { educationByRecency } from '@/core/profile';
import { fullName, linkedinSearches, readConnectionsFile } from '@/core/referrals/linkedin';
import { byProgress, connectionsAt, groupByCompany, indexConnections, normalizeCompany, rankForRole, referralsAt, referrerAt, type Ranked } from '@/core/referrals/match';
import {
  CHANNELS,
  finishMessage,
  messagePrompt,
  pickPrompt,
  pickSchema,
  readPicks,
  templateMessage,
  type Channel,
  type MessageInput,
  type ReferralJob,
} from '@/core/referrals/message';
import { parseResumeText } from '@/core/resume/heuristics';
import * as db from '@/core/storage/db';
import type { Connection, Connections, Job, Profile, Referral, ReferralStatus } from '@/core/types';
import { newId } from '@/core/util/id';
import { Handoff } from '@/ui/ai/Handoff';
import { copyText } from '@/ui/clipboard';
import { useCollection, useConnections, useLive, useSettings } from '@/ui/hooks';
import { Badge, Button, Card, EmptyState, Modal, Notice, PageHeader, Segmented, SelectField, Spinner, TextArea, TextField } from '@/ui/kit';

const STATUSES: { value: ReferralStatus; label: string; tone: 'neutral' | 'brand' | 'green' | 'amber' | 'red' }[] = [
  { value: 'to-ask', label: 'To ask', tone: 'neutral' },
  { value: 'asked', label: 'Asked', tone: 'brand' },
  { value: 'agreed', label: 'Agreed to refer', tone: 'green' },
  { value: 'referred', label: 'Referred me', tone: 'green' },
  { value: 'declined', label: 'Declined', tone: 'red' },
];

const statusOf = (s: ReferralStatus) => STATUSES.find((x) => x.value === s) ?? STATUSES[0]!;

function useProfile(): Profile | undefined {
  return useLive(
    () => db.getProfile(),
    (c) => c.kind === 'record' && c.collection === 'profile',
  );
}

function connectedOn(text: string): string {
  const time = Date.parse(text);
  return Number.isNaN(time) ? text : new Date(time).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

async function saveReferral(referral: Referral): Promise<void> {
  await db.put('referrals', referral.id, referral);
}

// ───────────────────────────── Connections ─────────────────────────────

const STALE_DAYS = 90;
const DOWNLOAD_PAGE = 'https://www.linkedin.com/mypreferences/d/download-my-data';

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{n}</span>
      <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-slate-600">
        <p className="text-sm font-medium text-ink">{title}</p>
        <div className="mt-1.5">{children}</div>
      </div>
    </li>
  );
}

function ConnectionsCard({ connections }: { connections: Connections | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const items = readConnectionsFile(file.name, new Uint8Array(await file.arrayBuffer()));
      if (items.length === 0) throw new Error('That file lists no connections.');
      await db.mutate([{ op: 'connections', value: { importedAt: Date.now(), items } }]);
      setGuide(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That file could not be read.');
    } finally {
      setBusy(false);
    }
  };
  const days = connections ? Math.floor((Date.now() - connections.importedAt) / 86_400_000) : 0;
  const choose = () => input.current?.click();
  return (
    <Card
      title={connections ? 'Your LinkedIn connections' : 'Connect LinkedIn'}
      description="See who you know at each company you apply to, and who to ask for a referral."
      actions={
        connections && (
          <>
            <Button variant="ghost" icon={<Trash2 size={15} />} onClick={() => void db.mutate([{ op: 'connections', value: null }])}>
              Remove
            </Button>
            <Button onClick={() => setGuide(!guide)}>{guide ? 'Hide steps' : 'Update'}</Button>
          </>
        )
      }
    >
      <input
        ref={input}
        type="file"
        accept=".csv,.zip,text/csv,application/zip"
        className="hidden"
        data-testid="connections-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = '';
        }}
      />
      {connections && (
        <p className="text-[13px] text-slate-600" data-testid="connections-status">
          {connections.items.length.toLocaleString()} connections, imported {new Date(connections.importedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}.
          They stay on this browser: never synced, never in a backup.
        </p>
      )}
      {connections && days > STALE_DAYS && !guide && (
        <div className="mt-3">
          <Notice tone="amber">This list is {Math.floor(days / 30)} months old. People change jobs: press Update to bring in a new copy.</Notice>
        </div>
      )}
      {(!connections || guide) && (
        <div className={connections ? 'mt-5' : ''}>
          <ol className="space-y-4">
            <Step n={1} title="Ask LinkedIn for your connections">
              <a
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-medium text-ink ring-1 ring-inset ring-slate-300 hover:bg-slate-50"
                href={DOWNLOAD_PAGE}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={15} /> Open LinkedIn’s download page
              </a>
              <p className="mt-2">
                Choose the option to pick what you want, tick <b className="font-medium text-ink">Connections</b>, and request the archive.
              </p>
            </Step>
            <Step n={2} title="Download it when LinkedIn emails you">
              <p>Usually within about ten minutes. Keep the .zip as it comes.</p>
            </Step>
            <Step n={3} title="Bring it in here">
              <Button variant="primary" busy={busy} icon={<Upload size={15} />} onClick={choose}>
                Import connections
              </Button>
              <p className="mt-2">The .zip, or the Connections.csv inside it. It’s read on this browser and sent nowhere.</p>
            </Step>
          </ol>
          <p className="mt-4 text-xs leading-relaxed text-slate-500">
            Why not just sign in? LinkedIn gives your connections only to partner companies it approves, and bans extensions that read them off its pages, which can get an account
            restricted. Its own download is the safe way.
          </p>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="red">{error}</Notice>
        </div>
      )}
      {connections && <BrowseConnections items={connections.items} />}
    </Card>
  );
}

const PEOPLE = 20;

/** The imported connections, to search by name, company or job title. */
function BrowseConnections({ items }: { items: Connection[] }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PEOPLE);
  const top = useMemo(() => {
    const groups = new Map<string, { name: string; n: number }>();
    for (const c of items) {
      const key = normalizeCompany(c.company);
      if (!key) continue;
      const group = groups.get(key);
      if (group) group.n++;
      else groups.set(key, { name: c.company.trim(), n: 1 });
    }
    return [...groups.values()].filter((g) => g.n > 1).sort((a, b) => b.n - a.n).slice(0, 8);
  }, [items]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = useMemo(
    () => (words.length ? items.filter((c) => words.every((w) => `${fullName(c)} ${c.company} ${c.position}`.toLowerCase().includes(w))) : items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, query],
  );
  const search = (text: string) => {
    setQuery(text);
    setLimit(PEOPLE);
  };
  return (
    <div className="mt-4 border-t border-slate-100 pt-4" data-testid="browse-connections">
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          aria-label="Search your connections"
          placeholder="Search by name, company or job title"
          value={query}
          onChange={(e) => search(e.target.value)}
          className="block w-full rounded-lg border-0 bg-white py-2 pl-9 pr-3 text-sm shadow-sm outline-none ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-600"
        />
      </div>
      {!words.length && top.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
          <span>Where you know the most people:</span>
          {top.map((g) => (
            <button key={g.name} type="button" onClick={() => search(g.name)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200">
              {g.name} <span className="text-slate-500">{g.n}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mt-3">
        <p className="text-xs text-slate-500" role="status">
          {found.length === 0 ? 'No one matches.' : `${found.length.toLocaleString()} ${found.length === 1 ? 'person' : 'people'}`}
        </p>
        <ul className="mt-1 divide-y divide-slate-100">
          {found.slice(0, limit).map((c, i) => (
            <li key={`${c.url}-${i}`} className="flex items-center justify-between gap-3 py-2 text-[13px]" data-testid="connection">
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">{fullName(c)}</p>
                <p className="truncate text-xs text-slate-500">{[c.position, c.company].filter(Boolean).join(' at ') || 'No job listed'}</p>
              </div>
              {c.url && (
                <a className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-ink" href={c.url} target="_blank" rel="noreferrer" aria-label={`Open ${fullName(c)}’s LinkedIn`}>
                  <ExternalLink size={15} />
                </a>
              )}
            </li>
          ))}
        </ul>
        {found.length > limit && (
          <Button size="sm" variant="ghost" onClick={() => setLimit(limit + PEOPLE * 2)}>
            Show more
          </Button>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── Positions you can ask about ─────────────────────────────

const askFor = (c: Connection, relationship = 'Connected on LinkedIn'): Ask => ({
  name: fullName(c),
  firstName: c.firstName,
  position: c.position,
  url: c.url,
  email: c.email,
  relationship,
});

/** Every open application at a company where the user knows someone, with the best person to ask. */
function CanAskCard({ jobs, connections, referrals, profile, onJob }: { jobs: Job[]; connections: Connections; referrals: Referral[]; profile: Profile; onJob: (id: string) => void }) {
  const [asking, setAsking] = useState<{ ask: Ask; job: Job } | null>(null);
  const [all, setAll] = useState(false);
  const peopleAt = useMemo(() => indexConnections(connections.items), [connections]);
  const open = useMemo(() => jobs.filter((j) => !isClosed(j.status)), [jobs]);
  const rows = useMemo(
    () =>
      open
        .map((job) => ({ job, people: rankForRole(peopleAt(job.company), job.title), saved: referralsAt(job.company, referrals).sort(byProgress)[0] ?? null }))
        .filter((r) => r.people.length > 0)
        // Jobs with no one asked yet come first: those are the ones to act on.
        .sort((a, b) => Number(!!a.saved && a.saved.status !== 'to-ask') - Number(!!b.saved && b.saved.status !== 'to-ask')),
    [open, peopleAt, referrals],
  );
  if (open.length === 0) return null;
  return (
    <Card title="Positions you can ask about" description="Your open applications at companies where you know someone, with the best person to ask at each.">
      {rows.length === 0 ? (
        <p className="text-[13px] text-slate-600" data-testid="no-positions">
          None of your {open.length} open {open.length === 1 ? 'application is' : 'applications are'} at a company where you know someone. The LinkedIn searches below can find a classmate or a recruiter there.
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.slice(0, all ? undefined : 8).map(({ job, people, saved }) => {
            const best = people[0]!;
            return (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70" data-testid="position">
                <div className="min-w-0 flex-1 text-[13px]">
                  <p className="font-medium text-ink">
                    {job.title || 'Untitled job'} <span className="font-normal text-slate-500">at {job.company}</span>
                  </p>
                  {saved && saved.status !== 'to-ask' ? (
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-slate-600">
                      {saved.name} <Badge tone={statusOf(saved.status).tone}>{statusOf(saved.status).label}</Badge>
                    </p>
                  ) : (
                    <p className="mt-0.5 text-slate-600">
                      Ask <b className="font-medium text-ink">{fullName(best.connection)}</b>
                      {best.connection.position && `, ${best.connection.position}`}. <span className="text-slate-500">{best.reason}.</span>
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 gap-1">
                  {people.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => onJob(job.id)}>
                      See all {people.length}
                    </Button>
                  )}
                  {(!saved || saved.status === 'to-ask') && (
                    <Button size="sm" variant="primary" aria-label={`Ask ${fullName(best.connection)} about ${job.title || job.company}`} onClick={() => setAsking({ job, ask: askFor(best.connection) })}>
                      Ask
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!all && rows.length > 8 && (
        <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAll(true)}>
          Show all {rows.length}
        </Button>
      )}
      {asking && <Composer ask={asking.ask} job={asking.job} profile={profile} onClose={() => setAsking(null)} />}
    </Card>
  );
}

// ───────────────────────────── Asking ─────────────────────────────

interface Ask {
  name: string;
  firstName: string;
  position: string;
  url: string;
  email: string;
  relationship: string;
}

function Composer({ ask, job, profile, onClose }: { ask: Ask; job: Job; profile: Profile; onClose: () => void }) {
  const [settings] = useSettings();
  const resumes = useCollection('resumes');
  const referrals = useCollection('referrals');
  const [channel, setChannel] = useState<Channel>(ask.email && !ask.url ? 'email' : 'linkedin');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [handoff, setHandoff] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  const client = settings ? readyClient(settings.ai) : null;
  const resume = (resumes ?? []).map((r) => r.data).sort((a, b) => Number(b.isDefault) - Number(a.isDefault))[0];
  const highlights = useMemo(() => {
    const doc = resume ? (resume.doc ?? parseResumeText(resume.text)) : null;
    const matched = doc ? matchResume(jobKeywords(job.blocks), resumeText(doc, resume!.text)).matched.filter((k) => k.kind === 'hard').map((k) => k.name) : [];
    return (matched.length > 0 ? matched : profile.skills).slice(0, 4);
  }, [resume, job, profile]);

  const input: MessageInput = {
    job: { title: job.title, company: job.company, url: job.url, description: job.description },
    channel,
    myName: profile.preferredName || profile.firstName,
    highlights,
    contact: { position: ask.position, relationship: ask.relationship },
  };

  const write = async (how: 'template' | 'model') => {
    setError('');
    setCopied(false);
    if (how === 'template' || !client) {
      setText(templateMessage({ ...input, firstName: ask.firstName }));
      return;
    }
    setBusy(true);
    try {
      setText(finishMessage(await client.chat({ prompt: messagePrompt(input) }), ask.firstName, channel));
    } catch (e) {
      setError(e instanceof AiError ? e.message : 'Your model couldn’t write the message. The plain version is below.');
      setText(templateMessage({ ...input, firstName: ask.firstName }));
    } finally {
      setBusy(false);
    }
  };

  const markAsked = async () => {
    const existing = (referrals ?? []).map((r) => r.data).find((r) => (ask.url && r.linkedin === ask.url) || (r.name === ask.name && referralsAt(job.company, [r]).length > 0));
    const now = Date.now();
    await saveReferral({
      ...(existing ?? {
        id: newId(),
        name: ask.name,
        company: job.company,
        title: ask.position,
        linkedin: ask.url,
        email: ask.email,
        relationship: ask.relationship,
        notes: '',
        createdAt: now,
      }),
      status: 'asked',
      askedAt: now,
      jobIds: [...new Set([...(existing?.jobIds ?? []), job.id])],
    } as Referral);
    setSaved(true);
  };

  const limit = CHANNELS.find((c) => c.value === channel)?.limit;
  return (
    <Modal open wide onClose={onClose} title={`Ask ${ask.name} for a referral`}>
      <div className="space-y-4">
        <p className="text-[13px] text-slate-600">
          {ask.position ? `${ask.position} at ${job.company}` : job.company} · for {job.title || 'this job'}
        </p>
        <Segmented<Channel>
          label="Where you’ll send it"
          value={channel}
          onChange={(v) => {
            setChannel(v || 'linkedin');
            setText('');
          }}
          options={CHANNELS}
          hint={CHANNELS.find((c) => c.value === channel)?.hint}
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" busy={busy} disabled={!client} icon={<Sparkles size={15} />} onClick={() => void write('model')}>
            Write it with your model
          </Button>
          <Button onClick={() => void write('template')}>Use a plain template</Button>
          <Button variant="ghost" onClick={() => setHandoff(!handoff)}>
            {handoff ? 'Hide Claude' : 'Use Claude'}
          </Button>
        </div>
        {!client && <p className="text-xs text-slate-500">Set up a model on the AI page, free, to have one write the message.</p>}
        {handoff && (
          <Handoff
            request={`${messagePrompt(input).system}\n\n---\n\n${messagePrompt(input).user}\n\n---\n\nReply with only the message.`}
            onReply={(reply) => {
              setText(finishMessage(reply, ask.firstName, channel));
              setHandoff(false);
            }}
            replyLabel="Use this message"
          />
        )}
        {error && <Notice tone="amber">{error}</Notice>}
        {text && (
          <>
            <TextArea
              label="Message"
              rows={channel === 'note' ? 4 : 10}
              value={text}
              onChange={setText}
              hint={limit ? `${text.length} of ${limit} characters.` : undefined}
              data-testid="referral-message"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={copied ? <Check size={15} /> : <ClipboardCopy size={15} />} onClick={async () => setCopied(await copyText(text))}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
              {ask.url && (
                <a
                  href={ask.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50"
                >
                  <ExternalLink size={15} /> Open their LinkedIn
                </a>
              )}
              {ask.email && channel === 'email' && (
                <a
                  href={`mailto:${ask.email}?${new URLSearchParams({ subject: /^Subject: (.*)$/m.exec(text)?.[1] ?? '', body: text.replace(/^Subject: .*\n+/, '') }).toString().replace(/\+/g, '%20')}`}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50"
                >
                  <ExternalLink size={15} /> Open in your email
                </a>
              )}
              <Button variant="ghost" disabled={saved} icon={saved ? <Check size={15} /> : undefined} onClick={() => void markAsked()}>
                {saved ? 'Saved as asked' : 'I sent it: save as asked'}
              </Button>
            </div>
            <p className="text-xs text-slate-500">SmartSubmit never sends anything for you: copy it, and send it yourself.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

// ───────────────────────────── Finding ─────────────────────────────

function FindCard({ jobs, job, onJob, connections, referrals, profile }: {
  jobs: Job[];
  job: Job | null;
  onJob: (id: string) => void;
  connections: Connections | null;
  referrals: Referral[];
  profile: Profile;
}) {
  const [settings] = useSettings();
  const [picked, setPicked] = useState<{ jobId: string; order: { index: number; reason: string }[] } | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);

  const client = settings ? readyClient(settings.ai) : null;
  const company = job?.company ?? '';
  const people = useMemo(() => (job && connections ? connectionsAt(company, connections.items) : []), [job, company, connections]);
  const ranked = useMemo<Ranked[]>(() => {
    const base = rankForRole(people, job?.title ?? '');
    if (!picked || picked.jobId !== job?.id) return base;
    // The model's picks first, with its reasons; everyone else after, as ranked.
    const chosen = picked.order.map((p) => ({ ...base[p.index]!, reason: p.reason || base[p.index]!.reason }));
    const rest = base.filter((_, i) => !picked.order.some((p) => p.index === i));
    return [...chosen, ...rest];
  }, [people, job, picked]);
  const saved = job ? referralsAt(company, referrals) : [];
  const school = educationByRecency(profile)[0]?.school ?? '';

  const askModel = async () => {
    if (!client || !job) return;
    setPicking(true);
    setError('');
    try {
      const base = rankForRole(people, job.title);
      const shortlist = base.slice(0, 25);
      const referralJob: ReferralJob = { title: job.title, company, url: job.url, description: job.description };
      const reply = await client.chat({ prompt: pickPrompt(referralJob, shortlist.map((r) => r.connection.position)), schema: pickSchema() });
      const order = readPicks(reply, shortlist.length);
      if (order.length === 0) throw new Error('Your model didn’t pick anyone. The list below is ranked by job title instead.');
      setPicked({ jobId: job.id, order });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your model couldn’t be reached.');
    } finally {
      setPicking(false);
    }
  };

  return (
    <Card title="Find someone to refer you" description="Pick a job you’re applying for: SmartSubmit lists the people you know there, the best placed to refer you first.">
      {jobs.length === 0 ? (
        <EmptyState icon={<UserRoundSearch size={18} />} title="No applications yet">
          Jobs appear here once you autofill or save them from the SmartSubmit panel.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <SelectField
            label="Job"
            placeholder={null}
            value={job?.id ?? ''}
            onChange={onJob}
            options={jobs.map((j) => ({ value: j.id, label: [j.title, j.company].filter(Boolean).join(' at ') || j.url }))}
          />
          {job && (
            <>
              {saved.length > 0 && (
                <div className="space-y-1.5" data-testid="saved-at-company">
                  <p className="text-[13px] font-medium text-slate-700">Already on your list at {company}</p>
                  {saved.map((r) => (
                    <p key={r.id} className="flex items-center gap-2 text-[13px] text-slate-600">
                      <b className="font-medium text-ink">{r.name}</b> {r.title && `· ${r.title}`} <Badge tone={statusOf(r.status).tone}>{statusOf(r.status).label}</Badge>
                    </p>
                  ))}
                </div>
              )}

              {!connections ? (
                <Notice>Connect LinkedIn above to see who you know at {company || 'this company'}.</Notice>
              ) : people.length === 0 ? (
                <div className="space-y-2" data-testid="no-connections">
                  <p className="text-[13px] text-slate-600">None of your connections work at {company || 'this company'}. These LinkedIn searches can find someone; they open in a new tab.</p>
                  <ul className="space-y-1">
                    {linkedinSearches(company, school).map((link) => (
                      <li key={link.url}>
                        <a className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-700 underline" href={link.url} target="_blank" rel="noreferrer">
                          <ExternalLink size={13} /> {link.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[13px] font-medium text-slate-700">
                      {people.length === 1 ? '1 person you know works' : `${people.length} people you know work`} at {company}
                    </p>
                    <Button size="sm" busy={picking} disabled={!client} icon={<Sparkles size={14} />} onClick={() => void askModel()}>
                      Ask your model who’s best
                    </Button>
                  </div>
                  {!client && people.length > 1 && <p className="text-xs text-slate-500">With a model set up on the AI page, it can weigh their job titles against the posting. It sees job titles only, never names.</p>}
                  {error && <Notice tone="amber">{error}</Notice>}
                  <ul className="space-y-2" data-testid="people-at-company">
                    {ranked.slice(0, 15).map((r, i) => (
                      <li key={`${r.connection.url}-${i}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70" data-testid="person">
                        <div className="min-w-0 text-[13px]">
                          <p className="font-medium text-ink">
                            {fullName(r.connection)}
                            {picked?.jobId === job.id && i < picked.order.length && (
                              <span className="ml-2">
                                <Badge tone="brand">Your model’s pick</Badge>
                              </span>
                            )}
                          </p>
                          <p className="text-slate-500">
                            {r.connection.position || 'No job title listed'}
                            {r.connection.connectedOn && ` · connected ${connectedOn(r.connection.connectedOn)}`}
                          </p>
                          <p className="text-xs text-slate-500">{r.reason}</p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          {r.connection.url && (
                            <a
                              href={r.connection.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${fullName(r.connection)}’s LinkedIn`}
                              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-ink"
                            >
                              <ExternalLink size={15} />
                            </a>
                          )}
                          <Button size="sm" variant="primary" onClick={() => setAsk(askFor(r.connection))}>
                            Ask for a referral
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {ask && job && <Composer ask={ask} job={job} profile={profile} onClose={() => setAsk(null)} />}
    </Card>
  );
}

// ───────────────────────────── Saved ─────────────────────────────

function ReferralForm({ initial, company = '', jobs, onClose }: { initial: Referral | null; company?: string; jobs: Job[]; onClose: () => void }) {
  const [draft, setDraft] = useState<Referral>(
    initial ?? { id: newId(), name: '', company, title: '', linkedin: '', email: '', relationship: '', status: 'to-ask', jobIds: [], notes: '', askedAt: null, createdAt: Date.now() },
  );
  const set = (patch: Partial<Referral>) => setDraft({ ...draft, ...patch });
  const atCompany = jobs.filter((j) => draft.company && referralsAt(j.company, [draft]).length > 0);
  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? `Edit ${initial.name}` : 'Add a referral'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!draft.name.trim() || !draft.company.trim()}
            onClick={async () => {
              await saveReferral({ ...draft, name: draft.name.trim(), company: draft.company.trim(), askedAt: draft.status !== 'to-ask' ? (draft.askedAt ?? Date.now()) : draft.askedAt });
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" value={draft.name} onChange={(v) => set({ name: v })} />
          <TextField label="Company" value={draft.company} onChange={(v) => set({ company: v })} />
          <TextField label="Their job title" value={draft.title} onChange={(v) => set({ title: v })} />
          <TextField label="How you know them" placeholder="Former coworker, classmate…" value={draft.relationship} onChange={(v) => set({ relationship: v })} />
          <TextField label="LinkedIn" placeholder="https://www.linkedin.com/in/…" value={draft.linkedin} onChange={(v) => set({ linkedin: v })} />
          <TextField label="Email" type="email" value={draft.email} onChange={(v) => set({ email: v })} />
        </div>
        <SelectField label="Where it stands" placeholder={null} value={draft.status} onChange={(v) => set({ status: v as ReferralStatus })} options={STATUSES} />
        {atCompany.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-slate-700">For these applications</legend>
            {atCompany.map((j) => (
              <label key={j.id} className="flex items-center gap-2 text-[13px] text-slate-600">
                <input
                  type="checkbox"
                  checked={draft.jobIds.includes(j.id)}
                  onChange={(e) => set({ jobIds: e.target.checked ? [...draft.jobIds, j.id] : draft.jobIds.filter((id) => id !== j.id) })}
                />
                {j.title || j.url}
              </label>
            ))}
          </fieldset>
        )}
        <TextArea label="Notes" rows={3} value={draft.notes} onChange={(v) => set({ notes: v })} />
      </div>
    </Modal>
  );
}

// ───────────────────────────── Who to put ─────────────────────────────

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={label}
      icon={done ? <Check size={14} /> : <ClipboardCopy size={14} />}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
    >
      {done ? 'Copied' : 'Copy'}
    </Button>
  );
}

function WhoToPut({ referrals, jobs }: { referrals: Referral[]; jobs: Job[] }) {
  const [company, setCompany] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const query = company.trim();
  const groups = useMemo(() => groupByCompany(referrals), [referrals]);
  const at = useMemo(() => (query ? referralsAt(query, referrals).sort(byProgress) : []), [query, referrals]);
  const put = useMemo(() => (query ? referrerAt(query, referrals) : null), [query, referrals]);
  // Companies to pick from: where you have people, and where you're applying.
  const known = useMemo(
    () => [...new Set([...groups.map((g) => g.company), ...jobs.map((j) => j.company.trim())].filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [groups, jobs],
  );

  return (
    <Card
      title="Who to put, by company"
      description="When an application asks who referred you, SmartSubmit fills in the person below for that company, with their email, and answers “Were you referred?” and “How did you hear about us?” to match. Someone is named once they’ve agreed to refer you, or have."
    >
      <div data-testid="who-to-put">
        <TextField
          label="Company you’re applying to"
          placeholder="Type a company"
          value={company}
          onChange={setCompany}
          list="who-to-put-companies"
          autoComplete="off"
        />
        <datalist id="who-to-put-companies">
          {known.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>

        {query && (
          <div className="mt-3" data-testid="who-to-put-answer" aria-live="polite">
            {put ? (
              <div className="rounded-xl bg-emerald-50 px-4 py-3 text-[13px] text-emerald-900">
                <p>
                  Put <strong>{put.name}</strong>
                  {put.title && <span className="text-emerald-800"> · {put.title}</span>} at {put.company}.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Badge tone="green">{statusOf(put.status).label}</Badge>
                  <span className="inline-flex items-center gap-1">
                    {put.name}
                    <CopyButton text={put.name} label={`Copy ${put.name}’s name`} />
                  </span>
                  {put.email ? (
                    <span className="inline-flex items-center gap-1">
                      {put.email}
                      <CopyButton text={put.email} label={`Copy ${put.name}’s email`} />
                    </span>
                  ) : (
                    <span className="text-emerald-800">No email saved for them.</span>
                  )}
                  {put.linkedin && (
                    <a className="inline-flex items-center gap-1 font-medium hover:underline" href={put.linkedin} target="_blank" rel="noreferrer">
                      LinkedIn <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            ) : at.length > 0 ? (
              <Notice tone="amber">
                No one has agreed to refer you at {at[0]!.company} yet: {at.map((r) => `${r.name} (${statusOf(r.status).label.toLowerCase()})`).join(', ')}. Once someone
                agrees, set them to “Agreed to refer” below and they’re named on your applications there.
              </Notice>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 text-[13px] text-slate-600">
                <span>No one saved at {query} yet. Add someone who offered to refer you, or find someone you know there below.</span>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(query)}>
                  Add someone at {query}
                </Button>
              </div>
            )}
          </div>
        )}

        {groups.length > 0 && (
          <ul className="mt-5 divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200/70" aria-label="Who to put at each company">
            {groups.map((g) => (
              <li key={g.company} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[13px]" data-testid="company-referrer">
                <span className="w-44 shrink-0 font-semibold text-ink">{g.company}</span>
                {g.put ? (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium text-ink">{g.put.name}</span>
                      {g.put.email && <span className="text-slate-500"> · {g.put.email}</span>}
                    </span>
                    <Badge tone="green">{statusOf(g.put.status).label}</Badge>
                  </>
                ) : (
                  <span className="min-w-0 flex-1 text-slate-400">No one yet{g.others[0] ? ` · ${g.others[0].name}: ${statusOf(g.others[0].status).label.toLowerCase()}` : ''}</span>
                )}
                {g.others.length > (g.put ? 0 : 1) && (
                  <span className="text-xs text-slate-400">
                    +{g.others.length - (g.put ? 0 : 1)} more
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {adding !== null && <ReferralForm initial={null} company={adding} jobs={jobs} onClose={() => setAdding(null)} />}
    </Card>
  );
}

function SavedReferrals({ referrals, jobs }: { referrals: Referral[]; jobs: Job[] }) {
  const [editing, setEditing] = useState<Referral | 'new' | null>(null);
  const byCompany = useMemo(() => {
    const groups = new Map<string, Referral[]>();
    for (const r of [...referrals].sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name))) {
      const key = r.company.trim() || 'No company';
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.entries()];
  }, [referrals]);
  return (
    <Card
      title="Your referrals"
      description="Everyone you’ve asked, or mean to ask, at every company. Synced with your other browsers when sync is on."
      actions={
        <Button icon={<Plus size={15} />} onClick={() => setEditing('new')}>
          Add a referral
        </Button>
      }
    >
      {referrals.length === 0 ? (
        <EmptyState icon={<UsersRound size={18} />} title="No referrals yet">
          Ask someone from the list above, or add someone who already offered to refer you.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {byCompany.map(([company, list]) => (
            <section key={company} data-testid="referral-company">
              <h3 className="mb-2 text-[13px] font-semibold text-slate-700">{company}</h3>
              <ul className="space-y-2">
                {list.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70" data-testid="referral">
                    <div className="min-w-0 text-[13px]">
                      <p className="font-medium text-ink">
                        {r.linkedin ? (
                          <a className="hover:underline" href={r.linkedin} target="_blank" rel="noreferrer">
                            {r.name}
                          </a>
                        ) : (
                          r.name
                        )}
                        {r.title && <span className="font-normal text-slate-500"> · {r.title}</span>}
                      </p>
                      <p className="text-xs text-slate-500">
                        {[
                          r.jobIds.map((id) => jobs.find((j) => j.id === id)?.title).filter(Boolean).join(', '),
                          r.askedAt ? `asked ${new Date(r.askedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '',
                          r.notes,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <select
                        aria-label={`Where it stands with ${r.name}`}
                        value={r.status}
                        onChange={(e) => void saveReferral({ ...r, status: e.target.value as ReferralStatus })}
                        className="rounded-lg border-0 bg-white py-1.5 pl-2 pr-7 text-[13px] ring-1 ring-inset ring-slate-300"
                      >
                        {STATUSES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <Button variant="ghost" size="sm" aria-label={`Edit ${r.name}`} icon={<Pencil size={14} />} onClick={() => setEditing(r)} />
                      <Button variant="ghost" size="sm" aria-label={`Delete ${r.name}`} icon={<Trash2 size={14} />} onClick={() => void db.remove('referrals', r.id)} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {editing && <ReferralForm initial={editing === 'new' ? null : editing} jobs={jobs} onClose={() => setEditing(null)} />}
    </Card>
  );
}

export function ReferralsPage({ jobId, navigate }: { jobId?: string; navigate: (route: string) => void }) {
  const connections = useConnections();
  const referralRecords = useCollection('referrals');
  const jobRecords = useCollection('jobs');
  const profile = useProfile();
  // Opened for a job (from the panel, a tracked application, or the list of positions): go to finding someone there.
  const finder = useRef<HTMLDivElement>(null);
  const loaded = connections !== undefined && !!referralRecords && !!jobRecords && !!profile;
  useEffect(() => {
    if (loaded && jobId) finder.current?.scrollIntoView({ block: 'start' });
  }, [loaded, jobId]);

  if (connections === undefined || !referralRecords || !jobRecords || !profile) return <Spinner className="h-6 w-6 text-slate-400" />;
  const jobs = jobRecords.map((r) => r.data).sort((a, b) => b.capturedAt - a.capturedAt);
  const referrals = referralRecords.map((r) => r.data);
  const job = jobs.find((j) => j.id === jobId) ?? jobs.find((j) => !isClosed(j.status)) ?? jobs[0] ?? null;

  return (
    <>
      <PageHeader
        title="Referrals"
        description="Who to put down at each company when an application asks who referred you; finding someone you know there; and keeping track of who said yes."
      />
      <div className="space-y-6">
        <WhoToPut referrals={referrals} jobs={jobs} />
        <ConnectionsCard connections={connections} />
        {connections && <CanAskCard jobs={jobs} connections={connections} referrals={referrals} profile={profile} onJob={(id) => navigate(`/referrals/${id}`)} />}
        <div ref={finder} className="scroll-mt-6">
          <FindCard jobs={jobs} job={job} onJob={(id) => navigate(`/referrals/${id}`)} connections={connections} referrals={referrals} profile={profile} />
        </div>
        <SavedReferrals referrals={referrals} jobs={jobs} />
      </div>
    </>
  );
}
