// Promises the owner still has to confirm. Change them here and every text follows.
export const PROMISES = {
  /** Hours between the deposit and the first preview. */
  previewHours: 48,
  /** Where clients can reach a person. Nothing is shown while this is null. */
  contactEmail: null as string | null,
};

// What we sell. To switch a service on or off, change `available`.
export const SERVICES = {
  landing_page: {
    available: true,
    priceCents: 150000,
    description:
      `($1,500 | ${PROMISES.previewHours}h to the first preview): High-converting Next.js marketing site, copywriting, SEO, Vercel deployment.`,
  },
  saas_mvp: {
    available: false,
    priceCents: 450000,
    description:
      '($4,500 | 5-day delivery): Full-stack Next.js + Supabase + Stripe web app with auth, DB, and core CRUD workflow.',
  },
  marketing_campaign: {
    available: false,
    priceCents: 200000,
    description:
      '($2,000 | 72h delivery): Go-to-market strategy, ad copy variations, 30-day social calendar, and automated email drip sequence.',
  },
} as const;

export type ServiceTrack = keyof typeof SERVICES;

export const CURRENCY = 'usd';

export const depositCents = (priceCents: number) => Math.round(priceCents * 0.5);

export function isAvailable(track: unknown): track is ServiceTrack {
  return typeof track === 'string' && Object.hasOwn(SERVICES, track) && SERVICES[track as ServiceTrack].available;
}

const tracks = Object.keys(SERVICES) as ServiceTrack[];
export const availableTracks = tracks.filter((t) => SERVICES[t].available);
export const unavailableTracks = tracks.filter((t) => !SERVICES[t].available);
