/**
 * Clients for AI models: Ollama, and anything that speaks the OpenAI chat
 * API, on this computer (LM Studio, llama.cpp, Jan, vLLM) or online (Google
 * Gemini, OpenRouter and others). The Claude API has its own (see claude.ts).
 *
 * They run in extension pages and the background script, never in web pages:
 * those have the host permission to reach the server, and the server sees a
 * browser-extension origin, which Ollama must be told to allow.
 */
import { maySend } from '../consent';
import type { Settings } from '../types';
import { aiReady } from './catalog';
import { claudeClient } from './claude';
import { AiError } from './error';
import type { Prompt } from './prompts';

export { AiError, type AiErrorKind } from './error';

export interface ChatOptions {
  prompt: Prompt;
  /** JSON Schema the reply must follow (for JSON replies). */
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
  /** Called as the reply arrives, with its length so far. */
  onProgress?: (chars: number) => void;
}

export interface AiClient {
  readonly label: string;
  readonly model: string;
  listModels(signal?: AbortSignal): Promise<string[]>;
  chat(options: ChatOptions): Promise<string>;
}

export const OLLAMA_ORIGINS_HELP =
  'Ollama only answers browser extensions you allow. Set OLLAMA_ORIGINS to chrome-extension://*,moz-extension://* and restart Ollama.';

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** In Firefox, stop unless the person has allowed data to be sent off the device. */
async function checkConsent(origin: string): Promise<void> {
  if (await maySend()) return;
  throw new AiError('consent', `Firefox hasn’t allowed SmartSubmit to send data to ${origin}. Press “Check connection” in AI settings to allow it.`);
}

async function request(url: string, init: RequestInit, label: string): Promise<Response> {
  // A model on another machine receives the resume and the job's text.
  if (!isLocal(url)) await checkConsent(new URL(url).origin);
  try {
    return await fetch(url, init);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new AiError('cancelled', 'Stopped.');
    throw new AiError('unreachable', `Couldn’t reach ${label} at ${new URL(url).origin}. Check that it is running and the address is right.`);
  }
}

/** Read a streamed body line by line. */
async function* lines(response: Response, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      if (signal?.aborted) throw new AiError('cancelled', 'Stopped.');
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) yield line;
        newline = buffer.indexOf('\n');
      }
    }
    if (buffer.trim()) yield buffer.trim();
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new AiError('cancelled', 'Stopped.');
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** A context window big enough for the prompt and the reply: Ollama's default is too small for a resume and a posting. */
export function contextSize(prompt: Prompt): number {
  const inputTokens = (prompt.system.length + prompt.user.length) / 3.2;
  const outputTokens = prompt.reply === 'json' ? 3500 : 700;
  const needed = Math.ceil((inputTokens + outputTokens) / 2048) * 2048;
  return Math.min(Math.max(needed, 4096), 32768);
}

// ───────────────────────────── Ollama ─────────────────────────────

