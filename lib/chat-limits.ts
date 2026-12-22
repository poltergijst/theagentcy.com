import { createHmac } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getSupabase } from '@/lib/supabase';

export const MAX_MESSAGE_LENGTH = 4000;

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

// Every chat message is one Gemini call. The total caps the daily bill,
// whatever number of addresses the messages come from.
const VISITOR_PER_HOUR = 30;
const PROJECT_PER_DAY = 60;
const TOTAL_PER_DAY = 1000;

function visitorKey(req: NextRequest) {
  // Vercel sets this header itself, so a visitor cannot forge it there.
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  // Stored as a keyed hash, so that the database holds no IP addresses.
  const hash = createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '')
    .update(ip)
    .digest('hex');
  return `visitor:${hash}`;
}

// Judging a change request costs one Gemini call. It has its own count, so that a busy chat never blocks a paid job.
const CHANGES_PER_DAY = 10;

/** Counts a change request. Returns when to try again if the limit is reached, otherwise null. */
export const changesBlockedUntil = (projectId: string) =>
  blockedUntil([[`changes:${projectId}`, CHANGES_PER_DAY, DAY]]);

/** Counts this message. Returns when to try again if a limit is reached, otherwise null. Throws when it cannot count. */
export async function chatBlockedUntil(req: NextRequest, projectId?: string): Promise<string | null> {
  return blockedUntil([
    [visitorKey(req), VISITOR_PER_HOUR, HOUR],
    ...(projectId ? [[`project:${projectId}`, PROJECT_PER_DAY, DAY] as [string, number, number]] : []),
    ['total', TOTAL_PER_DAY, DAY],
  ]);
}

async function blockedUntil(limits: [key: string, max: number, windowSeconds: number][]): Promise<string | null> {
  // In order, so that a blocked visitor does not use up the shared total.
  for (const [key, max, windowSeconds] of limits) {
    const { data, error } = await getSupabase().rpc('count_usage', {
      usage_key: key,
      window_seconds: windowSeconds,
    });
    if (error) throw error;
    if (data > max) {
      const windowMs = windowSeconds * 1000;
      return new Date((Math.floor(Date.now() / windowMs) + 1) * windowMs).toISOString();
    }
  }
  return null;
}
