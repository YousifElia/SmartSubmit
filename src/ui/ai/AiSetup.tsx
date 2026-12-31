/** Setting up AI: the claude.ai handoff (always available), and a model SmartSubmit can ask by itself. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { Check, CircleAlert, Copy, Cpu, ExternalLink, KeyRound, MessageSquareQuote, RefreshCw } from 'lucide-react';
import { aiReady, keyOf, modelOf, needsKey, providerInfo, PROVIDERS, suggestModel, usableModels, withKey, withModel } from '@/core/ai/catalog';
import { AiError, clientFor, isLocal } from '@/core/ai/providers';
import { askToSend, maySend } from '@/core/consent';
import type { Settings } from '@/core/types';
import { copyText } from '../clipboard';
import { useSettings } from '../hooks';
import { Badge, Button, Card, cx, Field, Notice, Spinner, TextField } from '../kit';

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative mt-1.5">
      <pre className="overflow-x-auto rounded-lg bg-ink px-3 py-2.5 pr-10 font-mono text-[12px] leading-relaxed text-slate-100">{text}</pre>
      <button
        type="button"
        aria-label="Copy command"
        className="absolute right-2 top-2 rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
        onClick={async () => {
          setCopied(await copyText(text));
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  );
}

type Os = 'mac' | 'windows' | 'linux';

function guessOs(): Os {
  const platform = navigator.userAgent.toLowerCase();
  if (platform.includes('win')) return 'windows';
  if (platform.includes('mac')) return 'mac';
  return 'linux';
}

const ORIGINS = 'chrome-extension://*,moz-extension://*';

/** The commands that let SmartSubmit talk to Ollama, on one operating system. */
function originsSteps(os: Os): ReactNode {
  const steps: Record<Os, ReactNode> = {
    mac: (
      <>
        <p>Run this in Terminal, then quit Ollama from the menu bar and open it again:</p>
        <Command text={`launchctl setenv OLLAMA_ORIGINS "${ORIGINS}"`} />
      </>
    ),
    windows: (
      <>
        <p>Run this in PowerShell, then quit Ollama from the taskbar and start it again from the Start menu:</p>
        <Command text={`[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "${ORIGINS}", "User")`} />
      </>
    ),
    linux: (
      <>
        <p>If Ollama runs as a system service, add the setting to it and restart it:</p>
        <Command text="sudo systemctl edit ollama.service" />
        <p className="mt-2">Add these two lines in the editor that opens, save, then:</p>
        <Command text={`[Service]\nEnvironment="OLLAMA_ORIGINS=${ORIGINS}"`} />
        <Command text="sudo systemctl daemon-reload && sudo systemctl restart ollama" />
        <p className="mt-2">If you start it yourself instead:</p>
        <Command text={`OLLAMA_ORIGINS="${ORIGINS}" ollama serve`} />
      </>
    ),
  };
  return steps[os];
}

function OsTabs({ os, onChange, tone = 'amber' }: { os: Os; onChange: (os: Os) => void; tone?: 'amber' | 'slate' }) {
  return (
    <div className={cx('inline-flex gap-1 rounded-lg p-1', tone === 'amber' ? 'bg-amber-100/70' : 'bg-slate-100')} role="tablist" aria-label="Your operating system">
      {(['mac', 'windows', 'linux'] as const).map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={os === key}
          onClick={() => onChange(key)}
          className={cx(
            'rounded-md px-2.5 py-1 text-xs font-medium',
            os === key ? 'bg-white shadow-sm' : tone === 'amber' ? 'text-amber-800 hover:text-amber-950' : 'text-slate-600 hover:text-ink',
          )}
        >
          {{ mac: 'macOS', windows: 'Windows', linux: 'Linux' }[key]}
        </button>
      ))}
    </div>
  );
}

/** How to let SmartSubmit talk to Ollama, per operating system. */
export function OllamaOriginsHelp() {
  const [os, setOs] = useState<Os>(guessOs());
  return (
    <div className="rounded-xl bg-amber-50 p-4 text-[13px] leading-relaxed text-amber-900 ring-1 ring-amber-200" data-testid="ollama-origins-help">
      <p className="font-semibold">Ollama needs to be told to accept SmartSubmit</p>
      <p className="mt-1">
        For safety, Ollama only answers browser extensions you allow. This is a one-time setting on your computer.
      </p>
      <div className="mt-3">
        <OsTabs os={os} onChange={setOs} />
      </div>
      <div className="mt-3 space-y-1">{originsSteps(os)}</div>
    </div>
  );
}

