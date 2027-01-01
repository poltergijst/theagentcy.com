import { controls, once, state } from './state.mjs';

const refuse = (send, message, code) => send(400, { error: { type: 'invalid_request_error', message, code } });

/** Stripe Checkout sessions and refunds. A payment intent has the id of its session after "pi_". */
export function stripe(req, url, body, send) {
  const { sessions, refunds, db } = state;
  if (url.pathname === '/v1/events') return send(200, { object: 'list', data: controls.stripeEvents });
  if (url.pathname === '/v1/refunds') {
    if (controls.noRefundPermission) return send(403, { error: { type: 'invalid_request_error', message: 'This key may not refund.' } });
    if (body.includes('pi_settings_check')) return refuse(send, 'No such payment_intent', 'resource_missing');
    if (controls.failNext === 'refund') {
      once('failNext');
      return refuse(send, 'no');
    }
    if (controls.refundNeedsApproval) return send(403, { error: { type: 'invalid_request_error', message: 'This action requires human approval.', code: 'approval_required' } });
    if (controls.alreadyRefunded) return refuse(send, 'already', 'charge_already_refunded');
    const key = req.headers['idempotency-key'];
    if (!refunds.some((refund) => refund.key === key)) refunds.push({ key, body });
    return send(200, { id: 're_1', object: 'refund', status: 'succeeded' });
  }

  const session = (id, more) => ({ id, object: 'checkout.session', ...more });
  if (url.pathname === '/v1/checkout/sessions' && req.method === 'GET') {
    const id = url.searchParams.get('payment_intent').slice(3);
    const projectId =
      db.projects.find((project) => project.stripe_session_id === id)?.id ??
      db.payment_events.find((event) => event.session_id === id)?.project_id;
    return send(200, { object: 'list', data: projectId ? [session(id, { metadata: { projectId } })] : [] });
  }
  if (url.pathname === '/v1/checkout/sessions') {
    const id = `cs_test_${Object.keys(sessions).length + 1}`;
    sessions[id] = 'open';
    state.lastCheckout = body;
    return send(200, session(id, { url: `${process.env.APP_URL}/?paytest=${id}` }));
  }

  const [, id, expire] = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/) ?? [];
  if (!id) return send(404, { error: { type: 'invalid_request_error', message: 'No stand-in for this request.' } });
  if (expire) {
    if (sessions[id] !== 'open') return refuse(send, 'not open');
    sessions[id] = 'expired';
  }
  const open = sessions[id] === 'open' && { url: `${process.env.APP_URL}/?paytest=${id}` };
  return send(200, session(id, { ...open, status: sessions[id], payment_intent: `pi_${id}` }));
}
