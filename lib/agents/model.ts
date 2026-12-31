// The one place to change the Gemini models. Prices and shutdown dates:
// https://ai.google.dev/gemini-api/docs/deprecations
export const AGENT_MODEL = 'gemini-3.8-flash';
/** Takes over when the model above is overloaded or too slow. */
export const BACKUP_MODEL = 'gemini-3.5-flash-lite';
