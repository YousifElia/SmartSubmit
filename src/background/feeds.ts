/**
 * Following job lists on GitHub from the background: checking them on a
 * schedule (every hour unless the person picks otherwise), keeping what was
 * found on this browser, the count on the toolbar button, and a notification
 * when the person asked for one.
 *
 * Lists are read from GitHub's raw-content host, which any site may read, so
 * no extra permission is needed; notifications ask for theirs when turned on.
 */
import { browser } from 'wxt/browser';
import {
  countFresh,
  emptyFeedState,
  emptyFilter,
  feedName,
  matches,
  mergeCheck,
  parseFeedInput,
  postingJob,
  rawUrl,
  readList,
  README_NAMES,
  stillFresh,
  textHash,
  type FeedSource,
} from '@/core/feeds/watch';
import type { Handlers } from '@/core/messages';
import * as db from '@/core/storage/db';
import type { Feed, FeedsMeta, Posting } from '@/core/types';
import { newId } from '@/core/util/id';
import { upsertJob } from './jobs';
import { keepAwake } from './keepAwake';
import { openDashboard } from './tabs';

const ALARM = 'smartsubmit-feeds';
const NOTIFICATION = 'smartsubmit-feeds';
const TIMEOUT_MS = 30_000;
/** Never more often than this: the lists change a few times a day. */
export const MIN_INTERVAL_MINUTES = 15;

type MetaEntry = FeedsMeta['byFeed'][string];
const emptyEntry = (): MetaEntry => ({ checkedAt: null, error: '', hash: '', fresh: [], freshMatching: 0 });

/** A problem worth showing as it is. */
class ListProblem extends Error {}

async function download(url: string): Promise<string> {
  let response: Response;
  try {
    // Revalidate with GitHub, which answers "unchanged" from the browser's own copy.
    response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    throw new ListProblem(timedOut ? 'GitHub took too long to answer.' : 'GitHub couldn’t be reached. Check your connection.');
  }
  if (response.status === 404) throw new ListProblem('GitHub has no such file. Check the repository’s name, and that it is public.');
  if (response.status === 403 || response.status === 429) throw new ListProblem('GitHub is turning requests away for now; the next check tries again.');
  if (!response.ok) throw new ListProblem(`GitHub answered with an error (${response.status}).`);
  return response.text();
}

/** The list's file and its text: the file named, or the README of the repository or of the folder. */
async function locate(source: FeedSource): Promise<{ path: string; text: string }> {
  if (source.path) return { path: source.path, text: await download(rawUrl(source)) };
  const folder = source.folder ? `${source.folder}/` : '';
  for (const name of README_NAMES) {
    try {
      return { path: folder + name, text: await download(rawUrl(source, folder + name)) };
    } catch (error) {
      if (!(error instanceof ListProblem) || !/no such file/.test(error.message)) throw error;
    }
  }
  throw new ListProblem(
    folder
      ? `GitHub has no README in ${source.folder} of ${source.repo}. Check the link, or paste the link to the file with the list.`
      : `GitHub has no public repository ${source.repo} with a README. Check the name, or paste the link to the file with the list.`,
  );
}

// One check, addition or change at a time.
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

/** Take in a list's text. Returns the postings that are new since the last check. */
async function absorb(feed: Feed, entry: MetaEntry, text: string, now: number): Promise<{ entry: MetaEntry; added: Posting[] }> {
  const hash = textHash(text);
  if (hash === entry.hash && !entry.error) return { entry: { ...entry, checkedAt: now }, added: [] };
  const postings = readList(feed.path, text, now);
  // An empty read is far likelier a change of layout than a list emptied
  // overnight: keep what was there and say so.
  if (postings.length === 0) throw new ListProblem('SmartSubmit couldn’t find any postings in the list this time. It keeps the last ones it found and tries again at the next check.');
  const merged = mergeCheck((await db.getFeedState(feed.id)) ?? emptyFeedState(), postings, now);
  const fresh = stillFresh(entry.fresh, postings, merged.added);
  await db.mutate([{ op: 'feedState', id: feed.id, value: merged.state }]);
  return { entry: { checkedAt: now, error: '', hash, fresh, freshMatching: countFresh(feed, postings, fresh) }, added: merged.added };
}

async function checkOne(feed: Feed, meta: FeedsMeta, now: number): Promise<Posting[]> {
  const entry = meta.byFeed[feed.id] ?? emptyEntry();
  try {
    const result = await absorb(feed, entry, await download(rawUrl(feed)), now);
    meta.byFeed[feed.id] = result.entry;
    return result.added;
  } catch (error) {
    meta.byFeed[feed.id] = { ...entry, checkedAt: now, error: error instanceof Error ? error.message : String(error) };
    return [];
  }
}

