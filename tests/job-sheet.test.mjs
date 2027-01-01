import { BUYER, check, client, control, readState, rows, session } from './support/client.mjs';

const c = client();
let r = await c('/api/chat', { message: 'hi' });
const i = r.body.projectId;
check('draft sheet after the first reply', r.body.sheet.job.includes('pottery') && !r.body.sheet.quoteId && !r.body.reply.includes('SCOPE'), r);
check('no accept on a draft', (await c('/api/accept', { projectId: i, quoteId: null, agreed: true, buyerConfirmed: true, buyer: BUYER })).status === 409);
r = await c('/api/chat', { projectId: i, message: 'baddraft' });
check('unreadable sheet keeps the reply and the old sheet', r.status === 200 && r.body.reply === 'Hm.' && r.body.sheet.job.includes('pottery'), r);
r = await c('/api/chat', { projectId: i, message: 'approve' });
const q = r.body.sheet.quoteId;
check('quote has a price and no payment link', q && r.body.sheet.priceCents === 150000 && !JSON.stringify(r.body).includes('paytest') && !(await rows(i)).stripe_session_id, r);
check('both boxes are needed', (await c('/api/accept', { projectId: i, quoteId: q, agreed: true })).status === 400 && (await c('/api/accept', { projectId: i, quoteId: q, buyerConfirmed: true, buyer: BUYER })).status === 400);
check('business details are needed', (await c('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: { name: 'x', address: ' ', number: '1' } })).status === 400);
check('a stranger can not accept', (await client()('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: BUYER })).status === 404);
check('nothing stored before a valid accept', !(await readState()).db.scope_acceptances.some(a => a.project_id === i));
r = await c('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: BUYER });
let d = await readState(), a = d.db.scope_acceptances.filter(a => a.project_id === i);
check('accept gives a payment link', r.status === 200 && /paytest/.test(r.body.paymentUrl) && d.db.projects.find(p => p.id === i).status === 'awaiting_payment', r);
check('accepted scope is stored', a.length === 1 && a[0].quote_id === q && a[0].scope_json.deliverables[0] === 'page' && a[0].price_cents === 150000 && a[0].buyer.name === 'Test Bakery' && a[0].conditions.preview_hours === 48, a);
const s1 = d.db.projects.find(p => p.id === i).stripe_session_id;
check('deposit is half', decodeURIComponent(d.lastCheckout).includes('[unit_amount]=75000'), d.lastCheckout);
check('cancel returns to the job', decodeURIComponent(d.lastCheckout).includes('/?project=' + i + '&cancelled=true'), decodeURIComponent(d.lastCheckout));
await c('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: BUYER });
d = await readState();
check('accepting again closes the first link', d.sessions[s1] === 'expired');
const before = Object.keys((await readState()).sessions);
const two = await Promise.all([1, 2].map(() => c('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: BUYER })));
d = await readState();
const cur = d.db.projects.find(p => p.id === i).stripe_session_id;
check('double click leaves one open link at most', d.sessions[cur] === 'open' && Object.entries(d.sessions).filter(([k, v]) => !before.includes(k) && v === 'open').length === 1, [two, d.sessions, cur]);
r = await c('/api/chat', { projectId: i, message: 'approve with more' });
const q2 = r.body.sheet.quoteId;
d = await readState();
check('new sheet: old link closed, accept again', q2 && q2 !== q && d.sessions[cur] === 'expired' && !(await rows(i)).stripe_session_id, r);
r = await c('/api/accept', { projectId: i, quoteId: q, agreed: true, buyerConfirmed: true, buyer: BUYER });
check('old sheet can not be accepted', r.status === 409 && r.body.changed, r);
r = await c('/api/chat?projectId=' + i);
check('conversation comes back', r.body.messages.length === 8 && r.body.messages[0].role === 'client' && r.body.sheet.quoteId === q2 && !r.body.started, r);
check('a stranger can not read it', (await client()('/api/chat?projectId=' + i)).status === 404);
{
  const e = client();
  let x = await e('/api/chat', { message: 'hi' });
  const k = x.body.projectId;
  x = await e('/api/chat', { projectId: k, message: 'aidown please' });
  check('agent down: clear error', x.status === 500 && !x.body.reply, x);
  x = await e('/api/chat', { projectId: k, message: 'aidown please' });
  const g = await e('/api/chat?projectId=' + k);
  check('sending again saves it once', x.status === 200 && g.body.messages.filter(m => m.content === 'aidown please').length === 1, g);
}
{
  const e = client();
  await control({ busyModel: 1 });
  const x = await e('/api/chat', { message: 'hi' });
  check('the backup model answers when Gemini is overloaded', x.status === 200 && x.body.reply && x.body.sheet.job.includes('pottery'), x);
  await control({ busyModel: 0 });
  const y = await e('/api/chat', { projectId: x.body.projectId, message: 'approve' });
  check('and for the check of the job sheet after it', y.status === 200 && y.body.sheet.quoteId, y);
  check('the sheet names the page language', y.body.sheet.language === 'English', y.body.sheet);
  await control({ backupDown: true });
  const z = await e('/api/chat', { projectId: x.body.projectId, message: 'thanks' });
  check('the first model is asked again when the backup is down', z.status === 200 && z.body.reply, z);
  await control({ backupDown: false });
}
{
  const e = client();
  const x = await e('/api/chat', { message: 'approve nolanguage' });
  check('without a page language there is no quote', x.status === 200 && !x.body.sheet.quoteId && /which language/.test(x.body.reply), x);
}
session.realIp = true;
{
  const e = client('7.7.7.7');
  let l;
  for (let k = 0; k < 31; k++)
    l = await e('/api/chat', { message: 'hi' });
  check('limit says when to try again', l.status === 429 && Date.parse(l.body.retryAt) > Date.now() && Date.parse(l.body.retryAt) - Date.now() <= 36e5, l);
}
session.realIp = false;
