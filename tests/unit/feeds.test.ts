import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { cellText, cleanUrl, keyOf, parseListing, parseSimplifyListings, postedTime } from '@/core/feeds/parse';
import {
  countFresh,
  emptyFeedState,
  emptyFilter,
  feedName,
  matches,
  mergeCheck,
  pageUrl,
  parseFeedInput,
  postingJob,
  rawUrl,
  readList,
  stillFresh,
} from '@/core/feeds/watch';
import type { Handlers } from '@/core/messages';
import type { Feed, FeedFilter, Posting } from '@/core/types';

// Rows invented for the tests, in the layouts the public lists use.

const NOW = Date.UTC(2026, 11, 9, 12);
const DAY = 86_400_000;

const HTML_LIST = `
# Summer 2027 Tech Internships

## 💻 Software Engineering Internship Roles

[⬆️ Back to Top ⬆️](#summer-2027-tech-internships)

<table>
<thead>
<tr>
<th>Company</th>
<th>Role</th>
<th>Location</th>
<th>Application</th>
<th>Age</th>
</tr>
</thead>
<tbody>
<tr>
<td><strong><a href="https://simplify.jobs/c/Northwind?utm_source=GHList&utm_medium=company">Northwind Robotics</a></strong></td>
<td>Software Engineer Intern 🛂</td>
<td>Toronto, ON</td>
<td><div align="center"><a href="https://job-boards.greenhouse.io/northwind/jobs/4001?gh_src=x&utm_source=Simplify&ref=Simplify"><img src="https://i.imgur.com/apply.png" width="50" alt="Apply"></a> <a href="https://simplify.jobs/p/abc?utm_source=GHList"><img src="https://i.imgur.com/simplify.png" width="28" alt="Simplify"></a></div></td>
<td>2d</td>
</tr>
<tr>
<td>↳</td>
<td>Data Engineering Intern 🇺🇸</td>
<td><details><summary><strong>3 locations</strong></summary>Austin, TX<br>Seattle, WA<br>Remote in USA</details></td>
<td><div align="center"><a href="https://jobs.ashbyhq.com/northwind/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f/application?utm_source=Simplify&amp;ref=Simplify"><img src="https://i.imgur.com/apply.png" alt="Apply"></a></div></td>
<td>5d</td>
</tr>
<tr>
<td><strong>Initech</strong></td>
<td>🔥 Backend Developer Co-op</td>
<td>Waterloo, ON</td>
<td>🔒</td>
<td>1mo</td>
</tr>
</tbody>
</table>

---

<div align="center" id="github-cutoff-warning">
  <h2>🔗 See Full List</h2>
</div>

<table>
<thead><tr><th>Company</th><th>Role</th><th>Location</th><th>Application</th><th>Age</th></tr></thead>
<tbody>
<tr><td><strong><a href="https://simplify.jobs/c/Globex">Globex &amp; Co</a></strong></td><td>Machine Learning Intern</td><td>Remote in Canada</td><td><a href="https://globex.wd5.myworkdayjobs.com/en-US/Careers/job/Remote/ML-Intern_R-778?source=Simplify"><img alt="Apply"></a></td><td>3w</td></tr>
</tbody>
</table>

## 📈 Quantitative Finance Internship Roles

<table>
<thead><tr><th>Company</th><th>Role</th><th>Location</th><th>Application</th><th>Age</th></tr></thead>
<tbody>
<tr><td><strong>Hooli Capital</strong></td><td>Quant Research Intern 🎓</td><td>New York, NY</td><td><a href="https://hooli.example/careers/quant?utm_campaign=list"><img alt="Apply"></a></td><td>0d</td></tr>
</tbody>
</table>
`;

