/**
 * The Claude API, with the person's own key, through Anthropic's SDK. The
 * key is theirs and stays on their device, which is the case the SDK's
 * browser option is for.
 */
import Anthropic from '@anthropic-ai/sdk';
import { AiError } from './error';
import type { AiClient } from './providers';

/** Models that take an effort setting; the oldest ones still served refuse it. */
const takesEffort = (model: string) => !/^claude-(haiku|sonnet)-4-5/.test(model);
/** Models whose refusals Anthropic can pass to another Claude model within the same request. */
const takesFallback = (model: string) => /^claude-(fable-5|opus-5|sonnet-5-[56])/.test(model);

function explain(error: unknown, model: string): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.APIUserAbortError) return new AiError('cancelled', 'Stopped.');
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new AiError('key', 'Anthropic didn’t accept the API key. Check it in the Claude Console.');
  }
  if (error instanceof Anthropic.NotFoundError) return new AiError('model', `The model “${model}” isn’t available to your Claude API account.`);
  if (error instanceof Anthropic.RateLimitError) return new AiError('limit', 'You’ve reached your Claude API limit for now. Wait a minute and try again.');
  if (error instanceof Anthropic.APIConnectionError) return new AiError('unreachable', 'Couldn’t reach the Claude API. Check your internet connection.');
  if (error instanceof Anthropic.APIError) {
    const detail = (error.error as { error?: { message?: string } } | undefined)?.error?.message ?? error.message;
    return new AiError('server', `The Claude API replied with an error: ${detail.slice(0, 240)}`);
  }
  return new AiError('server', 'The Claude API stopped before finishing. Try again.');
}

export function claudeClient(apiKey: string, model: string, beforeSend: () => Promise<void>): AiClient {
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 });
  return {
    label: 'the Claude API',
    model,
    async listModels(signal) {
      await beforeSend();
      try {
        const models: string[] = [];
        for await (const entry of client.models.list({ limit: 100 }, { signal })) models.push(entry.id);
        return models;
      } catch (error) {
        throw explain(error, model);
      }
    },
    async chat({ prompt, schema, signal, onProgress }) {
      if (!apiKey.trim()) throw new AiError('key', 'Add your Claude API key in SmartSubmit’s AI settings first.');
      if (!model) throw new AiError('model', 'Choose a Claude model in SmartSubmit’s AI settings first.');
      await beforeSend();
      try {
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: 16_000,
            system: prompt.system,
            messages: [{ role: 'user', content: prompt.user }],
            output_config: {
              ...(takesEffort(model) ? { effort: 'medium' as const } : {}),
              ...(schema ? { format: { type: 'json_schema' as const, schema } } : {}),
            },
            ...(takesFallback(model) ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {}),
          },
          { signal },
        );
        let length = 0;
        stream.on('text', (piece) => {
          length += piece.length;
          onProgress?.(length);
        });
        const message = await stream.finalMessage();
        if (message.stop_reason === 'refusal') throw new AiError('server', 'Claude declined this request. Nothing was changed.');
        if (message.stop_reason === 'max_tokens') throw new AiError('server', 'Claude’s reply was cut off before the end. Try lighter changes, or a shorter resume.');
        if (message.stop_reason === 'schema_enforcement_failed') throw new AiError('server', 'Claude’s reply came back in the wrong shape. Try again.');
        const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        if (!text.trim()) throw new AiError('empty', 'Claude returned an empty reply. Try again.');
        return text;
      } catch (error) {
        throw explain(error, model);
      }
    },
  };
}
