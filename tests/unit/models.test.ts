import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiReady, modelOf, suggestModel, usableModels, withKey, withModel } from '@/core/ai/catalog';
import { AiError, clientFor, isOnline, readyClient } from '@/core/ai/providers';
import { jsonSchema, TailorSchema } from '@/core/ai/schema';
import { defaultSettings } from '@/core/defaults';
import type { AiProvider, Settings } from '@/core/types';

const ai = (provider: AiProvider, patch: Partial<Settings['ai']> = {}): Settings['ai'] => ({ ...defaultSettings().ai, provider, ...patch });
const gemini = ai('gemini', { geminiKey: 'g-key', geminiModel: 'gemini-3.8-flash' });
const claude = ai('claude', { claudeKey: 'c-key', claudeModel: 'claude-opus-5-6' });
const PROMPT = { system: 'You edit.', user: 'Here is the resume.', reply: 'json' as const };

let calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
let answer: (url: string) => Response;
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, headers: new Headers(init.headers), body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
    return answer(url);
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const sse = (events: { event?: string; data: unknown }[]) =>
  new Response(events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
const failure = (promise: Promise<unknown>): Promise<AiError> => promise.then(() => Promise.reject(new Error('should have failed')), (e: unknown) => e as AiError);

describe('which model is set up', () => {
  it('needs a model, and a key where the service asks for one', () => {
    expect(aiReady(ai('none'))).toBe(false);
    expect(aiReady(ai('ollama'))).toBe(false);
    expect(aiReady(ai('ollama', { ollamaModel: 'qwen2.5:7b' }))).toBe(true);
    expect(aiReady(gemini)).toBe(true);
    expect(aiReady({ ...gemini, geminiKey: '' })).toBe(false);
    expect(aiReady({ ...gemini, geminiModel: '' })).toBe(false);
    // The free router is ready as soon as there is a key.
    expect(aiReady(ai('openrouter', { openrouterKey: 'k' }))).toBe(true);
    expect(aiReady(ai('openai-compat', { compatModel: 'local' }))).toBe(true);
    expect(readyClient({ ...claude, claudeKey: '' })).toBeNull();
    expect(modelOf(claude)).toBe('claude-opus-5-6');
    expect(withModel(gemini, 'x')).toEqual({ geminiModel: 'x' });
    expect(withKey(ai('ollama'), 'x')).toEqual({});
  });

  it('knows which ones send what they are given off the computer', () => {
    expect(isOnline(gemini)).toBe(true);
    expect(isOnline(claude)).toBe(true);
    expect(isOnline(ai('ollama'))).toBe(false);
    expect(isOnline(ai('ollama', { ollamaUrl: 'http://192.168.1.20:11434' }))).toBe(true);
    expect(isOnline(ai('openai-compat', { compatUrl: 'http://localhost:1234/v1' }))).toBe(false);
    expect(isOnline(ai('openai-compat', { compatUrl: 'https://api.groq.com/openai/v1' }))).toBe(true);
  });

  it('offers text models, free ones first, and starts with the newest free one', () => {
    const listed = ['models/gemini-3.5-flash-lite', 'models/gemini-3.8-flash', 'models/gemini-3.6-flash', 'models/gemini-3.8-flash-image', 'models/gemini-embedding-002', 'models/gemini-3-pro'];
    const usable = usableModels('gemini', listed);
    expect(usable).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-pro']);
    expect(suggestModel('gemini', usable)).toBe('gemini-3.8-flash');
    expect(usableModels('openrouter', ['a/paid', 'b/free:free', 'openrouter/free'])).toEqual(['openrouter/free', 'b/free:free', 'a/paid']);
    expect(suggestModel('claude', ['claude-haiku-5-5', 'claude-opus-5-6', 'claude-opus-5-5'])).toBe('claude-opus-5-6');
  });
});

describe('Google Gemini', () => {
  it('asks with the key and the schema, and leaves the temperature to the model', async () => {
    answer = () => sse([{ data: { choices: [{ delta: { content: '{"ok":' } }] } }, { data: { choices: [{ delta: { content: 'true}' } }] } }, { data: '[DONE]' }]);
    expect(await clientFor(gemini)!.chat({ prompt: PROMPT, schema: jsonSchema(TailorSchema) })).toBe('{"ok":true}');
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer g-key');
    expect(calls[0]!.body).toMatchObject({ model: 'gemini-3.8-flash', stream: true, response_format: { type: 'json_schema' } });
    expect(calls[0]!.body).not.toHaveProperty('temperature');
  });

  it('says when the key is wrong, without asking again', async () => {
    // Google answers a bad key with a 400, in a list.
    answer = () => json([{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }], 400);
    const error = await failure(clientFor(gemini)!.chat({ prompt: PROMPT, schema: jsonSchema(TailorSchema) }));
    expect(error.kind).toBe('key');
    expect(error.message).toContain('Google Gemini didn’t accept the API key');
    expect(calls).toHaveLength(1);
  });

  it('says when a free limit is reached, or the model is busy', async () => {
    answer = () => json({ error: { message: 'Quota exceeded' } }, 429);
    expect(await failure(clientFor(gemini)!.chat({ prompt: PROMPT }))).toMatchObject({ kind: 'limit', message: expect.stringContaining('limit for now') });
    answer = () => json({ error: { message: 'overloaded' } }, 503);
    expect((await failure(clientFor(gemini)!.chat({ prompt: PROMPT }))).message).toContain('busy right now');
  });
});

describe('the Claude API', () => {
  const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  const reply = (text: string, stop = 'end_turn') =>
    sse([
      { event: 'message_start', data: { type: 'message_start', message } },
      { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
      { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]);

  it('asks with the person’s key, a schema and a fallback, and reads the reply', async () => {
    answer = () => reply('{"ok":true}');
    const progress: number[] = [];
    expect(await clientFor(claude)!.chat({ prompt: PROMPT, schema: jsonSchema(TailorSchema), onProgress: (n) => progress.push(n) })).toBe('{"ok":true}');
    expect(progress).toEqual([11]);
    const { url, headers, body } = calls[0]!;
    expect(url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(headers.get('authorization')).toBe('Bearer c-key');
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default', output_config: { effort: 'medium', format: { type: 'json_schema' } } });
    expect(body).not.toHaveProperty('temperature');
  });

  it('leaves out what older models refuse', async () => {
    answer = () => reply('Hello');
    await clientFor({ ...claude, claudeModel: 'claude-haiku-4-5' })!.chat({ prompt: { ...PROMPT, reply: 'text' } });
    expect(calls[0]!.body).not.toHaveProperty('fallbacks');
    expect(calls[0]!.body.output_config ?? {}).not.toHaveProperty('effort');
  });

  it('explains a refusal, a reply cut short and a bad key', async () => {
    answer = () => reply('', 'refusal');
    expect((await failure(clientFor(claude)!.chat({ prompt: PROMPT }))).message).toContain('Claude declined');
    answer = () => reply('{"res', 'max_tokens');
    expect((await failure(clientFor(claude)!.chat({ prompt: PROMPT }))).message).toContain('cut off');
    answer = () => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401);
    expect(await failure(clientFor(claude)!.chat({ prompt: PROMPT }))).toMatchObject({ kind: 'key' });
  });

  it('lists the account’s models', async () => {
    answer = () => json({ data: [{ type: 'model', id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: null, last_id: null });
    expect(await clientFor(claude)!.listModels()).toEqual(['claude-opus-5-6']);
  });
});
