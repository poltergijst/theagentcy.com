// What the tests share: a browser that visits the app, a client who orders, an owner, and the services that send messages.
import { createHmac } from 'node:crypto';
import Stripe from 'stripe';
import { STAND_IN, control, insert, patch, readState } from './stand-in.mjs';

export const APP = process.env.APP_URL;
export { STAND_IN, control, insert, patch, readState };

let failures = 0;
export function check(name, passed, seen = '') {
  if (!passed) failures++;
  console.log(passed ? 'PASS' : 'FAIL', name, passed ? '' : JSON.stringify(seen)?.slice(0, 900));
}
process.on('exit', () => {
  if (failures) process.exitCode = 1;
});

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

/** The browser of this test. Without a cookie it is a stranger. */
export const session = {
  cookie: '',
  /** New chats come from different visitors, so that the limits don't stop a test. True keeps the given address. */
  realIp: false,
  /** When Stripe says a payment was made, in seconds. 0 is now. */
  paidAt: 0,
};

const random = () => Math.floor(Math.random() * 250);

/** One request, with its own address and cookie. */
export async function send(path, body, { ip = '9.9.9.9', cookie = '', raw } = {}) {
  const newChat = path === '/api/chat' && body && !body.projectId;
  const response = await fetch(APP + path, {
    method: body || raw ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      cookie,
      'x-forwarded-for': newChat && !session.realIp ? `11.${random()}.${random()}.${random()}` : ip,
    },
    body: raw ?? (body && JSON.stringify(body)),
  });
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null,
  };
}

/** A request from the browser of this test. */
export async function call(path, body) {
  const answer = await send(path, body, { cookie: session.cookie });
  if (answer.cookie) session.cookie = answer.cookie;
  return answer;
}

/** Another browser, with its own cookie and address. */
export function client(ip = `8.${random()}.${random()}.${random()}`) {
  let cookie = '';
  return async (path, body) => {
    const answer = await send(path, body, { cookie, ip });
    if (answer.cookie) cookie = answer.cookie;
    return answer;
  };
}

// --- The client

export const BUYER = { name: 'Test Bakery', address: 'Street 1, Utrecht', number: 'NL000', email: 'Test@Example.com' };

/** Accepts the current job sheet. */
export async function accept(browser, projectId) {
  const { sheet } = (await browser(`/api/chat?projectId=${projectId}`)).body;
  return browser('/api/accept', { projectId, quoteId: sheet?.quoteId, agreed: true, buyerConfirmed: true, buyer: BUYER });
}

/** Chats until there is a job sheet to accept. The first message can steer the sales agent. */
export async function quote(message) {
  session.cookie = '';
  const { projectId } = (await call('/api/chat', { message })).body;
  await call('/api/chat', { projectId, message: 'approve' });
  return projectId;
}

/** The same in another browser, and accepted when there is a quote. */
export async function quoteAs(browser, message = 'approve') {
  const id = (await browser('/api/chat', { message: 'hi' })).body.projectId;
  const reply = await browser('/api/chat', { projectId: id, message });
  if (reply.body.sheet?.quoteId) await accept(browser, id);
  return { id, reply };
}

/** Orders and pays a page through Stripe. */
export async function pay(message) {
  const id = await quote(message);
  await accept(call, id);
  const sid = (await job(id)).stripe_session_id;
  await markPaid(sid);
  await stripeEvent(id, { id: sid });
  return { id, sid, cookie: session.cookie };
}

/** Orders a page and pays with the deposit simulation for development. */
export async function make() {
  const projectId = await quote('hi');
  await accept(call, projectId);
  await call('/api/dev/simulate-payment', { projectId });
  return projectId;
}

/** Pays for a page that never gets fast enough, so that the job stops. */
export async function stopped(message) {
  await control({ speedFails: 1 });
  const order = await pay(message);
  const view = await until(order.id, ['review', 'stopped']);
  await sleep(400);
  await control({ speedFails: 0 });
  if (view.stage !== 'stopped') check('setup: the job stops', false, view);
  return order;
}