const link = 'font-medium text-brand-700 underline';

/** Setting up tailoring, step by step: a free key, Claude by copy and paste, or a model on this computer. */
export function TailorGuide() {
  const [os, setOs] = useState<Os>(guessOs());
  const item = 'pl-1 marker:font-semibold marker:text-brand-700';
  return (
    <Card
      title="How to set up tailoring"
      description="Tailor sits beside Attach in the SmartSubmit panel on every application. It compares your resume with the job’s keywords, shows which ones are missing, and rewrites the resume around the posting. You review the changes before anything is attached. Nothing is invented."
    >
      <div data-testid="tailor-guide">
        <div className="grid gap-6 lg:grid-cols-2">
          <section>
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
              <KeyRound size={16} className="text-brand-600" /> With a free key <Badge tone="green">Free, automatic</Badge>
            </h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-600">
              <li className={item}>
                Get a key from{' '}
                <a className={link} href={providerInfo('gemini')!.keyUrl} target="_blank" rel="noreferrer">
                  Google AI Studio
                </a>
                . It’s free and needs no card.
              </li>
              <li className={item}>
                Below, choose <b className="text-ink">Google Gemini</b>, paste the key and press <b className="text-ink">Check connection</b>.
              </li>
              <li className={item}>
                On an application, press <b className="text-ink">Tailor</b> beside Attach. It takes a few seconds.
              </li>
            </ol>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              On a free key, Google may use and read what is sent. SmartSubmit leaves out your name, email, phone and links. To keep everything on your computer, use Ollama.
            </p>
          </section>
          <section>
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
              <MessageSquareQuote size={16} className="text-brand-600" /> With Claude Pro, or a free Claude account <Badge tone="green">No setup</Badge>
            </h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-600">
              <li className={item}>
                On a job application, open the SmartSubmit panel and press <b className="text-ink">Tailor</b>, beside Attach.
              </li>
              <li className={item}>
                Choose <b className="text-ink">Tailor with Claude</b>, then <b className="text-ink">Copy the request</b>.
              </li>
              <li className={item}>
                Press <b className="text-ink">Open Claude</b>, paste it into a new chat and send it. Claude in Chrome’s side panel works too.
              </li>
              <li className={item}>Copy Claude’s whole reply, paste it into the panel, and check the changes and the new keyword match.</li>
            </ol>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              It uses your plan and needs no API credits. Anthropic doesn’t let other apps sign in with a Claude plan, so copy and paste is the way to use one.
            </p>
          </section>
        </div>
        <details className="mt-6 border-t border-slate-100 pt-4">
          <summary className="cursor-pointer select-none text-sm font-semibold text-ink">
            With a model on your computer <span className="font-normal text-slate-500">(free and private, needs about 8 GB of memory)</span>
          </summary>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-slate-600">
            <li className={item}>
              Install Ollama from{' '}
              <a className={link} href="https://ollama.com/download" target="_blank" rel="noreferrer">
                ollama.com/download
              </a>
              .
            </li>
            <li className={item}>
              Download a model, in a terminal (about 4.7 GB):
              <Command text="ollama pull qwen2.5:7b" />
              <span className="mt-1 block text-xs text-slate-500">With 8 GB of memory or less, use llama3.2:3b (about 2 GB) instead. Larger models tailor better.</span>
            </li>
            <li className={item}>
              Let SmartSubmit use it. Ollama only answers browser extensions you allow; this is once per computer:
              <div className="mt-2">
                <OsTabs os={os} onChange={setOs} tone="slate" />
              </div>
              <div className="mt-2 space-y-1">{originsSteps(os)}</div>
            </li>
            <li className={item}>
              Below, choose <b className="text-ink">Ollama</b>, pick the model and press <b className="text-ink">Check connection</b>.
            </li>
          </ol>
        </details>
      </div>
    </Card>
  );
}

type Connection = { state: 'idle' } | { state: 'checking' } | { state: 'ok'; models: string[] } | { state: 'error'; error: Error };

/** Where the chosen provider's requests go. */
const addressOf = (ai: Settings['ai']): string =>
  ai.provider === 'ollama' ? ai.ollamaUrl : ai.provider === 'openai-compat' ? ai.compatUrl : (providerInfo(ai.provider)?.origin ?? '');

const siteOf = (url: string): string | null => {
  try {
    return `${new URL(url).origin}/*`;
  } catch {
    return null;
  }
};

