import { browser } from 'wxt/browser';

interface DashboardTab {
  tabId: number;
  windowId: number;
  url: string;
}

/** The tabs showing the dashboard. */
async function dashboardTabs(base: string): Promise<DashboardTab[]> {
  try {
    // Chrome lists the extension's own pages, whatever it may see of other tabs.
    const contexts = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
    return contexts.flatMap((c) => (c.tabId >= 0 && c.documentUrl?.startsWith(base) ? [{ tabId: c.tabId, windowId: c.windowId, url: c.documentUrl }] : []));
  } catch {
    // Firefox has no such list: the tabs whose address it shows.
    const tabs = await browser.tabs.query({});
    return tabs.flatMap((t) => (t.id !== undefined && t.url?.startsWith(base) ? [{ tabId: t.id, windowId: t.windowId ?? -1, url: t.url }] : []));
  }
}

/**
 * Open the dashboard, at a route if one is given. A dashboard tab already
 * there is brought forward; otherwise the route opens in a new tab, rather
 * than taking over a dashboard tab that may hold something half typed.
 * Without a route, any dashboard tab will do.
 */
export async function openDashboard(route?: string): Promise<void> {
  const base = browser.runtime.getURL('/dashboard.html');
  const url = `${base}#${route ?? '/'}`;
  const open = await dashboardTabs(base);
  const existing = route === undefined ? open[0] : open.find((t) => t.url === url);
  if (existing) {
    await browser.tabs.update(existing.tabId, { active: true });
    if (existing.windowId >= 0) await browser.windows.update(existing.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({ url });
}
