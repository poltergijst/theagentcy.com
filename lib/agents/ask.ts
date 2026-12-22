import { GoogleGenAI } from '@google/genai';
import { AGENT_MODEL } from '@/lib/agents/model';

/**
 * Asks an agent for JSON. Put the fixed instructions first in the prompt:
 * Gemini caches a repeated beginning, which makes retries cheaper.
 */
export async function askForJson(prompt: string): Promise<Record<string, unknown>> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 120_000 } });
  const res = await ai.models.generateContent({
    model: AGENT_MODEL,
    contents: prompt,
    config: { responseMimeType: 'application/json' },
  });
  if (!res.text) throw new Error('The agent returned an empty response.');
  let value: unknown;
  try {
    value = JSON.parse(res.text);
  } catch {
    // The original error quotes the answer, which can hold client data. Errors end up in a log.
    throw new Error('The agent did not return valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The agent did not return a JSON object.');
  }
  return value as Record<string, unknown>;
}
