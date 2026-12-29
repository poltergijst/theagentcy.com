import { accept, call, check, job, markPaid, owner, pay, portal, quote, refund, stripeEvent, until } from './support/client.mjs';

let r, v, i;
const sid = async (i) => (await job(i)).stripe_session_id;

// Two links: the outdated one is paid too, and only that payment is refunded.
i = await quote('two links');
await accept(call, i);
const a = await sid(i);
await call('/api/chat', { projectId: i, message: 'approve' });
await accept(call, i);
const b = await sid(i);
check('setup: two different links', a && b && a !== b, [a, b]);
r = await stripeEvent(i, { id: a });
check('setup: the outdated payment does not match', r.body.outcome === 'mismatch', r);
await markPaid(b);
await stripeEvent(i, { id: b });
v = await until(i, ['review']);
check('setup: the right payment starts the job', v.stage === 'review' && !v.refunded, v.stage);
r = await refund(a);
v = await portal(i);
check('a refund of the outdated payment is not a refund of the deposit', r.status === 200 && v.refunded === false && v.refundedAt === null && v.stage === 'review', [r, v.refunded, v.refundedAt, v.stage]);
check('the date of the deposit stays', Boolean(v.paidAt), v.paidAt);
r = await owner({ action: 'show', projectId: i });
check('the owner sees the same', r.body.sheet.refunded === false, r.body.sheet?.refunded);
r = await owner({ action: 'end', projectId: i });
v = await portal(i);
check('ended without a refund does not say refunded', v.stage === 'ended' && v.refunded === false && v.refundedAt === null, [r, v.stage, v.refunded]);

// The deposit itself.
const x = await pay('one link');
await until(x.id, ['review']);
r = await refund(x.sid);
v = await portal(x.id);
check('a refund of the deposit still counts, with its date', v.stage === 'ended' && v.refunded === true && Boolean(v.refundedAt), [r, v.stage, v.refunded, v.refundedAt]);
