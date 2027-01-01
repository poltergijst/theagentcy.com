import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';

const TYPES = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'charge.refunded',
  'refund.failed',
  'charge.dispute.created',
  'charge.dispute.closed',
];

/**
 * Stripe can't reach a developer's computer, so this fetches its events of the last day and gives them to our webhook.
 * The events are real ones from test mode. Only the signature is made here. Safe to repeat.
 */
export async function POST() {
  if (process.env.NODE_ENV !== 'development') return new Response('Not found.', { status: 404 });
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!secret || !site) return Response.json({ error: 'Set STRIPE_WEBHOOK_SECRET and NEXT_PUBLIC_SITE_URL first.' }, { status: 500 });

  // Refuses a live key outside production.
  const stripe = getStripe();
  let events: Stripe.Event[];
  try {
    const dayAgo = Math.floor(Date.now() / 1000) - 24 * 3600;
    events = (await stripe.events.list({ types: TYPES, created: { gte: dayAgo }, limit: 100 })).data;
  } catch (error) {
    console.error('Unable to fetch the Stripe events.', error);
    return Response.json({ error: (error as Error).message.replace(/\S*_(test|live)_\S+/g, '[key]') }, { status: 502 });
  }

  const results = [];
  for (const event of events.reverse()) {
    const payload = JSON.stringify(event);
    const response = await fetch(new URL('/api/webhooks/stripe', site), {
      method: 'POST',
      headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) },
      body: payload,
    });
    results.push({ type: event.type, status: response.status, ...(await response.json()) });
  }
  return Response.json({ results });
}