const MARKDOWN_LIST = `
## The List 🚴🏔
### Legend
- 🛂 - Does NOT offer Sponsorship

| Company | Role | Location | Application/Link | Date Posted |
| ------- | ---- | -------- | ---------------- | ----------- |
| **[Vandelay](https://simplify.jobs/c/Vandelay)** | Software Intern | Chicago, IL</br>Remote | <a href="https://jobs.lever.co/vandelay/9a8b7c6d-1111-2222-3333-444455556666/apply?lever-source=Simplify"><img src="https://i.imgur.com/apply.png" width="118" alt="Apply"></a> | Mar 03 |
| ↳ | Firmware Intern 🛂 | Chicago, IL | <a href="https://jobs.lever.co/vandelay/0f0e0d0c-1111-2222-3333-444455556666/apply"><img alt="Apply"></a> | Feb 27 |
| **Pied Piper** | Platform Intern | Palo Alto, CA | 🔒 | Feb 20 |
| ~~Hooli~~ | ~~Search Intern~~ | Mountain View, CA | <a href="https://hooli.example/search"><img alt="Apply"></a> | Feb 18 |
`;

const NAME_LIST = `
## The List

| Name | Location | Notes |
|---|---|---|
| [Acme Corp](https://acme.example/careers?experience=junior) | Chicago | Various Junior Developer Positions |
| ~~[Old Co](https://old.example/jobs)~~ | Boston | Closed |
`;

