import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import { AGENT_MODEL, BACKUP_MODEL } from '@/lib/agents/model';

/** Overload, a time limit or a lost connection. Another model can help with those, and not with a wrong key or request. */
function isTemporary(error: unknown) {
  const { status } = error as { status?: number };
  return status === undefined || status === 429 || status >= 500;
}

type Times = {
  /** Time for the first model, in milliseconds. */
  patience: number;
  /** Time for the backup model, in milliseconds. */
  backup: number;
  /** Go straight to the backup model when the first one failed in the past two minutes. */
  hurry?: boolean;
};

let busyUntil = 0;

/** Asks Gemini, and asks the backup model when the first one doesn't answer in time. */
export async function generate(contents: string, { patience, backup, hurry }: Times, config?: GenerateContentConfig) {
  const ask = async (model: string, timeout: number) => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout } });
    return (await ai.models.generateContent({ model, contents, config })).text ?? '';
  };
  if (hurry && Date.now() < busyUntil) {
    try {
      return await ask(BACKUP_MODEL, backup);
    } catch (error) {
      if (!isTemporary(error)) throw error;
      // The first model may have recovered by now.
      console.warn(`${BACKUP_MODEL} did not answer. Asking ${AGENT_MODEL}.`);
      return ask(AGENT_MODEL, patience);
    }
  }
  try {
    return await ask(AGENT_MODEL, patience);
  } catch (error) {
    if (!isTemporary(error)) throw error;
    busyUntil = Date.now() + 120_000;
    const { status, name } = error as { status?: number; name?: string };
    console.warn(`${AGENT_MODEL} did not answer (${status ?? name}). Asking ${BACKUP_MODEL}.`);
    return ask(BACKUP_MODEL, backup);
  }
}
