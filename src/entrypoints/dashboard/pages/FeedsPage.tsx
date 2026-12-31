/**
 * Job lists: follow the lists of openings people keep on GitHub (Simplify's
 * internship and new-grad lists, and the many like them). The background
 * checks each one on a schedule; this page adds and filters them, shows what
 * is new, and tracks a posting as an application in one click.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, ExternalLink, Pause, Play, Plus, RefreshCw, Rss, Search, Trash2, UsersRound } from 'lucide-react';
import { browser } from 'wxt/browser';
import { feedName, filterIsSet, matches, pageUrl, parseFeedInput, postingJob, terms } from '@/core/feeds/watch';
import { send } from '@/core/messages';
import * as db from '@/core/storage/db';
import type { Connection, Feed, FeedFilter, FeedState, FeedsMeta, Posting } from '@/core/types';
import { deepEqual } from '@/core/util/equal';
import { useCollection, useDebounced, useLive, usePeopleAt, useSettings } from '@/ui/hooks';
import { Badge, Button, Card, Checkbox, EmptyState, Modal, Notice, PageHeader, SelectField, Spinner, TextField, Toggle, cx } from '@/ui/kit';
import { ago, postedAgo } from '@/ui/time';

/** Lists worth suggesting: public, kept up to date, and read by SmartSubmit. */
const SUGGESTED = [
  { label: 'Summer 2027 internships', input: 'SimplifyJobs/Summer2027-Internships', repo: 'SimplifyJobs/Summer2027-Internships', path: 'README.md' },
  {
    label: 'Off-season internships',
    input: 'https://github.com/SimplifyJobs/Summer2027-Internships/blob/HEAD/README-Off-Season.md',
    repo: 'SimplifyJobs/Summer2027-Internships',
    path: 'README-Off-Season.md',
  },
  { label: 'New grad roles', input: 'SimplifyJobs/New-Grad-Positions', repo: 'SimplifyJobs/New-Grad-Positions', path: 'README.md' },
];

const INTERVALS = [
  { value: '15', label: 'Every 15 minutes' },
  { value: '30', label: 'Every 30 minutes' },
  { value: '60', label: 'Every hour' },
  { value: '180', label: 'Every 3 hours' },
  { value: '360', label: 'Every 6 hours' },
  { value: '720', label: 'Every 12 hours' },
  { value: '1440', label: 'Once a day' },
];

const PAGE = 30;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * What was new when the page was opened, and what turns up while it is open:
 * those postings stay marked here while the count on the toolbar button clears.
 */