export const portal = async (projectId) => (await call(`/api/portal/${projectId}`)).body;

/** Follows the job page until the job is in one of these stages. */
export async function until(projectId, stages) {
  let view;
  for (let n = 0; n < 200; n++) {
    view = await portal(projectId);
    if (stages.includes(view.stage)) return view;
    await sleep(100);
  }
  return view;
}

/** What the client does on the job page. */
export const answer = (projectId, action, more = {}) => call('/api/review', { projectId, action, ...more });

let visitors = 0;
/** Asks for an access link, or uses one. */
export const access = (body, ip = `7.7.7.${++visitors}`) => send('/api/access', body, { ip });

// --- The owner

async function withKey(path, key, body) {
  const response = await fetch(APP + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
export const owner = (body, key = 'test-owner') => withKey('/api/owner', key, body);
export const watch = (key = 'test-cron') => withKey('/api/cron/watch', key);

// --- What the database and the mailbox hold

export const job = async (projectId) => (await readState()).db.projects.find((project) => project.id === projectId);
export const mails = async () => (await readState()).mails;

/** A job with its steps, straight from the database. */
export async function rows(projectId) {
  const { db } = await readState();
  return {
    project: db.projects.find((project) => project.id === projectId),
    tasks: db.agency_tasks.filter((task) => task.project_id === projectId),
  };
}
export async function untilRows(projectId, reached) {
  for (let n = 0; n < 160; n++) {
    const found = await rows(projectId);
    if (reached(found)) return found;
    await sleep(250);
  }
  return rows(projectId);
}
export const finished = ({ project }) => ['client_review', 'qa_review'].includes(project.status);

/** The name of a client site at the host. */
export const siteName = (projectId) => `s-${projectId.replaceAll('-', '')}`;

// --- Messages from Stripe and Resend

const stripe = new Stripe('sk_test_dummy');
let events = 0;

export const markPaid = (sessionId) => control({ sessions: { [sessionId]: 'complete' } });

export async function stripeEvent(projectId, object, type = 'checkout.session.completed', id = `evt_${process.pid}_${++events}`) {
  const payload = JSON.stringify({
    id,
    object: 'event',
    created: session.paidAt || Math.floor(Date.now() / 1000),
    type,
    data: {
      object: {
        object: 'checkout.session',
        payment_status: 'paid',
        currency: 'eur',
        amount_total: 75000,
        metadata: { projectId },
        ...object,
      },
    },
  });
  const start = Date.now();
  const response = await fetch(`${APP}/api/webhooks/stripe`, {
    method: 'POST',
    headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET }) },
    body: payload,
  });
  return { status: response.status, body: await response.json(), ms: Date.now() - start };
}

/** Stripe reports a refund that was made in its own dashboard. */
export const refund = (sessionId, more = {}) =>
  stripeEvent('x', { object: 'charge', refunded: true, payment_intent: `pi_${sessionId}`, ...more }, 'charge.refunded');

export const dispute = (sessionId, type = 'created', more = {}) =>
  stripeEvent(
    'x',
    { object: 'dispute', id: `dp_${sessionId}`, status: 'needs_response', payment_intent: `pi_${sessionId}`, ...more },
    `charge.dispute.${type}`
  );

/** Resend reports what happened to an email. */
export async function mailReport(type, to, { time = Math.floor(Date.now() / 1000), key = 'test-hook' } = {}) {
  const body = JSON.stringify({ type, data: { email_id: `e${Math.random()}`, to: [to], tags: { project_id: 'P1' } } });
  const signature = createHmac('sha256', Buffer.from(key)).update(`msg_1.${time}.${body}`).digest('base64');
  const response = await fetch(`${APP}/api/webhooks/resend`, {
    method: 'POST',
    headers: { 'svix-id': 'msg_1', 'svix-timestamp': String(time), 'svix-signature': `v1,AAAA v1,${signature}` },
    body,
  });
  return response.status;
}
