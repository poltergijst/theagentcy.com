import { APP, accept, check, client, control, finished, markPaid, quoteAs, readState, rows, stripeEvent, untilRows } from './support/client.mjs';

const sessionOf = async (id) => (await rows(id)).project.stripe_session_id;

async function simulatedDeposit() {
  const browser = client();
  const { id } = await quoteAs(browser);
  const r = await browser('/api/dev/simulate-payment', { projectId: id });
  check('a simulated deposit starts the work', r.body.outcome === 'started', r);
  const x = await untilRows(id, finished);
  check('the job ends in review after 4 steps', x.project.status === 'client_review' && x.tasks.length === 4, x);
}

async function eventsFromStripe() {
  const browser = client();
  const { id } = await quoteAs(browser);
  const session = await sessionOf(id);
  const event = (type, object) => ({ id: `evt_${type}_${id}`, object: 'event', created: Math.floor(Date.now() / 1000), type, data: { object } });
  const paid = { id: session, object: 'checkout.session', payment_status: 'paid', amount_total: 75000, currency: 'eur', metadata: { projectId: id } };
  const refunded = { id: 'ch_1', object: 'charge', refunded: true, payment_intent: `pi_${session}` };
  // Stripe lists the newest first.
  await control({ stripeEvents: [event('charge.refunded', refunded), event('checkout.session.completed', paid)] });
  const r = await (await fetch(`${APP}/api/dev/stripe-events`, { method: 'POST' })).json();
  await control({ stripeEvents: [] });
  check('fetched events are handled from old to new', r.results?.map((e) => e.outcome).join() === 'started,refunded', r);
  check('the refund in Stripe ends the job', (await rows(id)).project.status === 'ended', await rows(id));
}

async function wrongAndRepeatedPayments() {
  const browser = client();
  const { id } = await quoteAs(browser);
  const old = await sessionOf(id);
  await browser('/api/chat', { projectId: id, message: 'approve bigger' });
  await accept(browser, id);
  const current = await sessionOf(id);
  check('a new quote closes the old link', current !== old && (await readState()).sessions[old] === 'expired');

  const outcome = async (object) => (await stripeEvent(id, object)).body;
  check('paying an old link is a mismatch', (await outcome({ id: old })).outcome === 'mismatch');
  check('a wrong amount is a mismatch', (await outcome({ id: current, amount_total: 100 })).outcome === 'mismatch');
  check('a wrong currency is a mismatch', (await outcome({ id: current, currency: 'usd' })).outcome === 'mismatch');
  check('no work started', (await rows(id)).project.status === 'awaiting_payment');
  check('an unpaid event starts nothing', (await outcome({ id: current, payment_status: 'unpaid' })).skipped === 'processing');

  const event = `evt_same_${process.pid}`;
  const three = await Promise.all(
    [1, 2, 3].map(() => stripeEvent(id, { id: current }, 'checkout.session.async_payment_succeeded', event))
  );
  const starts = three.filter((r) => r.body.outcome === 'started').length;
  check('a delayed payment that arrives 3 times starts once', starts === 1 && three.every((r) => r.status === 200), three);
  check('Stripe gets an answer before the work is done', Math.max(...three.map((r) => r.ms)) < 2500, three.map((r) => r.ms));
  const x = await untilRows(id, finished);
  check('there is one set of steps', x.tasks.length === 4 && x.project.status === 'client_review', x);
  check('the event is recorded once', (await readState()).db.payment_events.filter((e) => e.id === event).length === 1);
}

async function paidWhileChatting() {
  const browser = client();
  const { id } = await quoteAs(browser);
  const current = await sessionOf(id);
  await markPaid(current);
  const r = await browser('/api/chat', { projectId: id, message: 'approve again' });
  check('there is no new quote once paid', r.status === 409 && (await sessionOf(id)) === current, r);
}

async function plan() {
  const browser = client();
  const { id } = await quoteAs(browser);
  await browser('/api/dev/simulate-payment', { projectId: id });
  const x = await untilRows(id, finished);
  const positions = x.tasks.map((task) => task.position).join();
  check('a landing page is planned once, in order', x.project.planning_attempts === 1 && positions === '0,1,2,3', x);
}

async function unavailableService() {
  const { id, reply } = await quoteAs(client(), 'approve wantsaas');
  const quoted = reply.body.sheet.quoteId || (await rows(id)).project.status !== 'discovery';
  check('a service we do not offer gets no quote', reply.status === 200 && !quoted, reply);
}

await Promise.all([eventsFromStripe(), simulatedDeposit(), wrongAndRepeatedPayments(), paidWhileChatting(), plan(), unavailableService()]);

const browser = client();
const { id } = await quoteAs(browser, 'approve neverpass');
await browser('/api/dev/simulate-payment', { projectId: id });
const x = await untilRows(id, finished);
check(
  'a page that never passes stops after 3 more tries',
  x.project.status === 'qa_review' && x.tasks[2].status === 'failed' && x.tasks[2].retry_count === 3,
  x
);