/** Check one list, or every list that isn't paused. */
export function checkFeeds(only?: string): Promise<FeedsMeta> {
  return queued(() =>
    keepAwake(async () => {
      const all = (await db.list('feeds')).map((r) => r.data);
      const due = all.filter((f) => (only ? f.id === only : !f.paused));
      const meta = await db.getFeedsMeta();
      const now = Date.now();
      const found = await Promise.all(due.map(async (feed) => ({ feed, added: await checkOne(feed, meta, now) })));
      await saveMeta(meta, all);
      await notify(found);
      return meta;
    }),
  );
}

/** Store how the checks went, drop lists no longer followed, and update the count on the button. */
async function saveMeta(meta: FeedsMeta, feeds: Feed[]): Promise<void> {
  const ids = new Set(feeds.map((f) => f.id));
  for (const id of Object.keys(meta.byFeed)) if (!ids.has(id)) delete meta.byFeed[id];
  await db.mutate([{ op: 'feedsMeta', value: meta }]);
  await showCount(meta, feeds);
}

async function showCount(meta: FeedsMeta, feeds: Feed[]): Promise<void> {
  const count = feeds.filter((f) => !f.paused).reduce((sum, f) => sum + (meta.byFeed[f.id]?.freshMatching ?? 0), 0);
  try {
    await browser.action.setBadgeBackgroundColor({ color: '#5f3ae9' });
    await browser.action.setBadgeText({ text: count === 0 ? '' : count > 99 ? '99+' : String(count) });
    await browser.action.setTitle({ title: count === 0 ? 'SmartSubmit' : `SmartSubmit: ${count} new job${count === 1 ? '' : 's'} on your lists` });
  } catch {
    // No toolbar button to update (tests, or a browser without one).
  }
}

async function canNotify(): Promise<boolean> {
  try {
    return !!browser.notifications && (await browser.permissions.contains({ permissions: ['notifications'] }));
  } catch {
    return false;
  }
}

async function notify(found: { feed: Feed; added: Posting[] }[]): Promise<void> {
  const news = found.map(({ feed, added }) => ({ feed, added: added.filter((p) => matches(p, feed.filter)) })).filter((n) => n.added.length > 0);
  if (news.length === 0 || !(await db.getSettings()).feeds.notify || !(await canNotify())) return;
  for (const { feed, added } of news) {
    const lines = added.slice(0, 3).map((p) => `${p.company}: ${p.title}${p.location ? ` (${p.location.split('; ')[0]})` : ''}`);
    if (added.length > 3) lines.push(`and ${added.length - 3} more`);
    await browser.notifications
      .create(`${NOTIFICATION}:${feed.id}:${Date.now()}`, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icon/128.png'),
        title: added.length === 1 ? `New job on ${feedName(feed)}` : `${added.length} new jobs on ${feedName(feed)}`,
        message: lines.join('\n'),
      })
      .catch(() => undefined);
  }
}

async function addFeed(input: string): Promise<Feed> {
  const source = parseFeedInput(input);
  if (!source) throw new Error('Enter a GitHub repository as owner/name, or paste a link to it, or to the file or folder with the list.');
  return queued(() =>
    keepAwake(async () => {
      const { path, text } = await locate(source);
      const all = (await db.list('feeds')).map((r) => r.data);
      const same = all.find((f) => f.repo.toLowerCase() === source.repo.toLowerCase() && f.path === path && f.branch === source.branch);
      if (same) throw new Error('You already follow that list.');
      const feed: Feed = { id: newId(), repo: source.repo, branch: source.branch, path, filter: emptyFilter(), paused: false, createdAt: Date.now() };
      const meta = await db.getFeedsMeta();
      // Read it before saving: a file without a list is turned away.
      const now = Date.now();
      const postings = readList(path, text, now);
      if (postings.length === 0) {
        throw new Error(`${path} in ${source.repo} has no table of jobs SmartSubmit can read. Paste the link to the file that has the list (a README with a table, or Simplify's listings.json).`);
      }
      await db.put('feeds', feed.id, feed);
      meta.byFeed[feed.id] = (await absorb(feed, emptyEntry(), text, now)).entry;
      await saveMeta(meta, [...all, feed]);
      await schedule();
      return feed;
    }),
  );
}

