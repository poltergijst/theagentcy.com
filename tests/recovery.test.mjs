import { accept, answer, call, check, control, dispute, job, mails, markPaid, owner, patch, pay, portal, quote, readState, refund, send, session, siteName, sleep, stopped, stripeEvent, until } from './support/client.mjs';

const say = (ip) => send('/api/chat', { message: 'hi' }, { ip });

let r;
let v;
let d;

// Requests that make no sense.
r = await Promise.all(['chat', 'accept', 'review', 'access'].map(p => send('/api/' + p, null, { raw: 'null', ip: '5.5.5.5' }).then((x) => x.status)));
check('null body is no server error', r.every(s => s >= 400 && s < 500), r);
r = await stripeEvent('not-an-id', { id: 'cs_odd' });
// The email leaves after the answer to Stripe.
await sleep(1200);
check('a payment without a valid job counts as a mismatch', r.status === 200 && r.body.outcome === 'mismatch' && (await mails()).some(m => m.key === 'owner-mismatch/cs_odd'), r);

// A change round that fails.
const a = await pay('one');
v = await until(a.id, ['review', 'stopped']);
const url1 = v.previewUrl;
await control({ speedFails: 1 });
await answer(a.id, 'changes', { request: 'Bigger' });
v = await until(a.id, ['stopped']);
await control({ speedFails: 0 });
check('the last good preview stays', v.stage === 'stopped' && v.previewUrl === url1 && v.version === 1, v);
check('its own copy can be restored', (await answer(a.id, 'preview')).body.status === 'ok');
check('owner sees the failed page, not the old one', (await owner({ action: 'show', projectId: a.id })).body.pageUrl !== url1);
check('the failed version is refused', (await answer(a.id, 'accept', { version: 2 })).status === 409);
r = await answer(a.id, 'accept', { version: 1 });
v = await portal(a.id);
d = await readState();
check('client accepts the last good version', r.status === 200 && v.stage === 'accepted' && v.version === 1 && v.previewUrl === url1 && v.steps.every(s => s.mark === 'done') && d.db.site_acceptances.find(x => x.project_id === a.id).version === 1, [r, v]);
check('accepting again and owner actions change nothing', (await answer(a.id, 'accept', { version: 1 })).status === 200 && (await owner({ action: 'retry', projectId: a.id })).status === 409 && (await owner({ action: 'deliver', projectId: a.id })).status === 409);
const a2 = await pay('one b');
await until(a2.id, ['review']);
await control({ speedFails: 1 });
await answer(a2.id, 'changes', { request: 'Bigger' });
await until(a2.id, ['stopped']);
await control({ speedFails: 0 });
await owner({ action: 'retry', projectId: a2.id });
v = await until(a2.id, ['review', 'stopped']);
check('owner retry still gives version 2', v.stage === 'review' && v.version === 2 && v.previewUrl !== url1, v);

// A refund takes the page offline.
check('the page is online before', !!(await readState()).host.sites[siteName(a2.id)]);
await owner({ action: 'refund', projectId: a2.id, amountCents: 75000 });
await sleep(300);
d = await readState();
check('a refund takes the page offline and keeps our copy', !d.host.sites[siteName(a2.id)] && d.db.site_versions.some(x => x.project_id === a2.id) && (await owner({ action: 'show', projectId: a2.id })).body.pageUrl === null);
const a3 = await pay('one c');
await until(a3.id, ['review']);
await control({ failNext: 'netlify' });
await refund(a3.sid);
await sleep(300);
check('a failed removal reaches the owner', (await mails()).some(m => m.key === 'owner-offline/' + a3.id) && (await portal(a3.id)).stage === 'ended');
await refund(a3.sid);
check('and a repeat removes it', !(await readState()).host.sites[siteName(a3.id)]);

// The client's own links.
session.cookie = '';
await control({ clientLinkDead: 1 });
let i = (await call('/api/chat', { message: 'deadlink' })).body.projectId;
r = await call('/api/chat', { projectId: i, message: 'approve' });
check('a dead client link holds the job sheet', r.body.sheet.quoteId === null && /www\.client\.site\/boeken\/ is broken \(404\)/.test(r.body.reply), r);
r = await call('/api/chat', { projectId: i, message: 'leaveout' });
check('leaving it out completes the sheet', !!r.body.sheet.quoteId, r);
await control({ clientLinkDead: 0 });
const b = await pay('deadlink');
await control({ clientLinkDead: 1 });
v = await until(b.id, ['review', 'stopped']);
await control({ clientLinkDead: 0 });
check('a client link that dies later does not stop the job', v.stage === 'review' && v.updates.some(u => /https:\/\/client\.site\/boeken/.test(u.text)), v);
const b2 = await pay('nolink');
await control({ clientLinkDead: 1 });
v = await until(b2.id, ['stopped', 'review']);
await control({ clientLinkDead: 0 });
check('a dead link the agents made up still counts', v.stage === 'stopped', v.stage);

// Internal addresses.
session.cookie = '';
d = (await readState()).visited.filter(h => h === 'inside.site').length;
i = (await call('/api/chat', { message: 'insidelink' })).body.projectId;
r = await call('/api/chat', { projectId: i, message: 'approve' });
check('a public name for an internal address is not opened', /not a public web address/.test(r.body.reply) && !(await readState()).visited.includes('inside.site'), r);

