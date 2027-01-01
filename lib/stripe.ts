import Stripe from 'stripe';

/**
 * Server only. Real money moves only on the real site: there only a live key is accepted, and everywhere else,
 * such as in a preview on Vercel or a production build on a laptop, only a test key.
 */
export function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is missing.');
  const wanted = process.env.VERCEL_ENV === 'production' ? 'live' : 'test';
  if (!new RegExp(`^(sk|rk)_${wanted}_`).test(key)) {
    throw new Error(`STRIPE_SECRET_KEY is the wrong kind of key. Here it has to start with sk_${wanted}_ or rk_${wanted}_.`);
  }
  return new Stripe(key);
}
