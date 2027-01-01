// The second half: its own link, its own check, and then the page goes online.
import { answer, call, check, control, job, make, markPaid, owner, portal, readState, refund, session, siteName, stripeEvent, until, untilRows } from './support/client.mjs';

const pay = (id) => call('/api/balance', { projectId: id });
const linkOf = async (id) => (await job(id)).balance_session_id;
const paid = (id, link, more = {}, type) => stripeEvent(id, { id: link, metadata: { projectId: id, part: 'balance' }, ...more }, type);

async function accepted() {
  const id = await make();
  await until(id, ['review']);
  await answer(id, 'accept', { version: 1 });
  return id;
}

const a = await make();
check('no second payment before the page is accepted', (await pay(a)).status === 409 && !(await linkOf(a)));
await until(a, ['review']);
await answer(a, 'accept', { version: 1 });
const own = session.cookie;
session.cookie = '';
check('a stranger can not open the payment', (await pay(a)).status === 404);
session.cookie = own;

let r = await pay(a);
let link = await linkOf(a);
const checkout = new URLSearchParams((await readState()).lastCheckout);
check('the link asks for the second half', r.status === 200 && checkout.get('line_items[0][price_data][unit_amount]') === '75000' && checkout.get('metadata[part]') === 'balance', [r, `${checkout}`]);
check('a second click gives the same link', (await pay(a)).body.paymentUrl === r.body.paymentUrl && (await linkOf(a)) === link);

await owner({ action: 'hold', projectId: a });
check('a hold closes the link', (await readState()).sessions[link] === 'expired' && (await pay(a)).status === 409);
await owner({ action: 'release', projectId: a });
await pay(a);
check('after the hold there is a new link', (await linkOf(a)) !== link);
link = await linkOf(a);

await paid(a, link, { payment_status: 'unpaid' });
await markPaid(link);
let v = await portal(a);
check('a slow payment is shown, and can not be made twice', v.payment === 'processing' && v.stage === 'accepted' && (await pay(a)).status === 409, v);
await paid(a, link, {}, 'checkout.session.async_payment_failed');
v = await portal(a);
r = await pay(a);
check('after a failed payment there is a new link', v.payment === 'none' && r.status === 200 && (await linkOf(a)) !== link, [v, r]);
link = await linkOf(a);

await control({ failNext: 'netlify' });
const event = await paid(a, link);
let row = await untilRows(a, ({ project }) => project.status === 'completed');
await new Promise((resolve) => setTimeout(resolve, 1500));
v = await portal(a);
check('the payment finishes the job', event.body.outcome === 'started' && row.project.status === 'completed' && v.stage === 'done', [event, v]);
check('a page that could not be published is not called online', v.live === false && v.previewUrl, v);
check('the owner hears about it', (await readState()).mails.some((m) => m.key.includes(`live/${a}`)));
r = await answer(a, 'preview');
v = await portal(a);
let d = await readState();
check('opening the job page publishes it', r.body.status === 'restored' && v.live && v.previewUrl === `https://${siteName(a)}.netlify.app`, [r, v]);
check('and the client hears it', d.mails.some((m) => m.key === `live/${a}` || m.subject === 'Your page is online'), d.mails);
check('it is no draft, and search engines may find it', d.published.at(-1).draft === false && !/noindex/.test(d.lastFiles['index.html'] + d.lastFiles._headers), d.lastFiles);
const count = d.published.length;
check('the same payment again changes nothing', (await paid(a, link)).body.outcome === 'already_started');
check('opening the page again publishes nothing', (await answer(a, 'preview')).body.status === 'ok' && (await readState()).published.length === count);
check('no payment after the last one', (await pay(a)).status === 409);
await refund(link);
v = await portal(a);
check('a refund of the second half leaves the page online', v.stage === 'done' && v.live && !v.refunded, v);

const b = await accepted();
await pay(b);
link = await linkOf(b);
check('a wrong amount is a mismatch', (await paid(b, link, { amount_total: 100 })).body.outcome === 'mismatch');
v = await portal(b);
check('and blocks another payment', v.stage === 'accepted' && v.payment === 'mismatch' && (await pay(b)).status === 409, v);

const c = await accepted();
await pay(c);
link = await linkOf(c);
await owner({ action: 'end', projectId: c });
check('a payment for an ended job does not count', (await paid(c, link)).body.outcome === 'mismatch' && (await job(c)).status === 'ended');

const e = await accepted();
await pay(e);
await call('/api/dev/simulate-payment', { projectId: e, part: 'balance' });
v = await until(e, ['done']);
for (let n = 0; n < 40 && !v.live; n++) {
  await new Promise((resolve) => setTimeout(resolve, 250));
  v = await portal(e);
}
const told = (m) => m.subject === 'Your page is online' && JSON.stringify(m).includes(e);
for (let n = 0; n < 20 && !(d = await readState()).mails.some(told); n++) await new Promise((resolve) => setTimeout(resolve, 250));
check('normally the page goes online by itself, and the client hears it', v.live && d.mails.some(told), v);

const f = await make();
await control({ refundNeedsApproval: true });
r = await owner({ action: 'refund', projectId: f, amountCents: 75000 });
check('a refund that Stripe wants approved is explained, and nothing is recorded', r.status === 409 && /approve this refund/.test(r.body.error) && (await job(f)).status !== 'ended', r);
await control({ refundNeedsApproval: false });
await refund((await job(f)).stripe_session_id);
check('once it is approved, the report of Stripe ends the job', (await job(f)).status === 'ended', await job(f));
