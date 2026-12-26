/**
 * Reading the email open in a webmail tab, when the person asks from the
 * toolbar popup. The toolbar click grants access to that one tab (activeTab);
 * this runs a small script there that returns the open message as text, and
 * nothing is kept: the popup reads it, suggests a change, and forgets it.
 */
import { browser } from 'wxt/browser';
import { parseSender, sentDate, withoutQuotes, type EmailMessage } from '@/core/jobs/email';
import type { EmailFound, Handlers } from '@/core/messages';

/** What the page script returns, as the page shows it. */
interface PageEmail {
  subject: string;
  /** "Name <address>", or whatever the page shows for the sender. */
  from: string;
  /** When it was sent, as the page shows it, or a machine-readable date. */
  date: string;
  body: string;
  source: EmailFound['source'];
  /** A mail site whose pages it knows: its message is never in a frame. */
  known?: boolean;
}

/**
 * Runs in the page, on its own: it can use nothing from outside this function.
 * Finds the open message (the last one shown, in a conversation) in Gmail,
 * Outlook and Yahoo Mail, the text the person selected, or for other mail
 * sites the part of the page that holds a message.
 */
function readOpenEmail(): PageEmail | null {
  // (The page itself always answers, with an empty body when no message is open.)
  const LIMIT = 20_000;
  const visible = (el: Element | null | undefined): el is HTMLElement => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const last = <T extends Element>(selector: string, root: ParentNode = document): T | null => {
    const all = [...root.querySelectorAll<T>(selector)].filter(visible);
    return all[all.length - 1] ?? null;
  };
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

  // Earlier emails quoted in a reply, which say what was true then.
  const QUOTES = [
    '.gmail_quote',
    '.gmail_extra',
    'blockquote',
    '.yahoo_quoted',
    '[id^="divRplyFwdMsg"]',
    '[id*="appendonsend"]',
    '.protonmail_quote',
    '.moz-cite-prefix',
    '[data-marker="__QUOTED_TEXT__"]',
  ].join(',');
  const BLOCK =
    /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;

  /** The text a person sees in an element, with its line breaks, without hidden or quoted parts. */
  const textOf = (root: Element): string => {
    const out: string[] = [];
    let length = 0;
    const walk = (node: Node) => {
      if (length > LIMIT) return;
      if (node.nodeType === Node.TEXT_NODE) {
        // Line breaks in the page's source are spaces, unless the text keeps them.
        const parent = node.parentElement;
        const keeps = !!parent && /^(?:pre|break-spaces)/.test(getComputedStyle(parent).whiteSpace);
        const value = keeps ? (node.nodeValue ?? '') : (node.nodeValue ?? '').replace(/\s+/g, ' ');
        out.push(value);
        length += value.length;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|IMG|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
      if (el !== root && el.matches(QUOTES)) return;
      if (tag === 'BR') {
        out.push('\n');
        return;
      }
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
      const block = BLOCK.test(tag) || /^(?:block|flex|grid|list-item|table|table-row)$/.test(style.display);
      if (block) out.push('\n');
      for (const child of el.childNodes) walk(child);
      if (block) out.push(tag === 'P' || /^H[1-6]$/.test(tag) ? '\n\n' : '\n');
    };
    walk(root);
    return out
      .join('')
      .replace(/[ \t\u00a0\u200b\u200c\u034f]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, LIMIT);
  };

  /** The sender as "Name <address>", from the attributes mail apps put on it. */
  const senderOf = (el: Element | null): string => {
    if (!el) return '';
    const address =
      el.getAttribute('email') ??
      el.getAttribute('data-email') ??
      el.getAttribute('data-hovercard-id') ??
      (el.getAttribute('href') ?? '').replace(/^mailto:/i, '') ??
      '';
    const title = el.getAttribute('title') ?? '';
    const name = el.getAttribute('name') ?? clean(el.textContent);
    const found = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(`${address} ${title} ${name}`)?.[0] ?? '';
    const shown = name.includes('@') && name === found ? '' : name.replace(/<[^>]*>/g, '').trim();
    return found ? `${shown} <${found}>` : shown;
  };

  // What the person selected comes first: they chose it.
  const selection = clean(window.getSelection()?.toString()).length >= 40 ? (window.getSelection()?.toString() ?? '') : '';

  // In a frame of its own (some mail sites show the message in one): its text,
  // if the frame is big enough to be showing one.
  if (window !== window.top) {
    if (selection)
      return {
        subject: '',
        from: '',
        date: '',
        body: selection,
        source: 'selection',
      };
    if (window.innerWidth < 300 || window.innerHeight < 150 || !document.body) return null;
    const body = textOf(document.body);
    return body.length >= 40 ? { subject: '', from: '', date: '', body, source: 'mail' } : null;
  }

  const host = location.hostname;

  // Gmail: the last message shown in the conversation.
  if (host === 'mail.google.com') {
    const subject = clean(last('h2.hP')?.textContent);
    const message = last('div.adn') ?? document;
    const bodyEl = last('div.a3s', message);
    const sender = last('span.gD[email], span.gD', message);
    const date = last('span.g3[title], span.g3', message);
    return {
      subject,
      from: senderOf(sender),
      date: date?.getAttribute('title') || clean(date?.textContent),
      body: selection || (bodyEl ? textOf(bodyEl) : ''),
      source: selection ? 'selection' : 'mail',
      known: true,
    };
  }

  // Yahoo Mail and AOL Mail.
  if (/(^|\.)mail\.(yahoo|aol)\.com$/.test(host)) {
    const bodyEl = last('[data-test-id="message-view-body-content"]');
    const message = bodyEl?.closest('[data-test-id="message-view"], [data-test-id="message-group-view"]') ?? document;
    return {
      subject: clean(last('[data-test-id="message-group-subject-text"], [data-test-id="message-subject"]')?.textContent),
      from: senderOf(last('[data-test-id="message-from"] [data-test-id="email-pill"], [data-test-id="message-from"]', message)),
      date: clean(
        last('[data-test-id="message-date"]', message)?.getAttribute('title') ?? last('[data-test-id="message-date"]', message)?.textContent,
      ),
      body: selection || (bodyEl ? textOf(bodyEl) : ''),
      source: selection ? 'selection' : 'mail',
      known: true,
    };
  }

  // Outlook and other mail sites: the part of the page that holds a message.
  const MESSAGE = [
    '[aria-label="Message body" i]',
    '[aria-label*="message body" i]',
    '[data-testid*="message-body" i]',
    '[data-test-id*="message-body" i]',
    '.message-body',
    '.messageBody',
    '.v-Message-body',
    '[role="document"]',
  ].join(',');
  const bodyEl = last(MESSAGE);
  // Without one, a message may be in a frame: the biggest one shown.
  const frame = [...document.querySelectorAll('iframe')]
    .filter(visible)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const anchor = bodyEl ?? frame ?? null;
  const before = (el: Element) => !!anchor && !!(el.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING);
  const nearest = (selector: string) => [...document.querySelectorAll(selector)].filter((el) => visible(el) && before(el)).pop() ?? null;
  const heading = nearest('h1, h2, h3, [role="heading"]');
  const time = nearest('time[datetime], [data-testid*="date" i], [data-test-id*="date" i]');
  return {
    subject: heading && clean(heading.textContent).length <= 300 ? clean(heading.textContent) : '',
    from: senderOf(nearest('[email], [data-email], [data-hovercard-id*="@"], a[href^="mailto:"], [title*="@"]')),
    date: time?.getAttribute('datetime') || time?.getAttribute('title') || clean(time?.textContent),
    body: selection || (bodyEl ? textOf(bodyEl) : ''),
    source: selection ? 'selection' : 'mail',
  };
}

/** The page's findings as an email: sender split, date read, quoted emails left out. */
function toMessage(found: PageEmail, now = Date.now()): EmailMessage {
  const sender = parseSender(found.from);
  const iso = /^\d{4}-\d{2}-\d{2}T/.test(found.date);
  const parsed = !found.date ? NaN : iso ? Date.parse(found.date) : (sentDate(found.date, now) ?? Date.parse(found.date));
  return {
    subject: found.subject.slice(0, 300),
    fromName: sender.name.slice(0, 200),
    fromAddress: sender.address,
    sentAt: Number.isFinite(parsed) && parsed > 0 && parsed <= now + 86_400_000 ? parsed : null,
    body: withoutQuotes(found.body),
  };
}

async function readTab(tabId: number): Promise<EmailFound | null> {
  type Result = { frameId?: number; result?: unknown };
  let results: Result[];
  try {
    results = (await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: readOpenEmail,
    })) as Result[];
  } catch {
    // Some frames can't be reached: the page itself is what matters.
    results = (await browser.scripting.executeScript({
      target: { tabId },
      func: readOpenEmail,
    })) as Result[];
  }
  const top = results.find((r) => (r.frameId ?? 0) === 0)?.result as PageEmail | null | undefined;
  if (!top) return null;
  let page = top;
  // A message shown in a frame of its own: the page names it, the frame holds its text.
  if (!top.known && top.source !== 'selection') {
    const frames = results
      .filter((r) => r.frameId && r.result)
      .map((r) => r.result as PageEmail)
      .sort((a, b) => Number(b.source === 'selection') - Number(a.source === 'selection') || b.body.length - a.body.length);
    if (frames[0] && (frames[0].source === 'selection' || !top.body.trim())) page = { ...top, body: frames[0].body, source: frames[0].source };
  }
  if (!page.body.trim()) return null;
  return { message: toMessage(page), source: page.source };
}

export const emailHandlers = {
  'email.read': ({ tabId }) => readTab(tabId),
} satisfies Partial<Handlers>;
