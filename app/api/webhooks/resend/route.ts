import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { alertOwner } from '@/lib/email';

const UNDELIVERED = ['email.bounced', 'email.failed', 'email.suppressed'];
const MAX_AGE_S = 5 * 60;

/** Resend signs its webhooks the way Svix describes: docs.svix.com/receiving/verifying-payloads/how-manual */
function isSigned(headers: Headers, body: string, secret: string) {
  const id = headers.get('svix-id');
  const time = headers.get('svix-timestamp');
  if (!id || !time || !(Math.abs(Date.now() / 1000 - Number(time)) < MAX_AGE_S)) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${time}.${body}`).digest();
  return (headers.get('svix-signature') ?? '').split(' ').some((part) => {
    const [version, signature] = part.split(',');
    const given = Buffer.from(signature ?? '', 'base64');
    return version === 'v1' && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Resend reports here that an email never arrived. */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  const body = await request.text();
  if (!isSigned(request.headers, body, secret)) {
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 });
  }

  const event = JSON.parse(body);
  // An alert that bounces must not cause the next alert.
  const toOwner = [event.data?.to].flat().includes(process.env.OWNER_EMAIL);
  if (UNDELIVERED.includes(event.type) && !toOwner) {
    await alertOwner(
      `bounce/${event.data?.email_id}`,
      'An email to a client did not arrive',
      'The address may be wrong. The client can still see the news on their job page, in the browser they ordered with.',
      event.data?.tags?.project_id
    );
  }
  return NextResponse.json({ received: true });
}
