/**
 * The models SmartSubmit can use, and what each needs: a free key, a paid
 * key, or a program on this computer. Which one is set up, and with which
 * model, is worked out here so every page agrees.
 *
 * A claude.ai plan isn't on the list. Anthropic doesn't let other apps sign
 * in with one, so a plan is used by copy and paste instead (see Handoff.tsx).
 */
import type { AiProvider, Settings } from '../types';

export type RealProvider = Exclude<AiProvider, 'none'>;
type Ai = Settings['ai'];

export interface ProviderInfo {
  id: RealProvider;
  name: string;
  /** What it costs, in two or three words. */
  cost: string;
  tone: 'green' | 'neutral' | 'amber';
  summary: string;
  /** Where requests go, for the ones that run online at a fixed address. */
  origin?: string;
  /** Where to get a key. */
  keyUrl?: string;
  keyPlace?: string;
  /** What the person should know before sending anything there. */
  privacy: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    cost: 'Free key',
    tone: 'green',
    summary: 'The easiest free choice: a key from Google AI Studio, no card and nothing to install.',
    origin: 'https://generativelanguage.googleapis.com',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPlace: 'Google AI Studio',
    privacy:
      'On the free tier Google uses what is sent to improve its products, and people may read it. Google asks you not to send it personal or confidential information, and to be 18 or older. With billing turned on, it doesn’t use your content that way.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    cost: 'Free key',
    tone: 'green',
    summary: 'One free key for many open models. Free models allow about 50 requests a day.',
    origin: 'https://openrouter.ai',
    keyUrl: 'https://openrouter.ai/settings/keys',
    keyPlace: 'OpenRouter',
    privacy:
      'OpenRouter passes the request to whichever company runs the model. Many free models may keep what is sent and train on it; your OpenRouter privacy settings decide which ones you allow.',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    cost: 'Free, private',
    tone: 'green',
    summary: 'A model on your own computer. Nothing leaves it, but it needs about 8 GB of memory.',
    privacy: 'Runs on your computer: your resume and the posting never leave it.',
  },
  {
    id: 'claude',
    name: 'Claude API',
    cost: 'Paid key',
    tone: 'amber',
    summary: 'Claude, automatically, with a key from the Claude Console. Billed per use, apart from a Claude Pro plan.',
    origin: 'https://api.anthropic.com',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyPlace: 'the Claude Console',
    privacy: 'Requests go to Anthropic under your own API account and its terms.',
  },
  {
    id: 'openai-compat',
    name: 'Another API',
    cost: 'Any key',
    tone: 'neutral',
    summary: 'Anything with an OpenAI-style API: OpenAI, Groq, Mistral, or a local server such as LM Studio.',
    privacy: 'Requests go to the address you enter, under that service’s terms. An address on this computer keeps them here.',
  },
];

export function providerInfo(provider: AiProvider): ProviderInfo | null {
  return PROVIDERS.find((p) => p.id === provider) ?? null;
}

const FIELDS: Record<RealProvider, { model: keyof Ai; key?: keyof Ai }> = {
  gemini: { model: 'geminiModel', key: 'geminiKey' },
  openrouter: { model: 'openrouterModel', key: 'openrouterKey' },
  claude: { model: 'claudeModel', key: 'claudeKey' },
  ollama: { model: 'ollamaModel' },
  'openai-compat': { model: 'compatModel', key: 'compatKey' },
};

export function modelOf(ai: Ai): string {
  return ai.provider === 'none' ? '' : String(ai[FIELDS[ai.provider].model]);
}

export function keyOf(ai: Ai): string {
  const field = ai.provider === 'none' ? undefined : FIELDS[ai.provider].key;
  return field ? String(ai[field]) : '';
}

/** The settings change that picks a model, or stores a key, for the provider in use. */
export const withModel = (ai: Ai, model: string): Partial<Ai> => (ai.provider === 'none' ? {} : { [FIELDS[ai.provider].model]: model });
export function withKey(ai: Ai, key: string): Partial<Ai> {
  const field = ai.provider === 'none' ? undefined : FIELDS[ai.provider].key;
  return field ? { [field]: key } : {};
}

/** Whether this provider can't work without a key. */
export const needsKey = (provider: AiProvider): boolean => provider === 'gemini' || provider === 'openrouter' || provider === 'claude';

/** Whether a model is set up and ready to be asked. */
export function aiReady(ai: Ai): boolean {
  return ai.provider !== 'none' && modelOf(ai).trim() !== '' && (!needsKey(ai.provider) || keyOf(ai).trim() !== '');
}

/** Models that write text: Google lists its image, speech and search models beside them. */
const NOT_TEXT = /embed|image|imagen|veo|lyria|tts|audio|speech|transcribe|live|omni|robotics|computer-use|aqa|vision|whisper|guard|moderation/i;

/** What to offer from a provider's list, best choice first. */
export function usableModels(provider: AiProvider, models: string[]): string[] {
  if (provider === 'gemini') return models.map((m) => m.replace(/^models\//, '')).filter((m) => !NOT_TEXT.test(m));
  if (provider === 'openrouter') {
    const free = models.filter((m) => m.endsWith(':free'));
    return ['openrouter/free', ...free, ...models.filter((m) => !m.endsWith(':free') && m !== 'openrouter/free')];
  }
  return models;
}

/** The model to start with. Lists change often, so it is chosen from what the service has today. */
export function suggestModel(provider: AiProvider, models: string[]): string {
  if (provider === 'gemini') {
    // Google's Flash models are the free ones; take the newest released.
    const version = (m: string) => Number(/^gemini-([\d.]+)-flash$/.exec(m)?.[1] ?? -1);
    const flash = models.filter((m) => version(m) >= 0).sort((a, b) => version(b) - version(a));
    return flash[0] ?? models.find((m) => /flash/.test(m)) ?? models[0] ?? '';
  }
  // Anthropic lists its newest models first.
  if (provider === 'claude') return models.find((m) => m.startsWith('claude-opus')) ?? models[0] ?? '';
  return models[0] ?? '';
}