/** The person has looked at what's new. */
function markSeen(): Promise<void> {
  return queued(async () => {
    const meta = await db.getFeedsMeta();
    let changed = false;
    for (const entry of Object.values(meta.byFeed)) {
      if (entry.fresh.length === 0 && entry.freshMatching === 0) continue;
      entry.fresh = [];
      entry.freshMatching = 0;
      changed = true;
    }
    if (changed) await saveMeta(meta, (await db.list('feeds')).map((r) => r.data));
  });
}

/**
 * Bring the stored results in line with the lists followed: forget lists that
 * were removed, recount what's new after a filter changed, and read lists that
 * arrived from another browser.
 */
function reconcile(): Promise<void> {
  return queued(async () => {
    const feeds = (await db.list('feeds')).map((r) => r.data);
    const meta = await db.getFeedsMeta();
    const ids = new Set(feeds.map((f) => f.id));
    const gone = Object.keys(meta.byFeed).filter((id) => !ids.has(id));
    if (gone.length > 0) await db.mutate(gone.map((id) => ({ op: 'feedState' as const, id, value: null })));
    const states = await db.getFeedStates(feeds.map((f) => f.id));
    for (const feed of feeds) {
      const entry = meta.byFeed[feed.id];
      const state = states[feed.id];
      if (entry && state) entry.freshMatching = countFresh(feed, state.postings, entry.fresh);
    }
    await saveMeta(meta, feeds);
    const unread = feeds.filter((f) => !f.paused && !meta.byFeed[f.id]);
    for (const feed of unread) void checkFeeds(feed.id);
  });
}

/** Keep the alarm in step with the lists and the chosen interval. */
async function schedule(): Promise<void> {
  const [feeds, settings, existing] = await Promise.all([db.list('feeds'), db.getSettings(), browser.alarms.get(ALARM)]);
  if (!feeds.some((r) => !r.data.paused)) {
    if (existing) await browser.alarms.clear(ALARM);
    return;
  }
  const period = Math.max(MIN_INTERVAL_MINUTES, settings.feeds.intervalMinutes || 60);
  if (existing?.periodInMinutes === period) return;
  await browser.alarms.create(ALARM, { delayInMinutes: period, periodInMinutes: period });
}

/** On startup: lists that missed a check while the browser was closed are checked shortly. */
async function catchUp(): Promise<void> {
  const [feeds, settings, meta] = await Promise.all([db.list('feeds'), db.getSettings(), db.getFeedsMeta()]);
  await showCount(meta, feeds.map((r) => r.data));
  const period = Math.max(MIN_INTERVAL_MINUTES, settings.feeds.intervalMinutes || 60) * 60_000;
  const overdue = feeds.some((r) => !r.data.paused && Date.now() - (meta.byFeed[r.id]?.checkedAt ?? 0) > period);
  if (overdue) setTimeout(() => void checkFeeds(), 5_000);
}

function listenForClicks(): void {
  const notifications = browser.notifications;
  if (!notifications || notifications.onClicked.hasListener(onNotificationClick)) return;
  notifications.onClicked.addListener(onNotificationClick);
}

function onNotificationClick(id: string): void {
  if (!id.startsWith(`${NOTIFICATION}:`)) return;
  void openDashboard('/feeds');
  void browser.notifications?.clear(id);
}

/** Register the schedule and listeners. Call once, synchronously, when the background starts. */
export function startFeeds(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkFeeds();
  });
  listenForClicks();
  // The notifications API appears once its permission is granted.
  browser.permissions?.onAdded?.addListener(() => listenForClicks());
  let soon: ReturnType<typeof setTimeout> | null = null;
  db.onStoreChange((changes) => {
    const feeds = changes.some((c) => c.kind === 'record' && c.collection === 'feeds');
    if (feeds || changes.some((c) => c.kind === 'settings')) void schedule().catch(() => undefined);
    if (!feeds) return;
    if (soon) clearTimeout(soon);
    soon = setTimeout(() => {
      soon = null;
      void reconcile();
    }, 1_000);
  });
  void schedule()
    .then(catchUp)
    .catch(() => undefined);
}

export const feedHandlers = {
  'feeds.add': ({ input }) => addFeed(input),
  'feeds.check': ({ id }) => checkFeeds(id),
  'feeds.seen': () => markSeen(),
  'feeds.track': async ({ feedId, key }) => {
    const posting = (await db.getFeedState(feedId))?.postings.find((p) => p.key === key);
    if (!posting) throw new Error('That posting is no longer on the list.');
    return upsertJob(postingJob(posting), 'saved');
  },
} satisfies Partial<Handlers>;