export function ollamaClient(baseUrl: string, model: string): AiClient {
  const base = trimSlash(baseUrl) || 'http://localhost:11434';
  const label = 'Ollama';

  const check = async (response: Response): Promise<void> => {
    if (response.ok) return;
    if (response.status === 403) throw new AiError('origin', OLLAMA_ORIGINS_HELP);
    const body = await response.text().catch(() => '');
    const message = (() => {
      try {
        return (JSON.parse(body) as { error?: string }).error ?? body;
      } catch {
        return body;
      }
    })();
    if (response.status === 404 && /model/i.test(message)) {
      throw new AiError('model', `The model “${model}” isn’t installed in Ollama. Install it with: ollama pull ${model}`);
    }
    throw new AiError('server', `Ollama replied with an error (${response.status}): ${message.slice(0, 200)}`);
  };

  return {
    label,
    model,
    async listModels(signal) {
      const response = await request(`${base}/api/tags`, { signal }, label);
      await check(response);
      const data = (await response.json()) as { models?: { name?: string }[] };
      const models = (data.models ?? []).map((m) => m.name ?? '').filter(Boolean).sort();
      // Browsers only send the extension's origin on requests like the ones
      // that generate text, so the model list can load while generating would
      // be refused. A cheap request of that kind finds out now.
      const probe = await request(
        `${base}/api/show`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: model || models[0] || 'smartsubmit-check' }), signal },
        label,
      );
      if (probe.status === 403) throw new AiError('origin', OLLAMA_ORIGINS_HELP);
      return models;
    },
    async chat({ prompt, schema, signal, onProgress }) {
      if (!model) throw new AiError('model', 'Choose an Ollama model in SmartSubmit’s AI settings first.');
      const response = await request(
        `${base}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            model,
            stream: true,
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            ...(schema ? { format: schema } : {}),
            options: { temperature: prompt.reply === 'json' ? 0.2 : 0.6, num_ctx: contextSize(prompt) },
          }),
        },
        label,
      );
      await check(response);
      let text = '';
      for await (const line of lines(response, signal)) {
        let chunk: { message?: { content?: string }; error?: string; done?: boolean };
        try {
          chunk = JSON.parse(line);
        } catch {
          continue;
        }
        if (chunk.error) throw new AiError('server', `Ollama stopped with an error: ${chunk.error}`);
        if (chunk.message?.content) {
          text += chunk.message.content;
          onProgress?.(text.length);
        }
      }
      if (!text.trim()) throw new AiError('empty', 'The model returned an empty reply. Try again, or try a larger model.');
      return text;
    },
  };
}

// ───────────────────────────── OpenAI-compatible ─────────────────────────────

/** "http://localhost:1234" → "http://localhost:1234/v1"; an explicit path is kept. */
export function compatBase(url: string): string {
  const trimmed = trimSlash(url);
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname === '/' || parsed.pathname === '' ? `${trimmed}/v1` : trimmed;
  } catch {
    return trimmed;
  }
}

/** What an error reply says, however the service words it. */
function errorText(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    const first = (Array.isArray(parsed) ? parsed[0] : parsed) as { error?: { message?: string } | string; message?: string } | undefined;
    const error = first?.error;
    return (typeof error === 'string' ? error : error?.message) ?? first?.message ?? body;
  } catch {
    return body;
  }
}

export interface CompatOptions {
  /** What to call it in messages. */
  label?: string;
  /** Leave the temperature to the model: some hosted models do worse, or refuse, when it is set. */
  ownTemperature?: boolean;
}

export function compatClient(baseUrl: string, apiKey: string, model: string, options: CompatOptions = {}): AiClient {
  const base = compatBase(baseUrl);
  const label = options.label ?? 'the AI server';
  const Label = label.charAt(0).toUpperCase() + label.slice(1);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const fail = async (response: Response): Promise<never> => {
    const message = errorText(await response.text().catch(() => '')).trim();
    if (response.status === 401 || response.status === 403 || /api key/i.test(message)) {
      throw new AiError('key', `${Label} didn’t accept the API key.${message ? ` It said: ${message.slice(0, 200)}` : ''}`);
    }
    if (response.status === 429) {
      throw new AiError('limit', `You’ve reached ${label}’s limit for now. Free models allow a few requests a minute and a set number a day: wait a little, or pick another model.`);
    }
    if (response.status === 402) throw new AiError('limit', `${Label} says this model needs credit on your account. Pick a free model instead.`);
    if (response.status === 404 && /model/i.test(message)) throw new AiError('model', `The model “${model}” isn’t available from ${label}. ${message.slice(0, 200)}`);
    if (response.status === 503) throw new AiError('server', `${Label} is busy right now. Try again in a minute, or pick another model.`);
    throw new AiError('server', `${Label} replied with an error (${response.status}): ${message.slice(0, 200)}`);
  };

  const send = (body: Record<string, unknown>, signal?: AbortSignal) =>
    request(`${base}/chat/completions`, { method: 'POST', headers, signal, body: JSON.stringify(body) }, label);

  return {
    label,
    model,
    async listModels(signal) {
      const response = await request(`${base}/models`, { headers, signal }, label);
      if (!response.ok) await fail(response);
      const data = (await response.json()) as { data?: { id?: string }[] };
      return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean).sort();
    },
    async chat({ prompt, schema, signal, onProgress }) {
      if (!model) throw new AiError('model', 'Choose a model in SmartSubmit’s AI settings first.');
      const body: Record<string, unknown> = {
        model,
        stream: true,
        ...(options.ownTemperature ? {} : { temperature: prompt.reply === 'json' ? 0.2 : 0.6 }),
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      };
      // Servers ask for constrained JSON in different ways: OpenAI's style (LM
      // Studio, vLLM, llama.cpp), then llama.cpp's own, then not at all; the
      // prompt asks for JSON either way.
      const formats = schema
        ? [{ type: 'json_schema', json_schema: { name: 'reply', schema } }, { type: 'json_object', schema }, null]
        : [null];
      let response: Response | null = null;
      for (const [i, format] of formats.entries()) {
        response = await send(format ? { ...body, response_format: format } : body, signal);
        if (response.ok || i === formats.length - 1) break;
        // A server that doesn't know this format says so with a 400 or 422,
        // or, like llama-cpp-python, a 500 naming response_format.
        const said = await response.clone().text().catch(() => '');
        const refused = response.status === 400 || response.status === 422 || (response.status === 500 && /response_format/i.test(said));
        // A bad key is a 400 at some services: asking again won't help.
        if (!refused || /api key/i.test(said)) break;
        await response.body?.cancel().catch(() => undefined);
      }
      if (!response!.ok) await fail(response!);

      let text = '';
      for await (const line of lines(response!, signal)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') break;
        try {
          const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string } }[]; error?: { message?: string } };
          if (chunk.error) throw new AiError('server', chunk.error.message ?? 'The AI server stopped with an error.');
          const piece = chunk.choices?.[0]?.delta?.content;
          if (piece) {
            text += piece;
            onProgress?.(text.length);
          }
        } catch (error) {
          if (error instanceof AiError) throw error;
        }
      }
      if (!text.trim()) throw new AiError('empty', 'The model returned an empty reply. Try again, or try a larger model.');
      return text;
    },
  };
}

/** The client for the user's AI settings, or null when none is set up. */
export function clientFor(ai: Settings['ai']): AiClient | null {
  switch (ai.provider) {
    case 'ollama':
      return ollamaClient(ai.ollamaUrl, ai.ollamaModel);
    case 'openai-compat':
      return compatClient(ai.compatUrl, ai.compatKey, ai.compatModel);
    case 'gemini':
      return compatClient('https://generativelanguage.googleapis.com/v1beta/openai', ai.geminiKey, ai.geminiModel, { label: 'Google Gemini', ownTemperature: true });
    case 'openrouter':
      return compatClient('https://openrouter.ai/api/v1', ai.openrouterKey, ai.openrouterModel, { label: 'OpenRouter', ownTemperature: true });
    case 'claude':
      return claudeClient(ai.claudeKey, ai.claudeModel, () => checkConsent('https://api.anthropic.com'));
    default:
      return null;
  }
}

/** The client, or null when no model is set up and ready to ask. */
export const readyClient = (ai: Settings['ai']): AiClient | null => (aiReady(ai) ? clientFor(ai) : null);

/** Whether what is asked of this model leaves the computer. */
export function isOnline(ai: Settings['ai']): boolean {
  if (ai.provider === 'none') return false;
  if (ai.provider === 'ollama') return !isLocal(ai.ollamaUrl);
  if (ai.provider === 'openai-compat') return !isLocal(ai.compatUrl);
  return true;
}

/** Whether a URL points at this computer, which needs no extra permission. */
export function isLocal(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}