describe('reading job lists', () => {
  it('reads Simplify’s HTML tables, section by section', () => {
    const postings = parseListing(HTML_LIST, NOW);
    expect(postings.map((p) => [p.company, p.title, p.category])).toEqual([
      ['Northwind Robotics', 'Software Engineer Intern', 'Software Engineering'],
      ['Northwind Robotics', 'Data Engineering Intern', 'Software Engineering'],
      // Under the "See Full List" cut-off, still the same section.
      ['Globex & Co', 'Machine Learning Intern', 'Software Engineering'],
      ['Hooli Capital', 'Quant Research Intern', 'Quantitative Finance'],
    ]);
    const [first, second, third, fourth] = postings;
    // The application, not the list maker's page, and without tracking.
    expect(first!.url).toBe('https://job-boards.greenhouse.io/northwind/jobs/4001?gh_src=x');
    expect(first!.notes).toEqual(['No sponsorship']);
    expect(first!.posted).toBe('2d');
    expect(first!.postedAt).toBe(NOW - 2 * DAY);
    expect(second!.location).toBe('Austin, TX; Seattle, WA; Remote in USA');
    expect(second!.url).toBe('https://jobs.ashbyhq.com/northwind/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f/application');
    expect(second!.notes).toEqual(['U.S. citizenship required']);
    expect(third!.url).toBe('https://globex.wd5.myworkdayjobs.com/en-US/Careers/job/Remote/ML-Intern_R-778');
    expect(fourth!.notes).toEqual(['Advanced degree required']);
    expect(fourth!.url).toBe('https://hooli.example/careers/quant');
  });

  it('reads Markdown tables, leaving out closed and struck-through rows', () => {
    const postings = parseListing(MARKDOWN_LIST, Date.UTC(2026, 3, 1));
    expect(postings.map((p) => [p.company, p.title, p.location])).toEqual([
      ['Vandelay', 'Software Intern', 'Chicago, IL; Remote'],
      ['Vandelay', 'Firmware Intern', 'Chicago, IL'],
    ]);
    expect(postings[0]!.url).toBe('https://jobs.lever.co/vandelay/9a8b7c6d-1111-2222-3333-444455556666/apply?lever-source=Simplify');
    expect(postings[0]!.postedAt).toBe(Date.UTC(2026, 2, 3));
    // "Legend" and "The List" name no section.
    expect(postings[0]!.category).toBe('');
  });

  it('reads lists with a name, a place and notes', () => {
    const postings = parseListing(NAME_LIST, NOW);
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({ company: 'Acme Corp', title: 'Various Junior Developer Positions', location: 'Chicago', url: 'https://acme.example/careers?experience=junior' });
  });

  it('reads Simplify’s listings.json, open and visible postings only', () => {
    const postings = parseSimplifyListings([
      { id: 'a1', company_name: 'Northwind', title: 'SWE Intern', locations: ['Toronto, ON', 'Remote'], url: 'https://northwind.example/jobs/1?utm_source=Simplify', date_posted: NOW / 1000, active: true, is_visible: true, sponsorship: 'Does Not Offer Sponsorship' },
      { id: 'a2', company_name: 'Initech', title: 'Closed', url: 'https://initech.example/2', active: false, is_visible: true },
      { id: 'a3', company_name: 'Globex', title: 'Hidden', url: 'https://globex.example/3', active: true, is_visible: false },
      { id: 'a4', company_name: 'Hooli', title: 'Citizens', url: 'https://hooli.example/4', sponsorship: 'U.S. Citizenship is Required' },
    ]);
    expect(postings.map((p) => p.company)).toEqual(['Northwind', 'Hooli']);
    expect(postings[0]).toMatchObject({ location: 'Toronto, ON; Remote', url: 'https://northwind.example/jobs/1', postedAt: NOW, notes: ['No sponsorship'] });
    expect(postings[1]!.notes).toEqual(['U.S. citizenship required']);
    expect(readList('.github/scripts/listings.json', '[{"company_name":"A","title":"B","url":"https://a.example"}]')).toHaveLength(1);
    expect(readList('listings.json', 'not json')).toEqual([]);
  });

  it('cleans cells, links and dates', () => {
    expect(cellText('<strong><a href="x">AT&amp;T</a></strong> 🔥')).toBe('AT&T');
    expect(cellText('**[Acme](https://acme.example)**')).toBe('Acme');
    expect(cleanUrl('https://a.example/j?id=3&utm_source=GHList&ref=Simplify&src=github')).toBe('https://a.example/j?id=3');
    expect(cleanUrl('https://a.example/j?ref=team')).toBe('https://a.example/j?ref=team');
    expect(postedTime('1mo', NOW)).toBe(NOW - 30 * DAY);
    expect(postedTime('2w', NOW)).toBe(NOW - 14 * DAY);
    // A date without a year is the latest one not in the future.
    expect(postedTime('Dec 20', NOW)).toBe(Date.UTC(2025, 11, 20));
    expect(postedTime('Mar 03, 2025', NOW)).toBe(Date.UTC(2025, 2, 3));
    expect(postedTime('', NOW)).toBeNull();
    expect(keyOf('A', 'B')).toBe(keyOf(' a ', 'b'));
    expect(keyOf('A', 'B')).not.toBe(keyOf('A', 'C'));
  });

  it('keeps reading past a character that does not exist', () => {
    expect(cellText('Acme &#99999999; &#x110000; &#65;')).toBe('Acme &#99999999; &#x110000; A');
    const list = MARKDOWN_LIST.replace('Software Intern', 'Software &#99999999; Intern');
    expect(parseListing(list, Date.UTC(2026, 3, 1)).map((p) => p.title)).toEqual(['Software &#99999999; Intern', 'Firmware Intern']);
  });

  it('reads a list saved with Windows line endings, section by section', () => {
    const header = '| Company | Role | Location | Application/Link | Date Posted |\n| --- | --- | --- | --- | --- |';
    const row = (company: string, title: string) => `| ${company} | ${title} | Austin, TX | <a href="https://${company.toLowerCase()}.example/${title.length}">Apply</a> | Mar 01 |`;
    const software = Array.from({ length: 30 }, (_, k) => row('Vandelay', `Software Intern ${'I'.repeat(k + 1)}`));
    const list = `## Software Engineering\n\n${header}\n${software.join('\n')}\n\n## Hardware\n\n${header}\n${row('Initech', 'FPGA Intern')}\n`;
    const unix = parseListing(list, Date.UTC(2026, 3, 1));
    expect(unix).toHaveLength(31);
    expect(unix.at(0)!.category).toBe('Software Engineering');
    expect(unix.at(-1)).toMatchObject({ title: 'FPGA Intern', category: 'Hardware' });
    expect(parseListing(list.replace(/\n/g, '\r\n'), Date.UTC(2026, 3, 1))).toEqual(unix);
  });

  it('only links to web addresses', () => {
    const postings = parseSimplifyListings([
      { id: 'a1', company_name: 'Northwind', title: 'SWE Intern', url: 'javascript:alert(1)' },
      { id: 'a2', company_name: 'Initech', title: 'SWE Intern', url: 'data:text/html,hi' },
      { id: 'a3', company_name: 'Globex', title: 'SWE Intern', url: ' HTTPS://globex.example/3 ' },
    ]);
    expect(postings.map((p) => [p.company, p.url])).toEqual([['Globex', 'https://globex.example/3']]);
    const table = '| Company | Role | Location | Link |\n|---|---|---|---|\n| Acme | Intern | Remote | <a href="javascript:alert(1)">Apply</a> |\n';
    expect(parseListing(table, NOW).map((p) => [p.company, p.url])).toEqual([['Acme', '']]);
  });
});

