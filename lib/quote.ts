import type Stripe from 'stripe';
import { CURRENCY } from '@/lib/offer';

/** Before payment. After it, a new quote would reset work that is paid for. */
export const OPEN_STATUSES = ['discovery', 'quoted', 'awaiting_payment'];

/** Makes a payment link unusable. Returns false when the client already used it, also while the payment is still being processed. */
export async function closeQuote(stripe: Stripe, sessionId: string) {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return true;
  } catch (error) {
    // Only an open session can expire, so find out what this one is.
    const { status } = await stripe.checkout.sessions.retrieve(sessionId);
    if (status === 'expired') return true;
    if (status === 'complete') return false;
    throw error;
  }
}

/** What the client sees on the job sheet next to the chat. */
export type Sheet = {
  job: string;
  audience: string;
  goal: string;
  deliverables: string[];
  /** The language of the page in words, such as English. */
  language: string;
  /** What the client told us and the page may use, so that they can correct it before paying. */
  facts: string[];
  /** Set once the sheet is complete. The client accepts exactly this quote. */
  quoteId: string | null;
  priceCents: number;
  currency: string;
};

/** Who buys. Asked besides the tick box, because a tick alone doesn't show that it is a business. */
export type Buyer = { name: string; address: string; number: string; email: string };

export function readBuyer(value: unknown): Buyer | null {
  const input = (value ?? {}) as Record<string, unknown>;
  const buyer = { name: text(input.name), address: text(input.address), number: text(input.number), email: readEmail(input.email) };
  return Object.values(buyer).every((v) => v && v.length <= 300) ? buyer : null;
}

/** In lower case, so that a link can be asked for with any spelling. Empty when it isn't an address. */
export function readEmail(value: unknown): string {
  const email = text(value).toLowerCase();
  return email.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email) ? email : '';
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
export const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

/** Empty when it isn't the code of a language that exists. */
export function languageCode(value: unknown): string {
  const code = text(value).toLowerCase();
  return languageName(code) ? code : '';
}

function languageName(code: string): string {
  if (!/^[a-z]{2}$/.test(code)) return '';
  return new Intl.DisplayNames('en', { type: 'language', fallback: 'none' }).of(code) ?? '';
}

/** Only what the client can read on the sheet. The sales agent may write more, and nobody agreed to that. */
export function agreedScope(scope: Record<string, unknown> | null) {
  return {
    project_title: text(scope?.project_title),
    audience: text(scope?.audience),
    goal: text(scope?.goal),
    deliverables: texts(scope?.deliverables),
    facts: texts(scope?.facts),
    language: languageCode(scope?.language),
  };
}

export function toSheet(scope: Record<string, unknown> | null, status: string, priceCents: number | null): Sheet {
  const { project_title: job, ...agreed } = agreedScope(scope);
  const quoted = status === 'quoted' || status === 'awaiting_payment';
  return {
    job,
    ...agreed,
    language: languageName(agreed.language),
    quoteId: quoted ? text(scope?.quote_id) || null : null,
    priceCents: quoted ? (priceCents ?? 0) : 0,
    currency: CURRENCY,
  };
}
