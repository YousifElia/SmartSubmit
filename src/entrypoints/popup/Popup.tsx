import { useEffect, useState } from 'react';
import { LayoutDashboard, Mail, Rss, Wand2 } from 'lucide-react';
import { browser } from 'wxt/browser';
import { isWebmail } from '@/core/jobs/email';
import { send, type EmailFound, type PageStatus } from '@/core/messages';
import { SITE_NAMES } from '@/core/sites';
import * as db from '@/core/storage/db';
import type { Job } from '@/core/types';
import { EmailUpdate } from '@/ui/email/EmailUpdate';
import { Logo } from '@/ui/Logo';
import { Button, Spinner } from '@/ui/kit';

type View =
  | { state: 'loading' }
  | { state: 'ready'; tabId: number | null; webPage: boolean; webmail: boolean; status: PageStatus | null };

type Reading = { state: 'idle' } | { state: 'busy' } | { state: 'none' } | { state: 'found'; found: EmailFound; jobs: Job[] };

export function Popup() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // New postings on the followed job lists: what the count on the button means.
  const [fresh, setFresh] = useState(0);

  useEffect(() => {
    void Promise.all([db.list('feeds'), db.getFeedsMeta()])
      .then(([feeds, meta]) => setFresh(feeds.filter((r) => !r.data.paused).reduce((n, r) => n + (meta.byFeed[r.id]?.freshMatching ?? 0), 0)))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void (async () => {
      // The tab the toolbar button was clicked in. (Tests, which can't click it,
      // open this page in a tab of its own and name the tab it's for.)
      const named = Number(new URLSearchParams(window.location.search).get('tab'));
      const [tab] = named ? [await browser.tabs.get(named)] : await browser.tabs.query({ active: true, currentWindow: true });
      const tabId = tab?.id ?? null;
      const webPage = /^https?:/i.test(tab?.url ?? '');
      // A mail site: it offers to read the open email instead of filling a form.
      const webmail = isWebmail(tab?.url ?? '');
      const status = tabId !== null && webPage && !webmail ? await send('page.status', { tabId }).catch(() => null) : null;
      setView({ state: 'ready', tabId, webPage, webmail, status });
    })();
  }, []);

  const [reading, setReading] = useState<Reading>({ state: 'idle' });
  // Once an application is updated, its own button leads to the dashboard.
  const [updated, setUpdated] = useState(false);
  const readEmail = async () => {
    if (view.state !== 'ready' || view.tabId === null) return;
    setReading({ state: 'busy' });
    setError('');
    try {
      const [found, jobs] = await Promise.all([send('email.read', { tabId: view.tabId }), db.list('jobs')]);
      setReading(found ? { state: 'found', found, jobs: jobs.map((r) => r.data) } : { state: 'none' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SmartSubmit couldn’t read this page.');
      setReading({ state: 'idle' });
    }
  };

  const activate = async (run: boolean) => {
    if (view.state !== 'ready' || view.tabId === null) return;
    setBusy(true);
    setError('');
    try {
      await send('page.activate', { tabId: view.tabId, run });
      window.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SmartSubmit could not run on this page.');
      setBusy(false);
    }
  };

  return (
    <div className={reading.state === 'found' ? 'w-[360px] bg-white p-4' : 'w-[320px] bg-white p-4'}>
      <Logo size={24} />
      <div className="mt-4 space-y-3">
        {view.state === 'loading' ? (
          <Spinner className="h-5 w-5 text-slate-400" />
        ) : view.webmail ? (
          reading.state === 'found' ? (
            <EmailUpdate
              compact
              message={reading.found.message}
              jobs={reading.jobs}
              onUpdated={() => setUpdated(true)}
              onOpenJob={async (job) => {
                await send('dashboard.open', { route: `/jobs/${job.id}` });
                window.close();
              }}
            />
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-slate-600">
                {reading.state === 'none'
                  ? 'SmartSubmit couldn’t find an open email here. Open the email, or select its text, and try again.'
                  : 'Open an email about one of your applications, and SmartSubmit can update its status.'}
              </p>
              <Button variant="primary" className="w-full" busy={reading.state === 'busy'} icon={<Mail size={15} />} onClick={() => void readEmail()}>
                Update from this email
              </Button>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Reads only this email, here on your computer, and keeps none of it. Nothing changes until you confirm.
              </p>
            </>
          )
        ) : !view.webPage ? (
          <p className="text-[13px] leading-relaxed text-slate-500">
            Open a job application in this tab and SmartSubmit can fill it in.
          </p>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed text-slate-600">
              {view.status?.hasForm
                ? `Found an application with ${view.status.fieldCount} questions${
                    view.status.site !== 'generic' ? ` on ${SITE_NAMES[view.status.site]}` : ''
                  }.`
                : view.status
                  ? 'No application form found on this page yet.'
                  : 'SmartSubmit doesn’t run here by itself. Start it for this page and it will look for a form.'}
            </p>
            <Button variant="primary" className="w-full" busy={busy} icon={<Wand2 size={15} />} onClick={() => void activate(true)}>
              Autofill this page
            </Button>
          </>
        )}
        {error && <p className="text-xs text-red-600">{error}</p>}
        {fresh > 0 && (
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-left text-[13px] font-medium text-brand-700 hover:bg-brand-100"
            onClick={async () => {
              await send('dashboard.open', { route: '/feeds' });
              window.close();
            }}
          >
            <Rss size={15} />
            {fresh} new job{fresh === 1 ? '' : 's'} on your lists
          </button>
        )}
        {!updated && (
          <Button
            className="w-full"
            icon={<LayoutDashboard size={15} />}
            onClick={async () => {
              await send('dashboard.open', {});
              window.close();
            }}
          >
            Open dashboard
          </Button>
        )}
        {!(view.state === 'ready' && view.webmail) && <p className="text-[11px] leading-relaxed text-slate-400">You always review and submit yourself.</p>}
      </div>
    </div>
  );
}
