// The page for developers that shows which settings work. It must never show a key.
import { APP, STAND_IN, check, control, readState } from './support/client.mjs';

const response = await fetch(`${APP}/api/dev/settings`);
const text = await response.text();
const line = (name) => text.split('\n').find((l) => l.includes(name)) ?? '';
check('the page opens', response.status === 200 && text.startsWith('Needed to start'), text);
check('the right site address is fine', line('NEXT_PUBLIC_SITE_URL').startsWith('OK'), text);
check('it names the database', line('Database').includes(STAND_IN), text);
check('a wrong kind of database key is named', /^NOT OK.*does not look like a Supabase secret key/.test(line('SUPABASE_SERVICE_ROLE_KEY')), text);
check('a filled in setting is listed', line('OWNER_SECRET').startsWith('filled in'), text);
for (const name of ['GEMINI_API_KEY', 'NETLIFY_SITES_TOKEN', 'NETLIFY_SITES_TEAM_SLUG', 'PAGESPEED_API_KEY']) check(`${name} is tested`, line(name).startsWith('OK'), text);
check('the permission to refund is tested, without a refund', line('STRIPE_SECRET_KEY for refunds').startsWith('OK') && !(await readState()).refunds.length, text);
const secrets = ['sk_test_dummy', 'whsec_dummy', 'whsec_dGVzdC1ob29r', 'test-netlify', 'test-cron', 'test-owner', 're_test', 'owner@example.com', 'jobs@example.com'];
check('no key is shown', secrets.every((value) => !text.includes(value)), text);
await control({ teams: ['one', 'two'] });
const other = await (await fetch(`${APP}/api/dev/settings`)).text();
check('a wrong team gives the teams to choose from', /NOT OK  NETLIFY_SITES_TEAM_SLUG should be one of these:\n +one .*\n +two /.test(other), other);
await control({ teams: ['test-team'] });
await control({ noRefundPermission: true });
const limited = await (await fetch(`${APP}/api/dev/settings`)).text();
check('a key that may not refund is named', /NOT OK +STRIPE_SECRET_KEY for refunds/.test(limited), limited);
await control({ noRefundPermission: false });
const posted = await fetch(`${APP}/api/dev/settings`, { method: 'POST' });
check('it only answers to a normal visit', posted.status === 405, posted.status);
