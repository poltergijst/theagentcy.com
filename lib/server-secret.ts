import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

/** Whether the request carries this secret as a bearer token. Without the setting, nobody gets in. */
export function hasSecret(req: NextRequest, setting: 'CRON_SECRET' | 'OWNER_SECRET') {
  const secret = process.env[setting];
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return !!secret && given.length === expected.length && timingSafeEqual(given, expected);
}