describe('following a list', () => {
  it('reads what people paste', () => {
    expect(parseFeedInput('SimplifyJobs/New-Grad-Positions')).toEqual({ repo: 'SimplifyJobs/New-Grad-Positions', branch: '', path: '' });
    expect(parseFeedInput('https://github.com/SimplifyJobs/New-Grad-Positions/')).toEqual({ repo: 'SimplifyJobs/New-Grad-Positions', branch: '', path: '' });
    expect(parseFeedInput('github.com/o/n#readme')).toEqual({ repo: 'o/n', branch: '', path: '' });
    expect(parseFeedInput('https://github.com/o/n/blob/dev/README-Off-Season.md')).toEqual({ repo: 'o/n', branch: 'dev', path: 'README-Off-Season.md' });
    expect(parseFeedInput('https://github.com/o/n/blob/HEAD/lists/2027.md')).toEqual({ repo: 'o/n', branch: '', path: 'lists/2027.md' });
    expect(parseFeedInput('https://github.com/o/n/tree/main')).toEqual({ repo: 'o/n', branch: 'main', path: '' });
    expect(parseFeedInput('https://github.com/o/n/tree/main/lists/2027')).toEqual({ repo: 'o/n', branch: 'main', path: '', folder: 'lists/2027' });
    expect(parseFeedInput('https://raw.githubusercontent.com/o/n/refs/heads/dev/.github/scripts/listings.json')).toEqual({ repo: 'o/n', branch: 'dev', path: '.github/scripts/listings.json' });
    expect(parseFeedInput('git@github.com:o/n.git')).toEqual({ repo: 'o/n', branch: '', path: '' });
    for (const bad of ['', 'hello', 'o/n/x', 'https://gitlab.com/o/n', 'https://github.com/o', '../x', 'https://raw.githubusercontent.com/o/n/main']) {
      expect(parseFeedInput(bad), bad).toBeNull();
    }
  });

  it('names and links a list', () => {
    const readme = { repo: 'o/n', branch: '', path: 'README.md' };
    const other = { repo: 'o/n', branch: 'dev', path: 'Off Season.md' };
    expect(rawUrl(readme)).toBe('https://raw.githubusercontent.com/o/n/HEAD/README.md');
    expect(rawUrl(other)).toBe('https://raw.githubusercontent.com/o/n/dev/Off%20Season.md');
    expect(pageUrl(readme)).toBe('https://github.com/o/n');
    expect(pageUrl(other)).toBe('https://github.com/o/n/blob/dev/Off Season.md');
    expect(feedName(readme)).toBe('o/n');
    expect(feedName(other)).toBe('o/n · Off Season.md');
    expect(feedName({ repo: 'o/n', branch: '', path: 'lists/README.md' })).toBe('o/n · lists');
    expect(feedName({ repo: 'o/n', branch: '', path: '' })).toBe('o/n');
  });

  const posting = (key: string, extra: Partial<Posting> = {}): Posting => ({
    key,
    company: 'Acme',
    title: 'Software Engineer Intern',
    location: 'Toronto, ON',
    url: `https://acme.example/${key}`,
    category: 'Software Engineering',
    posted: '',
    postedAt: null,
    notes: [],
    ...extra,
  });

  it('counts nothing as new on the first read, and only additions after it', () => {
    const first = mergeCheck(emptyFeedState(), [posting('a'), posting('b')], NOW);
    expect(first.added).toEqual([]);
    expect(first.state.baselineAt).toBe(NOW);
    const second = mergeCheck(first.state, [posting('a'), posting('b'), posting('c')], NOW + DAY);
    expect(second.added.map((p) => p.key)).toEqual(['c']);
    expect(second.state.seen).toEqual({ a: NOW, b: NOW, c: NOW + DAY });
    // "b" leaves the list and comes back a month later: not news.
    const third = mergeCheck(second.state, [posting('a'), posting('c')], NOW + 2 * DAY);
    expect(third.state.goneAt).toEqual({ b: NOW + 2 * DAY });
    const fourth = mergeCheck(third.state, [posting('a'), posting('b'), posting('c')], NOW + 30 * DAY);
    expect(fourth.added).toEqual([]);
    expect(fourth.state.goneAt).toEqual({});
    // Away for a day after five months on the list: still remembered.
    const listed = mergeCheck(fourth.state, [posting('a'), posting('c')], NOW + 150 * DAY);
    expect(mergeCheck(listed.state, [posting('a'), posting('b'), posting('c')], NOW + 151 * DAY).added).toEqual([]);
    // After four months away it is forgotten, so its return is news.
    const away = mergeCheck(listed.state, [posting('a')], NOW + 271 * DAY);
    expect(away.state.seen).not.toHaveProperty('b');
    expect(mergeCheck(away.state, [posting('a'), posting('b')], NOW + 272 * DAY).added.map((p) => p.key)).toEqual(['b']);
    // A list that was empty at first still has a baseline: its first postings are new.
    const empty = mergeCheck(emptyFeedState(), [], NOW);
    expect(mergeCheck(empty.state, [posting('z')], NOW + DAY).added.map((p) => p.key)).toEqual(['z']);
  });

  it('keeps what is waiting until it is looked at, while it is still listed', () => {
    expect(stillFresh(['a', 'gone'], [posting('a'), posting('b')], [posting('b')])).toEqual(['a', 'b']);
  });

  it('filters by role, place and the list’s markers', () => {
    const f = (patch: Partial<FeedFilter>): FeedFilter => ({ ...emptyFilter(), ...patch });
    const p = posting('a');
    expect(matches(p, emptyFilter())).toBe(true);
    expect(matches(p, f({ roles: 'engineer' }))).toBe(true);
    expect(matches(p, f({ roles: 'software' }))).toBe(true);
    expect(matches(p, f({ roles: 'data, product' }))).toBe(false);
    // Short terms are whole words: "ML" isn't in "HTML".
    expect(matches(posting('h', { title: 'HTML Developer Intern', category: '' }), f({ roles: 'ML' }))).toBe(false);
    expect(matches(posting('m', { title: 'ML Intern', category: '' }), f({ roles: 'ml' }))).toBe(true);
    // A country finds its cities.
    expect(matches(p, f({ locations: 'Canada' }))).toBe(true);
    expect(matches(p, f({ locations: 'Toronto' }))).toBe(true);
    expect(matches(p, f({ locations: 'USA, Remote' }))).toBe(false);
    expect(matches(posting('r', { location: 'Remote in USA' }), f({ locations: 'remote' }))).toBe(true);
    expect(matches(p, f({ exclude: 'senior, acme' }))).toBe(false);
    expect(matches(posting('c', { notes: ['U.S. citizenship required'] }), f({ hideCitizenOnly: true }))).toBe(false);
    expect(matches(posting('s', { notes: ['No sponsorship'] }), f({ hideNoSponsorship: true }))).toBe(false);
    expect(matches(posting('s', { notes: ['No sponsorship'] }), f({ hideCitizenOnly: true }))).toBe(true);
  });

  it('counts what is waiting and passes the filter', () => {
    const feed = { filter: { ...emptyFilter(), locations: 'Canada' } } as Feed;
    const list = [posting('a'), posting('b', { location: 'Austin, TX' }), posting('c')];
    expect(countFresh(feed, list, ['a', 'b'])).toBe(1);
    expect(countFresh(feed, list, [])).toBe(0);
  });

  it('tracks a posting under the key its own page gives', () => {
    expect(postingJob(posting('g', { url: 'https://job-boards.greenhouse.io/northwind/jobs/4001' }))).toMatchObject({
      key: 'greenhouse:northwind/4001',
      site: 'greenhouse',
      title: 'Software Engineer Intern',
      company: 'Acme',
    });
    const ashby = postingJob(posting('s', { url: 'https://jobs.ashbyhq.com/northwind/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f/application' }));
    expect(ashby.key).toBe('ashby:northwind/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f');
    expect(ashby.url).toBe('https://jobs.ashbyhq.com/northwind/2f1d1c5e-3a4b-4c6d-8e9f-0a1b2c3d4e5f');
    expect(postingJob(posting('n', { url: '' })).key).toBe('list:n');
  });
});

