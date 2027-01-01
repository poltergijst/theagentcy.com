// Which Stripe keys are accepted where. This needs no running app.
import { check } from './support/client.mjs';
import { getStripe } from '../lib/stripe.ts';

const accepts = (place, key) => {
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, { NODE_ENV: place === 'development' ? place : 'production', STRIPE_SECRET_KEY: key });
  if (place.startsWith('vercel-')) process.env.VERCEL_ENV = place.slice('vercel-'.length);
  try {
    getStripe();
    return true;
  } catch {
    return false;
  }
};
// A production build on a laptop has no VERCEL_ENV.
for (const place of ['development', 'laptop', 'vercel-preview', 'vercel-development']) {
  check(`${place}: a test key works`, accepts(place, 'sk_test_dummy') && accepts(place, 'rk_test_dummy'));
  check(`${place}: a live key is refused`, !accepts(place, 'sk_live_dummy') && !accepts(place, 'rk_live_dummy'));
}
check('the real site: a live key works', accepts('vercel-production', 'sk_live_dummy') && accepts('vercel-production', 'rk_live_dummy'));
check('the real site: a test key is refused', !accepts('vercel-production', 'sk_test_dummy') && !accepts('vercel-production', 'rk_test_dummy'));
check('a missing key is refused', !accepts('vercel-production', '') && !accepts('development', ''));
