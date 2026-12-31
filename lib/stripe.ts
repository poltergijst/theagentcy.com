import Stripe from 'stripe';

/** Server only. On a developer's computer only a test key is accepted, so that a test can never move real money. */
export function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is missing.');
  if (process.env.NODE_ENV !== 'production' && !/^(sk|rk)_test_/.test(key)) {
    throw new Error('STRIPE_SECRET_KEY is not a test key. Outside production, use one that starts with sk_test_.');
  }
  return new Stripe(key);
}