describe('checking lists in the background', () => {
  const ROWS = [
    '| Company | Role | Location | Application |',
    '| --- | --- | --- | --- |',
    '| **Northwind** | Software Intern | Toronto, ON | <a href="https://job-boards.greenhouse.io/northwind/jobs/1"><img alt="Apply"></a> |',
    '| **Initech** | Data Intern | Austin, TX | <a href="https://job-boards.greenhouse.io/initech/jobs/2"><img alt="Apply"></a> |',
  ];
  let files: Record<string, string>;

  beforeEach(() => {
    fakeBrowser.reset();
    files = { 'https://raw.githubusercontent.com/acme/jobs/HEAD/README.md': ROWS.join('\n') };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url in files ? new Response(files[url], { status: 200 }) : new Response('404: Not Found', { status: 404 }))),
    );
  });

  async function background() {
    const [{ feedHandlers }, db] = await Promise.all([import('@/background/feeds'), import('@/core/storage/db')]);
    const handlers = feedHandlers as unknown as Pick<Handlers, keyof typeof feedHandlers>;
    const call = <K extends keyof typeof feedHandlers>(type: K, payload: Parameters<Handlers[K]>[0]): Promise<Awaited<ReturnType<Handlers[K]>>> =>
      Promise.resolve(handlers[type](payload as never, {})) as Promise<Awaited<ReturnType<Handlers[K]>>>;
    return { call, db };
  }

  it('follows a list, finds what is new, and tracks a posting', async () => {
    const { call, db } = await background();
    const feed = await call('feeds.add', { input: 'https://github.com/acme/jobs' });
    expect(feed).toMatchObject({ repo: 'acme/jobs', branch: '', path: 'README.md', paused: false });
    expect((await db.getFeedState(feed.id))?.postings).toHaveLength(2);
    expect((await db.getFeedsMeta()).byFeed[feed.id]).toMatchObject({ error: '', fresh: [], freshMatching: 0 });
    expect(await fakeBrowser.alarms.get('smartsubmit-feeds')).toMatchObject({ periodInMinutes: 60 });

    await expect(call('feeds.add', { input: 'acme/jobs' })).rejects.toThrow(/already follow/);

    // Two postings are added; the filter lets one through.
    files['https://raw.githubusercontent.com/acme/jobs/HEAD/README.md'] = [
      ...ROWS,
      '| **Globex** | Platform Intern | Remote in Canada | <a href="https://jobs.lever.co/globex/9a8b7c6d-1111-2222-3333-444455556666"><img alt="Apply"></a> |',
      '| **Hooli** | Search Intern | Mountain View, CA | <a href="https://hooli.example/1"><img alt="Apply"></a> |',
    ].join('\n');
    await db.put('feeds', feed.id, { ...feed, filter: { ...emptyFilter(), locations: 'Canada' } });
    const meta = await call('feeds.check', {});
    expect(meta.byFeed[feed.id]!.fresh).toHaveLength(2);
    expect(meta.byFeed[feed.id]!.freshMatching).toBe(1);
    expect(await fakeBrowser.action.getBadgeText({})).toBe('1');

    // Unchanged since: nothing more to read.
    const again = await call('feeds.check', { id: feed.id });
    expect(again.byFeed[feed.id]!.freshMatching).toBe(1);

    await call('feeds.seen', undefined);
    expect((await db.getFeedsMeta()).byFeed[feed.id]).toMatchObject({ fresh: [], freshMatching: 0 });
    expect(await fakeBrowser.action.getBadgeText({})).toBe('');

    const globex = (await db.getFeedState(feed.id))!.postings.find((p) => p.company === 'Globex')!;
    const job = await call('feeds.track', { feedId: feed.id, key: globex.key });
    expect(job).toMatchObject({ key: 'lever:globex/9a8b7c6d-1111-2222-3333-444455556666', title: 'Platform Intern', company: 'Globex', status: 'saved' });
    // Tracking it twice keeps one record.
    await call('feeds.track', { feedId: feed.id, key: globex.key });
    expect(await db.list('jobs')).toHaveLength(1);
  });

  it('reads the README in a folder someone links to', async () => {
    const { call } = await background();
    files['https://raw.githubusercontent.com/acme/jobs/main/2027/README.md'] = ROWS.join('\n');
    const feed = await call('feeds.add', { input: 'https://github.com/acme/jobs/tree/main/2027' });
    expect(feed).toMatchObject({ repo: 'acme/jobs', branch: 'main', path: '2027/README.md' });
    await expect(call('feeds.add', { input: 'https://github.com/acme/jobs/tree/main/2028' })).rejects.toThrow(/no README in 2028 of acme\/jobs/);
  });

  it('says what went wrong, and keeps what it had', async () => {
    const { call, db } = await background();
    await expect(call('feeds.add', { input: 'acme/missing' })).rejects.toThrow(/no public repository acme\/missing/);
    await expect(call('feeds.add', { input: 'not a repository' })).rejects.toThrow(/owner\/name/);
    files['https://raw.githubusercontent.com/acme/prose/HEAD/README.md'] = '# Just some words';
    await expect(call('feeds.add', { input: 'acme/prose' })).rejects.toThrow(/no table of jobs/);
    expect(await db.list('feeds')).toHaveLength(0);

    const feed = await call('feeds.add', { input: 'acme/jobs' });
    delete files['https://raw.githubusercontent.com/acme/jobs/HEAD/README.md'];
    const meta = await call('feeds.check', {});
    expect(meta.byFeed[feed.id]!.error).toMatch(/no such file/);
    expect((await db.getFeedState(feed.id))?.postings).toHaveLength(2);
  });

  it('notifies about new postings when asked to', async () => {
    const { call, db } = await background();
    const feed = await call('feeds.add', { input: 'acme/jobs' });
    await db.saveSettings({ ...(await db.getSettings()), feeds: { intervalMinutes: 60, notify: true } });
    const permissions = fakeBrowser.permissions as unknown as { contains: (p: unknown) => Promise<boolean> };
    permissions.contains = async () => true;
    const create = vi.spyOn(fakeBrowser.notifications, 'create');
    files['https://raw.githubusercontent.com/acme/jobs/HEAD/README.md'] = [...ROWS, '| **Globex** | Platform Intern | Remote | <a href="https://globex.example/1"><img alt="Apply"></a> |'].join('\n');
    await call('feeds.check', { id: feed.id });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![1]).toMatchObject({ type: 'basic', title: 'New job on acme/jobs', message: 'Globex: Platform Intern (Remote)' });
  });
});
