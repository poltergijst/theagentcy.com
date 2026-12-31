import { generate } from '@/lib/agents/generate';

/**
 * Asks an agent for JSON. Put the fixed instructions first in the prompt:
 * Gemini caches a repeated beginning, which makes retries cheaper.
 */
export async function askForJson(prompt: string, times = { patience: 70_000, backup: 35_000 }): Promise<Record<string, unknown>> {
  const text = await generate(prompt, times, { responseMimeType: 'application/json' });
  if (!text) throw new Error('The agent returned an empty response.');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The original error quotes the answer, which can hold client data. Errors end up in a log.
    throw new Error('The agent did not return valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The agent did not return a JSON object.');
  }
  return value as Record<string, unknown>;
}
