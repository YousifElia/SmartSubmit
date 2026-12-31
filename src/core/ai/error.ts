/** What went wrong talking to a model, in a form pages can act on. */
export type AiErrorKind = 'origin' | 'unreachable' | 'model' | 'server' | 'cancelled' | 'empty' | 'consent' | 'key' | 'limit';

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
  }
}