// Text the client never saw.
d = await readState();
check('agents never see hidden text', d.prompts.length > 10 && !d.prompts.some(p => p.includes('HIDDENMARK')) && !JSON.stringify(d.db.projects).includes('HIDDENMARK') && !JSON.stringify(d.db.scope_acceptances).includes('HIDDENMARK'));

// Looking someone up.
await patch('projects', 'id=eq.' + b.id, { client_email: 'other@example.org' });
r = await owner({ action: 'find', text: 'test@example.com' });
check('search finds the buyer address', r.body.projectIds.includes(b.id), r);

// The owner's buttons don't wait for the work.
const s7 = await stopped('seven');
await control({ slowBuild: 1 });
let t = Date.now();
r = await owner({ action: 'retry', projectId: s7.id });
const took = Date.now() - t;
await sleep(1500);
const mid = (await readState()).db.agency_tasks.find(x => x.project_id === s7.id && x.input_artifact.step === 'build').status;
v = await until(s7.id, ['review', 'stopped']);
check('try again answers while a slow build runs', r.status === 200 && took < 1500 && mid === 'running' && v.stage === 'review' && (await readState()).slowBuilds === 1, [took, mid, v.stage]);
await patch('projects', 'id=eq.' + s7.id, { status: 'in_progress', on_hold: true });
await patch('agency_tasks', 'project_id=eq.' + s7.id + '&title=eq.Build the site', { status: 'pending' });
await control({ slowBuild: 1 });
t = Date.now();
r = await owner({ action: 'release', projectId: s7.id });
check('release answers while a slow build runs', r.status === 200 && Date.now() - t < 1500, Date.now() - t);
v = await until(s7.id, ['review', 'stopped']);
check('and that build finishes', v.stage === 'review' && (await readState()).slowBuilds === 2, v.stage);

// A hold around a payment.
i = await quote('eight');
await accept(call, i);
let sid = (await job(i)).stripe_session_id;
await owner({ action: 'hold', projectId: i });
d = await readState();
check('a hold closes the payment link, chat and acceptance', d.sessions[sid] === 'expired' && (await call('/api/chat', { projectId: i, message: 'x' })).status === 409 && (await accept(call, i)).status === 409, d.sessions[sid]);
await owner({ action: 'release', projectId: i });
r = await accept(call, i);
check('after release the client can accept again', r.status === 200 && !!r.body.paymentUrl, r);
sid = (await job(i)).stripe_session_id;
await markPaid(sid);
await owner({ action: 'hold', projectId: i });
await stripeEvent(i, { id: sid });
await sleep(500);
v = await portal(i);
d = await readState();
check('a payment during a hold is told honestly', v.stage === 'held' && v.updates.some(u => /on hold, so work hasn/.test(u.text)) && !v.updates.some(u => /started work/.test(u.text)) && d.mails.some(m => m.key === 'owner-paid-on-hold/' + i) && d.mails.some(m => m.key === 'held/' + i) && !d.mails.some(m => m.key === 'deposit/' + i), v);
await owner({ action: 'release', projectId: i });
check('release starts the work', (await until(i, ['review', 'stopped'])).stage === 'review');

// A message that can't be saved.
await control({ failMessage: 'first preview is ready' });
const e = await pay('twelve');
v = await until(e.id, ['review', 'stopped']);
await sleep(600);
check('a failed update message still sends the email', v.stage === 'review' && !v.updates.some(u => /first preview is ready/.test(u.text)) && (await mails()).some(m => m.key === 'preview/' + e.id + '/1') && (await readState()).failedMessages === 1, [v.stage, v.updates]);

// Disputes.
await stripeEvent(e.id, { id: 'cs_old', amount_total: 1 });
await patch('payment_events', 'session_id=eq.cs_old', { project_id: e.id });
await dispute('cs_old');
check('a dispute about another payment does not stop the job', (await portal(e.id)).stage === 'review' && (await mails()).some(m => m.key === 'owner-dispute-opened/dp_cs_old'));
await dispute(e.sid);
check('a dispute about this payment does', (await portal(e.id)).stage === 'held');

// Limits for new chats.
session.realIp = true;
r = [];
for (let k = 0; k < 12; k++)
  r.push((await say('2001:db8:5:6::' + k.toString(16))).status);
check('one IPv6 block counts as one visitor', r.filter(s => s === 200).length === 10 && r.at(-1) === 429, r);
r = [];
for (let k = 0; k < 45; k++)
  r.push((await say('2001:db8:77:' + k.toString(16) + '::1')).status);
check('one /48 can not take all chats', r.filter(s => s === 200).length === 40, r.filter(s => s === 200).length);
check('someone else still can chat', (await say('4.4.4.4')).status === 200);
d = await readState();
await control({ counters: { 'total:new': 199 } });
await say('4.4.4.5');
await say('4.4.4.6');
await sleep(300);
check('owner is told once when half is used', (await mails()).filter(m => m.key.startsWith('owner-chats/new/')).length === 1);