/**
 * Ask for access to a model that isn't on this computer, and (in Firefox) to
 * send it data. One prompt, straight from the click.
 */
function ensureAccess(url: string): Promise<boolean> {
  if (isLocal(url)) return Promise.resolve(true);
  const site = siteOf(url);
  return site ? askToSend([site]) : Promise.resolve(false);
}

/** Whether the person has allowed it already, so a page can check the connection without a prompt. */
async function hasAccess(url: string): Promise<boolean> {
  if (isLocal(url)) return true;
  const site = siteOf(url);
  return !!site && (await browser.permissions.contains({ origins: [site] }).catch(() => false)) && (await maySend());
}

const INPUT = 'block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm shadow-sm outline-none ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-600';

function ModelSetup({ settings, update }: { settings: Settings; update: (fn: (s: Settings) => Settings) => Promise<void> }) {
  const ai = settings.ai;
  const [check, setCheck] = useState<Connection>({ state: 'idle' });
  const setAi = (patch: Partial<Settings['ai']>) => void update((s) => ({ ...s, ai: { ...s.ai, ...patch } }));
  const info = providerInfo(ai.provider);
  const url = addressOf(ai);
  const model = modelOf(ai);
  const key = keyOf(ai);
  const missingKey = needsKey(ai.provider) && !key.trim();
  // A reply that arrives after another provider was chosen is not about the one on screen.
  const run = useRef(0);

  const connect = async (allowed: Promise<boolean>) => {
    const mine = ++run.current;
    const show = (next: Connection) => {
      if (mine === run.current) setCheck(next);
    };
    show({ state: 'checking' });
    if (!(await allowed)) return show({ state: 'error', error: new Error(`SmartSubmit needs your permission to reach ${url || 'that address'}.`) });
    try {
      const models = usableModels(ai.provider, (await clientFor(ai)?.listModels(AbortSignal.timeout(20_000))) ?? []);
      show({ state: 'ok', models });
      // Pick a model automatically when none is chosen, or the chosen one is gone.
      if (mine === run.current && models.length > 0 && !models.includes(model)) setAi(withModel(ai, suggestModel(ai.provider, models)));
    } catch (error) {
      show({ state: 'error', error: error as Error });
    }
  };

  // Check once when the section opens with a provider set up already.
  useEffect(() => {
    run.current++;
    setCheck({ state: 'idle' });
    if (ai.provider === 'none' || missingKey) return;
    const mine = run.current;
    void hasAccess(url).then((ok) => {
      if (ok && mine === run.current) void connect(Promise.resolve(true));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.provider]);

  const models = check.state === 'ok' ? check.models : [];
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Model to use">
        {PROVIDERS.map((p) => {
          const chosen = p.id === ai.provider;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={p.name}
              onClick={() => !chosen && setAi({ provider: p.id })}
              className={cx('rounded-xl p-3 text-left ring-1 transition-colors', chosen ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white ring-slate-200 hover:ring-slate-300')}
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                {p.name} <Badge tone={p.tone}>{p.cost}</Badge>
              </span>
              <span className="mt-1 block text-xs leading-relaxed text-slate-500">{p.summary}</span>
            </button>
          );
        })}
      </div>

      {info && (
        <>
          <Notice tone={ai.provider === 'ollama' ? 'green' : ai.provider === 'claude' || ai.provider === 'openai-compat' ? 'neutral' : 'amber'}>
            <span data-testid="ai-privacy">
              {info.privacy}
              {ai.provider !== 'ollama' && ' SmartSubmit sends the posting and your resume’s sections, without your name, email, phone or links.'}
            </span>
          </Notice>
          {(ai.provider === 'ollama' || ai.provider === 'openai-compat' || needsKey(ai.provider)) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {(ai.provider === 'ollama' || ai.provider === 'openai-compat') && (
                <TextField
                  label="Address"
                  value={url}
                  onChange={(v) => setAi(ai.provider === 'ollama' ? { ollamaUrl: v } : { compatUrl: v })}
                  hint={ai.provider === 'ollama' ? 'Ollama’s usual address is http://localhost:11434.' : 'For example https://api.groq.com/openai/v1, or LM Studio at http://localhost:1234/v1.'}
                />
              )}
              {ai.provider !== 'ollama' && (
                <TextField
                  label="API key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={needsKey(ai.provider) ? 'Paste your key' : ''}
                  hint={
                    info.keyUrl ? (
                      <>
                        <a className={cx(link, 'inline-flex items-center gap-1')} href={info.keyUrl} target="_blank" rel="noreferrer">
                          Get a key from {info.keyPlace} <ExternalLink size={11} />
                        </a>
                        . It’s kept on this device only: never synced or put in backups.
                      </>
                    ) : (
                      'Only if the service asks for one. Kept on this device only.'
                    )
                  }
                  value={key}
                  onChange={(v) => setAi(withKey(ai, v.trim()))}
                />
              )}
            </div>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Model" className="min-w-[240px] flex-1">
              {models.length > 0 ? (
                <select aria-label="Model" value={model} onChange={(e) => setAi(withModel(ai, e.target.value))} className={INPUT}>
                  {!models.includes(model) && <option value={model}>{model || 'Choose a model'}</option>}
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m === 'openrouter/free' ? 'openrouter/free (picks a free model for you)' : m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label="Model"
                  placeholder={ai.provider === 'ollama' ? 'qwen2.5:7b' : 'Chosen when you check the connection'}
                  value={model}
                  onChange={(e) => setAi(withModel(ai, e.target.value.trim()))}
                  className={INPUT}
                />
              )}
            </Field>
            <Button
              icon={check.state === 'checking' ? <Spinner /> : <RefreshCw size={15} />}
              disabled={check.state === 'checking' || missingKey}
              // The permission prompt has to come straight from the click.
              onClick={() => void connect(ensureAccess(url))}
            >
              Check connection
            </Button>
            <Button variant="ghost" onClick={() => setAi({ provider: 'none' })}>
              Turn off
            </Button>
          </div>
        </>
      )}

      {check.state === 'ok' &&
        (check.models.length > 0 ? (
          <Notice tone="green">
            <span className="inline-flex items-center gap-1.5">
              <Check size={14} /> Connected. {check.models.length} model{check.models.length === 1 ? '' : 's'} available
              {model ? `; SmartSubmit will use ${model}.` : '.'}
            </span>
          </Notice>
        ) : ai.provider === 'ollama' ? (
          <Notice tone="amber">
            Connected, but no models are installed yet. In a terminal, install one:
            <Command text="ollama pull qwen2.5:7b" />
            <p className="mt-2">About 4.7 GB and good at following instructions. On a computer with 8 GB of memory or less, try llama3.2:3b (about 2 GB) instead.</p>
          </Notice>
        ) : (
          <Notice tone="amber">Connected, but the service listed no models. Type the model’s name above.</Notice>
        ))}
      {check.state === 'error' &&
        (ai.provider === 'ollama' && check.error instanceof AiError && check.error.kind === 'origin' ? (
          <OllamaOriginsHelp />
        ) : (
          <Notice tone="red">
            <span className="inline-flex items-start gap-1.5">
              <CircleAlert size={14} className="mt-0.5 shrink-0" />
              <span>
                {check.error.message}
                {ai.provider === 'ollama' && check.error instanceof AiError && check.error.kind === 'unreachable' && (
                  <> If you haven’t installed Ollama yet, get it from ollama.com, then come back and check again.</>
                )}
              </span>
            </span>
          </Notice>
        ))}
    </div>
  );
}

export function AiSetup({ compact }: { compact?: boolean }) {
  const [settings, update] = useSettings();
  if (!settings) return <Spinner className="h-5 w-5 text-slate-400" />;

  return (
    <div className="space-y-4">
      <section className={cx('rounded-xl p-4 ring-1', compact ? 'bg-slate-50/70 ring-slate-200/70' : 'bg-white shadow-sm ring-slate-200/70')}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
            <MessageSquareQuote size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">Claude, by copy and paste</h3>
              <Badge tone="green">Always available</Badge>
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
              SmartSubmit writes the request for you. You paste it into claude.ai, send it, and paste Claude’s reply back. It uses
              your own claude.ai plan, free or Pro, with no API credits and no setup. SmartSubmit never signs in to or controls claude.ai.
            </p>
          </div>
        </div>
      </section>

      <section className={cx('rounded-xl p-4 ring-1', compact ? 'bg-slate-50/70 ring-slate-200/70' : 'bg-white shadow-sm ring-slate-200/70')}>
        <div className="mb-4 flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
            <Cpu size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">Automatic, with a model you choose</h3>
              {aiReady(settings.ai) ? <Badge tone="green">Set up</Badge> : <Badge>Optional</Badge>}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
              Tailoring and drafting happen in one click. Use a free online model with your own key, a model on your computer, or any API you already pay for.
            </p>
          </div>
        </div>
        <ModelSetup settings={settings} update={update} />
      </section>
    </div>
  );
}
