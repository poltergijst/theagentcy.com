/** The name of the business. Change it here and every page, email and agent follows. */
export const BRAND = 'the digital agentcy';
/** The same name at the start of a line or in a page title. */
export const BRAND_TITLE = BRAND[0].toUpperCase() + BRAND.slice(1);

// Promises and conditions the owner still has to confirm. Change them here and every text follows.
export const PROMISES = {
  /** How often a client can ask for changes. The text in `included` says the same. */
  changeRounds: 2,
  /** Days without an answer to a preview before a job is paused. */
  pauseAfterDays: 14,
  /** Hours between the deposit and the first preview. An aim, not a guarantee. */
  previewHours: 48,
  /** Working days without a first preview after which a client can ask for a full refund. A lawyer still has to confirm it. Null removes the choice. */
  refundAfterWorkingDays: 5 as number | null,
  /** Days after a request within which that refund is sent. A lawyer still has to confirm it. */
  refundWithinDays: 14,
  /** Where clients can reach a person. Nothing is shown while this is null. */
  contactEmail: null as string | null,
  /** The client must confirm this before paying. Null removes the question. */
  buyerCondition: "I'm buying for a business in the EU" as string | null,
  buyerNote: 'We sell to businesses in the EU. We can\'t take orders from private customers or from other countries yet.',
  /** The terms the client accepts. While this is null, the client accepts only the job sheet. */
  terms: null as { version: string; url: string } | null,
  // The plan is to include 12 months of hosting. Add it here once a lawyer has confirmed the terms of the host.
  included: ['One page, one language, up to 7 sections', 'Text written for you', 'Title and description for search engines', 'Two rounds of changes'],
  excluded: ['Your own logo and photos', 'A domain name', 'A contact form, only a contact link', 'A web shop, sign-in or database', 'Invented reviews, customers or figures'],
};

/** The right to stop, in words. Empty when it's switched off. */
export const REFUND_NOTE =
  PROMISES.refundAfterWorkingDays === null
    ? ''
    : `If you have no preview after ${PROMISES.refundAfterWorkingDays} working days, you can stop and get your whole deposit back.`;

/** The update that records a refund. Its date is the date of the refund. */
export const REFUNDED = 'We refunded your deposit in full, so this job has ended. It can take up to 10 working days before your bank shows it.';

// What we sell. To switch a service on or off, change `available`.
export const SERVICES = {
  landing_page: {
    available: true,
    priceCents: 150000,
    description:
      `(€1,500 | ${PROMISES.previewHours}h is our aim for the first preview): One-page marketing site with copywriting and a search title and description.`,
  },
  saas_mvp: {
    available: false,
    priceCents: 450000,
    description:
      '(€4,500 | 5-day delivery): Full-stack Next.js + Supabase + Stripe web app with auth, DB, and core CRUD workflow.',
  },
  marketing_campaign: {
    available: false,
    priceCents: 200000,
    description:
      '(€2,000 | 72h delivery): Go-to-market strategy, ad copy variations, 30-day social calendar, and automated email drip sequence.',
  },
} as const;

export type ServiceTrack = keyof typeof SERVICES;

/** Amounts exclude VAT. */
export const CURRENCY = 'eur';

export const depositCents = (priceCents: number) => Math.round(priceCents * 0.5);

export function isAvailable(track: unknown): track is ServiceTrack {
  return typeof track === 'string' && Object.hasOwn(SERVICES, track) && SERVICES[track as ServiceTrack].available;
}

const tracks = Object.keys(SERVICES) as ServiceTrack[];
export const availableTracks = tracks.filter((t) => SERVICES[t].available);
export const unavailableTracks = tracks.filter((t) => !SERVICES[t].available);

/** The last day to send a refund that the client asked for. */
export const refundDueAt = (askedAt: string) =>
  new Date(Date.parse(askedAt) + PROMISES.refundWithinDays * 86_400_000).toISOString();
