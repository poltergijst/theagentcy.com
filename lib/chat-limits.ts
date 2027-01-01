import { createHmac } from 'node:crypto';
import { after, type NextRequest } from 'next/server';
import { alertOwner } from '@/lib/email';
import { networkOf } from '@/lib/network';
import { getSupabase } from '@/lib/supabase';

export const MAX_MESSAGE_LENGTH = 4000;

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

// Every chat message is one Gemini call. The total caps the daily bill,
// whatever number of addresses the messages come from.
const VISITOR_PER_HOUR = 30;
const VISITOR_PER_DAY = 80;
const PROJECT_PER_DAY = 60;
// So that a few visitors, or one connection with many addresses, can't use up the messages of everyone.
const NEW_PER_VISITOR = 10;
const NEW_PER_NETWORK = 40;
const OPEN_PER_NETWORK = 160;
// Counted apart, so that many new visitors can't stop a client who is halfway through a quote.
const NEW_CHATS_PER_DAY = 400;
const OPEN_CHATS_PER_DAY = 800;

// Stored as a keyed hash, so that the database holds no IP or email addresses.
const hashed = (value: string) =>
  createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(value).digest('hex');

function visitorKey(req: NextRequest, groups?: number) {
  // Vercel sets this header itself, so a visitor cannot forge it there.
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  return `visitor:${hashed(networkOf(ip, groups))}`;
}

// Judging a change request costs one Gemini call. It has its own count, so that a busy chat never blocks a paid job.
const CHANGES_PER_DAY = 10;
const ACCEPTS_PER_DAY = 20;

/** Counts a change request. Returns when to try again if the limit is reached, otherwise null. */
export const changesBlockedUntil = (projectId: string) =>
  blockedUntil([[`changes:${projectId}`, CHANGES_PER_DAY, DAY]]);

/** Counts an acceptance, because each one stores a row and opens a payment page. */
export const acceptBlockedUntil = (projectId: string) =>
  blockedUntil([[`accept:${projectId}`, ACCEPTS_PER_DAY, DAY]]);

const LINK_TRIES_PER_HOUR = 20;
const LINKS_PER_NETWORK_PER_DAY = 5;
const LINKS_PER_ADDRESS_PER_DAY = 20;

/** Counts a request for an access link, or the use of one. */
export const linksBlockedUntil = (req: NextRequest) =>
  blockedUntil([[`${visitorKey(req)}:links`, LINK_TRIES_PER_HOUR, HOUR]]);

/**
 * Counts the links sent to one address, so that nobody can flood a mailbox through us.
 * First per connection, so that one stranger can't use up the links of the client.
 */
export const addressBlocked = async (req: NextRequest, email: string) =>
  Boolean(
    await blockedUntil([
      [`address:${hashed(`${visitorKey(req, 3)} ${email}`)}`, LINKS_PER_NETWORK_PER_DAY, DAY],
      [`address:${hashed(email)}`, LINKS_PER_ADDRESS_PER_DAY, DAY],
    ])
  );

/**
 * Counts this message. Returns when to try again if a limit is reached, otherwise null.
 * `everyone` means that the shared limit is full, so it isn't this visitor's doing.
 */
export async function chatBlockedUntil(req: NextRequest, projectId?: string) {
  const visitor = visitorKey(req);
  const own = await blockedUntil([
    [visitor, VISITOR_PER_HOUR, HOUR],
    [`${visitor}:day`, VISITOR_PER_DAY, DAY],
    ...(projectId
      ? ([
          [`project:${projectId}`, PROJECT_PER_DAY, DAY],
          [`${visitorKey(req, 3)}:net-open`, OPEN_PER_NETWORK, DAY],
        ] as Limit[])
      : ([
          [`${visitor}:new`, NEW_PER_VISITOR, DAY],
          [`${visitorKey(req, 3)}:net`, NEW_PER_NETWORK, DAY],
        ] as Limit[])),
  ]);
  if (own) return { retryAt: own, everyone: false };
  const [name, max] = projectId ? ['open', OPEN_CHATS_PER_DAY] : ['new', NEW_CHATS_PER_DAY];
  const shared = await blockedUntil([[`total:${name}`, max, DAY]], (count) => {
    if (count !== max / 2) return;
    after(() =>
      alertOwner(
        `chats/${name}/${new Date().toISOString().slice(0, 10)}`,
        'Half of the chat limit for today is used',
        `Today's ${max / 2}th message in ${name === 'new' ? 'new' : 'running'} chats just came in. At ${max}, the chat closes until midnight UTC. Check whether these are real visitors.`
      )
    );
  });
  return shared ? { retryAt: shared, everyone: true } : null;
}

type Limit = [key: string, max: number, windowSeconds: number];

async function blockedUntil(limits: Limit[], onCount?: (count: number) => void): Promise<string | null> {
  // In order, so that a blocked visitor does not use up the shared total.
  for (const [key, max, windowSeconds] of limits) {
    const { data, error } = await getSupabase().rpc('count_usage', {
      usage_key: key,
      window_seconds: windowSeconds,
    });
    if (error) throw error;
    onCount?.(data);
    if (data > max) {
      const windowMs = windowSeconds * 1000;
      return new Date((Math.floor(Date.now() / windowMs) + 1) * windowMs).toISOString();
    }
  }
  return null;
}
