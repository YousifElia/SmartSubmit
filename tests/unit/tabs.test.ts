import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { openDashboard } from '@/background/tabs';

const DASHBOARD = 'chrome-extension://test-extension-id/dashboard.html';

/** Every tab's address, leaving out the window's own empty tab. */
async function urls(): Promise<string[]> {
  return (await fakeBrowser.tabs.query({})).map((t) => t.url ?? '').filter(Boolean);
}

describe('opening the dashboard', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await fakeBrowser.windows.create({});
  });

  it('opens a route in a new tab, leaving a dashboard tab on another page as it is', async () => {
    const profile = await fakeBrowser.tabs.create({ url: `${DASHBOARD}#/profile` });
    await openDashboard('/feeds');
    expect(await urls()).toEqual([`${DASHBOARD}#/profile`, `${DASHBOARD}#/feeds`]);
    expect((await fakeBrowser.tabs.get(profile.id!)).url).toBe(`${DASHBOARD}#/profile`);
  });

  it('brings forward a dashboard tab already on the route', async () => {
    const feeds = await fakeBrowser.tabs.create({ url: `${DASHBOARD}#/feeds` });
    await fakeBrowser.tabs.create({ url: 'https://example.com/', active: true });
    await openDashboard('/feeds');
    expect(await urls()).toHaveLength(2);
    expect((await fakeBrowser.tabs.get(feeds.id!)).active).toBe(true);
  });

  it('without a route, brings forward whichever dashboard tab is open', async () => {
    await fakeBrowser.tabs.create({ url: `${DASHBOARD}#/profile` });
    await openDashboard();
    expect(await urls()).toEqual([`${DASHBOARD}#/profile`]);
    fakeBrowser.reset();
    await fakeBrowser.windows.create({});
    await openDashboard();
    expect(await urls()).toEqual([`${DASHBOARD}#/`]);
  });

  it('finds its own tabs through the browser’s list of its pages where there is one', async () => {
    const tab = await fakeBrowser.tabs.create({ url: 'about:blank' });
    // Chrome hides other tabs' addresses without the "tabs" permission, but lists the extension's own pages.
    const getContexts = vi.fn(async () => [{ tabId: tab.id!, windowId: tab.windowId!, documentUrl: `${DASHBOARD}#/jobs` }]);
    (fakeBrowser.runtime as unknown as { getContexts: typeof getContexts }).getContexts = getContexts;
    try {
      await openDashboard('/jobs');
      expect(getContexts).toHaveBeenCalledWith({ contextTypes: ['TAB'] });
      expect(await urls()).toEqual(['about:blank']);
    } finally {
      delete (fakeBrowser.runtime as unknown as { getContexts?: unknown }).getContexts;
    }
  });
});