function useFresh(meta: FeedsMeta | undefined): ReadonlySet<string> {
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef(meta);
  latest.current = meta;
  useEffect(() => {
    const take = () => {
      const waiting = Object.values(latest.current?.byFeed ?? {}).flatMap((e) => e.fresh);
      if (waiting.length === 0 || document.visibilityState !== 'visible') return;
      setFresh((current) => (waiting.every((key) => current.has(key)) ? current : new Set([...current, ...waiting])));
      void send('feeds.seen').catch(() => undefined);
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => document.removeEventListener('visibilitychange', take);
  }, [meta]);
  return fresh;
}

export function FeedsPage({ navigate }: { navigate: (route: string) => void }) {
  const feeds = useCollection('feeds');
  const meta = useLive(
    () => db.getFeedsMeta(),
    (c) => c.kind === 'meta' && c.key === db.FEEDS_META_KEY,
  );
  const ids = (feeds ?? [])
    .map((r) => r.id)
    .sort()
    .join(',');
  const states = useLive(
    () => db.getFeedStates(ids ? ids.split(',') : []),
    (c) => c.kind === 'feed',
    [ids],
  );
  const jobs = useCollection('jobs');
  const fresh = useFresh(meta);
  const peopleAt = usePeopleAt();
  const jobKeys = useMemo(() => new Set((jobs ?? []).map((r) => r.data.key)), [jobs]);

  if (!feeds || !meta || !states || !jobs) {
    return (
      <div className="flex justify-center py-16 text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  const list = feeds.map((r) => r.data).sort((a, b) => a.createdAt - b.createdAt);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Job lists"
        description="Follow the lists of openings people keep on GitHub, like Simplify’s internship and new-grad lists. SmartSubmit checks each one every hour (or as often as you like), shows what’s new, and can notify you. It only reads the lists from GitHub; nothing about you is sent."
      />
      <AddList feeds={list} />
      {list.length > 0 && <Checking feeds={list} meta={meta} />}
      {list.length === 0 ? (
        <EmptyState icon={<Rss size={18} />} title="No lists yet">
          Add a repository above, or pick one of the suggestions. The first check reads what’s on the list now; after that, anything added to it shows up here as
          new.
        </EmptyState>
      ) : (
        list.map((feed) => (
          <FeedCard key={feed.id} feed={feed} entry={meta.byFeed[feed.id]} state={states[feed.id]} fresh={fresh} jobKeys={jobKeys} peopleAt={peopleAt} navigate={navigate} />
        ))
      )}
    </div>
  );
}

// ───────────────────────────── Adding ─────────────────────────────

function AddList({ feeds }: { feeds: Feed[] }) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const follow = async (value: string) => {
    if (!parseFeedInput(value)) {
      setError('Enter a GitHub repository as owner/name (like SimplifyJobs/New-Grad-Positions), or paste a link to it, or to the file or folder with the list.');
      return;
    }
    setBusy(value);
    setError('');
    try {
      await send('feeds.add', { input: value });
      setInput('');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  const followed = (repo: string, path: string) => feeds.some((f) => f.repo.toLowerCase() === repo.toLowerCase() && f.path === path);
  const suggestions = SUGGESTED.filter((s) => !followed(s.repo, s.path));

  return (
    <Card title="Follow a list" description="A GitHub repository whose README has a table of openings, or a link to the file or folder with the list.">
      <form
        className="flex items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void follow(input.trim());
        }}
      >
        <TextField
          aria-label="GitHub repository or link"
          placeholder="owner/name, or https://github.com/owner/name"
          value={input}
          onChange={(v) => {
            setInput(v);
            setError('');
          }}
          error={error}
          wrapClassName="flex-1"
        />
        <Button type="submit" variant="primary" icon={<Plus size={15} />} busy={busy !== null && busy === input.trim()} disabled={!input.trim() || busy !== null}>
          Follow
        </Button>
      </form>
      {suggestions.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
          <span>Popular:</span>
          {suggestions.map((s) => (
            <Button key={s.input} size="sm" busy={busy === s.input} disabled={busy !== null} onClick={() => void follow(s.input)} title={`${s.repo} · ${s.path}`}>
              {s.label}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}

// ───────────────────────────── Checking ─────────────────────────────

function Checking({ feeds, meta }: { feeds: Feed[]; meta: FeedsMeta }) {
  const [settings, update] = useSettings();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'amber' | 'green'; text: string } | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    void browser.permissions
      .contains({ permissions: ['notifications'] })
      .then(setAllowed)
      .catch(() => setAllowed(false));
  }, [settings?.feeds.notify]);

  if (!settings) return null;
  const last = Math.max(0, ...feeds.map((f) => meta.byFeed[f.id]?.checkedAt ?? 0));
  const active = feeds.filter((f) => !f.paused).length;

  const setNotify = (on: boolean) => {
    setNote(null);
    if (!on) {
      void update((s) => ({ ...s, feeds: { ...s.feeds, notify: false } }));
      return;
    }
    // Asked straight from the click: browsers only show the request then.
    void browser.permissions
      .request({ permissions: ['notifications'] })
      .then(async (granted) => {
        if (!granted) {
          setNote({ tone: 'amber', text: 'Your browser didn’t allow notifications. The count on SmartSubmit’s toolbar button still shows what’s new.' });
          return;
        }
        await update((s) => ({ ...s, feeds: { ...s.feeds, notify: true } }));
        setAllowed(true);
        await browser.notifications
          ?.create(`smartsubmit-feeds:test:${Date.now()}`, {
            type: 'basic',
            iconUrl: browser.runtime.getURL('/icon/128.png'),
            title: 'Notifications are on',
            message: 'SmartSubmit will tell you here when your job lists have new postings.',
          })
          .catch(() => undefined);
      })
      .catch((e: unknown) => setNote({ tone: 'amber', text: message(e) }));
  };

  const checkAll = async () => {
    setBusy(true);
    setNote(null);
    try {
      const result = await send('feeds.check', {});
      const found = feeds.reduce((sum, f) => sum + (result.byFeed[f.id]?.freshMatching ?? 0), 0);
      const failed = feeds.filter((f) => !f.paused && result.byFeed[f.id]?.error).length;
      setNote(
        failed > 0
          ? { tone: 'amber', text: `${failed} list${failed === 1 ? '' : 's'} couldn’t be checked; see below.` }
          : { tone: 'green', text: found > 0 ? `${found} new posting${found === 1 ? '' : 's'} waiting below.` : 'Checked: nothing new since last time.' },
      );
    } catch (e) {
      setNote({ tone: 'amber', text: message(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Checking"
      description={
        active === 0
          ? 'Every list is paused.'
          : `While your browser is open, SmartSubmit checks ${active === 1 ? 'your list' : `your ${active} lists`} and counts what’s new on its toolbar button.${last ? ` Last checked ${ago(last)}.` : ''}`
      }
      actions={
        <Button icon={<RefreshCw size={15} />} busy={busy} disabled={active === 0} onClick={() => void checkAll()}>
          Check now
        </Button>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[220px_1fr] sm:items-start">
        <SelectField
          label="How often"
          value={String(settings.feeds.intervalMinutes)}
          onChange={(v) => void update((s) => ({ ...s, feeds: { ...s.feeds, intervalMinutes: Number(v) || 60 } }))}
          options={INTERVALS.some((i) => i.value === String(settings.feeds.intervalMinutes)) ? INTERVALS : [...INTERVALS, { value: String(settings.feeds.intervalMinutes), label: `Every ${settings.feeds.intervalMinutes} minutes` }]}
          placeholder={null}
        />
        <Toggle
          checked={settings.feeds.notify}
          onChange={setNotify}
          label="Notify me about new jobs"
          hint="A notification from your browser when a check finds new postings that pass a list’s filter. Your browser asks you to allow it first."
        />
      </div>
      {settings.feeds.notify && allowed === false && (
        <div className="mt-4">
          <Notice tone="amber">
            <BellRing size={14} className="mr-1.5 inline" />
            Notifications are on here, but your browser’s permission for them is off. Turn the switch off and on again to allow them.
          </Notice>
        </div>
      )}
      {note && (
        <div className="mt-4">
          <Notice tone={note.tone}>{note.text}</Notice>
        </div>
      )}
    </Card>
  );
}

// ───────────────────────────── One list ─────────────────────────────

function FeedCard({
  feed,
  entry,
  state,
  fresh,
  jobKeys,
  peopleAt,
  navigate,
}: {
  feed: Feed;
  entry: FeedsMeta['byFeed'][string] | undefined;
  state: FeedState | undefined;
  fresh: ReadonlySet<string>;
  jobKeys: ReadonlySet<string>;
  peopleAt: (company: string) => Connection[];
  navigate: (route: string) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState('');
  const [removing, setRemoving] = useState(false);
  const [query, setQuery] = useState('');
  const [everything, setEverything] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const search = useDebounced(query, 150).trim().toLowerCase();
  const postings = useMemo(() => state?.postings ?? [], [state]);
  const filtered = filterIsSet(feed.filter);

  const passing = useMemo(() => postings.filter((p) => matches(p, feed.filter)), [postings, feed.filter]);
  const shown = useMemo(() => {
    const seen = state?.seen ?? {};
    const pool = everything ? postings : passing;
    return pool
      .filter((p) => !search || `${p.company} ${p.title} ${p.location} ${p.category}`.toLowerCase().includes(search))
      .sort(
        // New first, then the most recently found, then the most recently posted.
        (a, b) => Number(fresh.has(b.key)) - Number(fresh.has(a.key)) || (seen[b.key] ?? 0) - (seen[a.key] ?? 0) || (b.postedAt ?? 0) - (a.postedAt ?? 0),
      );
  }, [postings, passing, everything, search, fresh, state]);
  const fresher = passing.filter((p) => fresh.has(p.key)).length;

  useEffect(() => setLimit(PAGE), [search, everything, feed.filter]);

  // How the check itself went is in `entry`; this is for when it couldn't start.
  const check = async () => {
    setChecking(true);
    setProblem('');
    try {
      await send('feeds.check', { id: feed.id });
    } catch (e) {
      setProblem(message(e));
    } finally {
      setChecking(false);
    }
  };

  const togglePaused = () => {
    setProblem('');
    db.get('feeds', feed.id)
      .then((current) => current && db.put('feeds', feed.id, { ...current, paused: !current.paused }))
      .catch((e: unknown) => setProblem(message(e)));
  };

  let status: string;
  if (!entry?.checkedAt) status = 'Not checked yet.';
  else {
    const parts = [`${postings.length.toLocaleString()} open posting${postings.length === 1 ? '' : 's'}`];
    if (filtered) parts.push(`${passing.length.toLocaleString()} pass your filter`);
    parts.push(`checked ${ago(entry.checkedAt)}`);
    status = parts.join(' · ');
  }

  return (
    <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" data-testid="feed" aria-label={feedName(feed)}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-6 pt-5">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-ink">
            <a href={pageUrl(feed)} target="_blank" rel="noreferrer" className="hover:text-brand-700 hover:underline">
              {feedName(feed)}
            </a>
            {feed.paused && <Badge>Paused</Badge>}
            {fresher > 0 && <Badge tone="brand">{fresher} new</Badge>}
          </h2>
          <p className="mt-1 text-[13px] text-slate-500" data-testid="feed-status">
            {status}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" icon={<RefreshCw size={14} />} busy={checking} onClick={() => void check()}>
            Check
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={feed.paused ? <Play size={14} /> : <Pause size={14} />}
            onClick={togglePaused}
          >
            {feed.paused ? 'Resume' : 'Pause'}
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Stop following ${feedName(feed)}`} icon={<Trash2 size={14} />} onClick={() => setRemoving(true)} />
        </div>
      </header>

      <div className="space-y-4 px-6 pb-5 pt-4">
        {problem && <Notice tone="amber">{problem}</Notice>}
        {entry?.error && (
          <Notice tone="amber">
            {entry.error}
            {postings.length > 0 && ' The postings below are from the last check that worked.'}
          </Notice>
        )}
        <FilterEditor feed={feed} />
        {postings.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label={`Search ${feedName(feed)}`}
                placeholder="Search company, role or place"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="block w-full rounded-lg border-0 bg-white py-2 pl-9 pr-3 text-sm text-ink shadow-sm outline-none ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-600"
              />
            </div>
            {filtered && <Checkbox checked={everything} onChange={setEverything} label="Include postings the filter leaves out" />}
          </div>
        )}
      </div>

      {shown.length > 0 ? (
        <ul className="divide-y divide-slate-100 border-t border-slate-100" aria-label={`Postings on ${feedName(feed)}`}>
          {shown.slice(0, limit).map((p) => (
            <PostingRow key={p.key} posting={p} feedId={feed.id} isNew={fresh.has(p.key)} jobKeys={jobKeys} people={peopleAt(p.company).length} navigate={navigate} />
          ))}
        </ul>
      ) : (
        entry?.checkedAt && (
          <p className="border-t border-slate-100 px-6 py-4 text-[13px] text-slate-500">
            {postings.length === 0 ? 'Nothing found on this list yet.' : search ? 'No postings match your search.' : 'No postings pass your filter right now.'}
          </p>
        )
      )}
      {shown.length > limit && (
        <div className="flex items-center justify-between border-t border-slate-100 px-6 py-3 text-[13px] text-slate-500">
          <span>
            Showing {limit} of {shown.length.toLocaleString()}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + PAGE * 2)}>
            Show more
          </Button>
        </div>
      )}

      <Modal
        open={removing}
        onClose={() => setRemoving(false)}
        title="Stop following this list?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              icon={<Trash2 size={15} />}
              onClick={() => {
                setRemoving(false);
                void db.remove('feeds', feed.id);
              }}
            >
              Stop following
            </Button>
          </>
        }
      >
        SmartSubmit stops checking {feedName(feed)} on every browser you sync. Applications you tracked from it stay in your tracker.
      </Modal>
    </section>
  );
}

function describe(filter: FeedFilter): string {
  const parts: string[] = [];
  const roles = terms(filter.roles);
  const places = terms(filter.locations);
  const skip = terms(filter.exclude);
  if (roles.length) parts.push(`roles with ${roles.join(', ')}`);
  if (places.length) parts.push(`in ${places.join(', ')}`);
  if (skip.length) parts.push(`leaving out ${skip.join(', ')}`);
  if (filter.hideCitizenOnly) parts.push('not U.S.-citizens-only');
  if (filter.hideNoSponsorship) parts.push('with visa sponsorship');
  return parts.length ? `Only ${parts.join('; ')}` : 'Every posting counts';
}

function FilterEditor({ feed }: { feed: Feed }) {
  const [filter, setFilter] = useState(feed.filter);
  const saved = useRef(feed.filter);
  const latest = useRef(filter);
  latest.current = filter;

  // A change from another browser comes in while nothing here is waiting to be saved.
  useEffect(() => {
    if (deepEqual(feed.filter, saved.current)) return;
    if (deepEqual(latest.current, saved.current)) setFilter(feed.filter);
    saved.current = feed.filter;
  }, [feed.filter]);

  const save = (next: FeedFilter) => {
    if (deepEqual(next, saved.current)) return;
    saved.current = next;
    void db.get('feeds', feed.id).then((current) => current && db.put('feeds', feed.id, { ...current, filter: next }));
  };
  const debounced = useDebounced(filter, 500);
  useEffect(() => save(debounced), [debounced]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the page doesn't lose what was typed.
  useEffect(() => () => save(latest.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<FeedFilter>) => setFilter((f) => ({ ...f, ...patch }));
  return (
    <details className="rounded-xl bg-slate-50 px-4 py-3">
      <summary className="cursor-pointer select-none text-[13px] font-medium text-slate-700">
        Filter <span className="font-normal text-slate-500">· {describe(feed.filter)}</span>
      </summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <TextField label="Roles with" placeholder="software, data, product" value={filter.roles} onChange={(v) => set({ roles: v })} hint="Any of these words in the role." />
        <TextField label="In" placeholder="Canada, Toronto, Remote" value={filter.locations} onChange={(v) => set({ locations: v })} hint="A country finds its cities too." />
        <TextField label="Leaving out" placeholder="PhD, senior" value={filter.exclude} onChange={(v) => set({ exclude: v })} hint="None of these anywhere." />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        <Checkbox checked={filter.hideCitizenOnly} onChange={(v) => set({ hideCitizenOnly: v })} label="Hide roles open only to U.S. citizens" />
        <Checkbox checked={filter.hideNoSponsorship} onChange={(v) => set({ hideNoSponsorship: v })} label="Hide roles that don’t sponsor visas" />
      </div>
      <p className="mt-3 text-xs text-slate-500">New postings are counted, and notified, only when they pass the filter.</p>
    </details>
  );
}

function places(location: string): string {
  const all = location.split('; ').filter(Boolean);
  return all.length > 2 ? `${all.slice(0, 2).join('; ')} and ${all.length - 2} more` : all.join('; ');
}

function PostingRow({
  posting: p,
  feedId,
  isNew,
  jobKeys,
  people,
  navigate,
}: {
  posting: Posting;
  feedId: string;
  isNew: boolean;
  jobKeys: ReadonlySet<string>;
  /** How many people the user knows there. */
  people: number;
  navigate: (route: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tracked = useMemo(() => jobKeys.has(postingJob(p).key), [jobKeys, p]);
  const when = p.postedAt ? postedAgo(p.postedAt) : p.posted;
  const details = [places(p.location), p.category, when && `posted ${when}`].filter(Boolean).join(' · ');

  const track = async (then?: (jobId: string) => void) => {
    setBusy(true);
    setError('');
    try {
      const job = await send('feeds.track', { feedId, key: p.key });
      then?.(job.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={cx('flex items-start gap-3 px-6 py-3', isNew && 'bg-brand-50/40')} data-testid="posting">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug text-ink">
          {isNew && (
            <span className="mr-1.5 align-[1px]">
              <Badge tone="brand">New</Badge>
            </span>
          )}
          <span className="font-semibold">{p.company}</span>
          <span className="text-slate-400"> · </span>
          <span>{p.title}</span>
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          {details}
          {p.notes.map((n) => (
            <span key={n} className="ml-2 inline-block rounded bg-amber-50 px-1.5 text-[11px] text-amber-800">
              {n}
            </span>
          ))}
        </p>
        {people > 0 && (
          <button
            type="button"
            title="Track it, and see who to ask for a referral"
            disabled={busy}
            onClick={() => void track((id) => navigate(`/referrals/${id}`))}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline"
          >
            <UsersRound size={12} /> You know {people === 1 ? 'someone' : `${people} people`} here
          </button>
        )}
        {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {p.url && (
          <a
            href={p.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-brand-700 hover:bg-brand-50"
          >
            Apply <ExternalLink size={13} />
          </a>
        )}
        {tracked ? (
          <Button size="sm" variant="ghost" onClick={() => navigate('/jobs')}>
            Tracked
          </Button>
        ) : (
          <Button size="sm" busy={busy} onClick={() => void track()}>
            Track
          </Button>
        )}
      </div>
    </li>
  );
}
