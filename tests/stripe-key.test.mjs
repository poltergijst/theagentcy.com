// A live Stripe key is only accepted in production. This needs no running app.
import { check } from './support/client.mjs';
import { getStripe } from '../lib/stripe.ts';

const accepts = (mode, key) => {
  Object.assign(process.env, { NODE_ENV: mode, STRIPE_SECRET_KEY: key });
  try {
    getStripe();
    return true;
  } catch {
    return false;
  }
};
check('a test key works on a developer computer', accepts('development', 'sk_test_dummy'));
check('a restricted test key works too', accepts('development', 'rk_test_dummy'));
check('a live key is refused on a developer computer', !accepts('development', 'sk_live_dummy'));
check('a restricted live key is refused too', !accepts('development', 'rk_live_dummy'));
check('a live key works in production', accepts('production', 'sk_live_dummy'));
check('a missing key is refused', !accepts('production', ''));
