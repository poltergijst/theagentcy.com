import { accept, check, client, control, finished, markPaid, quoteAs, readState, rows, sleep, stripeEvent, untilRows } from './support/client.mjs';

{
  const c = client();
  const i = (await c('/api/chat', { message: 'hi' })).body.projectId;
  let r = await c('/api/chat', { projectId: i, message: 'approve' });
  check('facts are on the sheet', r.body.sheet.facts[0] === 'hi@example.com', r);
  const q = r.body.sheet.quoteId;
  await control({ slowChat: 1500 });
  const late = c('/api/chat', { projectId: i, message: 'approve thanks' });
  await sleep(500);
  const a = await accept(c, i);
  const s = (await rows(i)).project.stripe_session_id;
  const l = await late;
  const x = await rows(i);
  check('accepting while the agent answers keeps the open link', a.status === 200 && s && x.project.stripe_session_id === s && x.project.scope_json.quote_id === q && l.body.sheet.quoteId === q && /left it as it is/.test(l.body.reply), [a, l, x.project]);
  check('and that payment starts work', (await stripeEvent(i, { id: s })).body.outcome === 'started');
  const same = 'evt_again';
  await stripeEvent(i, { id: s }, undefined, same);
  const e0 = (await readState()).db.payment_events.find(e => e.project_id === i && e.outcome === 'started');
  await stripeEvent(i, { id: s }, undefined, e0.id);
  const v = (await c('/api/portal/' + i)).body;
  check('a repeated event keeps the payment date', v.paidAt === e0.created_at && v.dueAt, v);
}
{
  const c = client(), { id: i } = await quoteAs(c);
  const s = (await rows(i)).project.stripe_session_id;
  await markPaid(s);
  await stripeEvent(i, { id: s, payment_status: 'unpaid' });
  let v = (await c('/api/portal/' + i)).body;
  check('delayed payment: on its way', v.stage === 'unpaid' && v.payment === 'processing', v);
  check('no second link meanwhile', (await accept(c, i)).status === 409);
  await stripeEvent(i, { id: s, payment_status: 'unpaid' }, 'checkout.session.async_payment_failed');
  v = (await c('/api/portal/' + i)).body;
  const x = await rows(i);
  check('failed payment: can accept again', v.payment === 'none' && x.project.status === 'quoted' && (await accept(c, i)).status === 200, [v, x.project]);
}
{
  const c = client(), { id: i } = await quoteAs(c);
  const s = (await rows(i)).project.stripe_session_id;
  await stripeEvent(i, { id: s, amount_total: 5 });
  const v = (await c('/api/portal/' + i)).body;
  check('mismatch is shown and blocks a second payment', v.payment === 'mismatch' && (await accept(c, i)).status === 409, v);
}
{
  const c = client();
  const i = (await c('/api/chat', { message: 'hi' })).body.projectId;
  const r = await c('/api/chat', { projectId: i, message: 'approve withshop' });
  check('shop is left off the sheet and explained', r.body.sheet.deliverables.join() === 'page' && /web shop/.test(r.body.reply) && r.body.sheet.quoteId, r);
}
{
  const c = client(), { id: i } = await quoteAs(c);
  await control({ failNext: 'netlify' });
  await c('/api/dev/simulate-payment', { projectId: i });
  let x = await untilRows(i, x => x.tasks[3]?.input_artifact.outages > 0);
  check('supplier outage: waits, costs no retry', x.tasks[3].status === 'pending' && x.tasks[3].retry_count === 0 && x.project.status === 'in_progress', x.tasks[3]);
  const n = (await readState()).host.calls.length;
  await c('/api/portal/' + i);
  await c('/api/portal/' + i);
  await sleep(500);
  check('open portal does not skip the wait', (await readState()).host.calls.length === n);
  const t0 = Date.now();
  x = await untilRows(i, finished);
  if (!finished(x))
    x = await untilRows(i, finished);
  check('then finishes by itself', x.project.status === 'client_review', [Date.now() - t0, x]);
}
{
  const c = client(), { id: i } = await quoteAs(c);
  let l;
  for (let k = 0; k < 21; k++)
    l = await accept(c, i);
  check('acceptances are limited', l.status === 429, l);
}
