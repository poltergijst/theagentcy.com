import type Stripe from 'stripe';
import { endProject } from '@/lib/end-project';
import { isProjectId } from '@/lib/project-id';
import { takeOffline } from '@/lib/site/offline';
import { getSupabase } from '@/lib/supabase';

const REFUNDED = "We refunded your deposit in full, so this job has ended. It can take up to 10 working days before your bank shows it.";

/** Finds the checkout that this payment belongs to. Null when it isn't one of ours. */
export async function findCheckout(stripe: Stripe, payment: string | { id: string } | null) {
  if (!payment) return null;
  const id = typeof payment === 'string' ? payment : payment.id;
  const { data } = await stripe.checkout.sessions.list({ payment_intent: id, limit: 1 });
  const projectId = data[0]?.metadata?.projectId;
  return isProjectId(projectId) ? { sessionId: data[0].id, projectId } : null;
}

/** Records a full refund, and ends the job it paid for. Safe to repeat. */
export async function settleRefund(sessionId: string, projectId: string) {
  const supabase = getSupabase();
  const { data: events, error } = await supabase.from('payment_events').select('outcome').eq('session_id', sessionId);
  if (error) throw error;
  // The payment itself wasn't handled yet, so Stripe has to send this again later.
  if (!events.some((e) => !['processing', 'failed'].includes(e.outcome))) {
    throw new Error(`Refund for ${sessionId} arrived before its payment.`);
  }

  // A payment that never matched started no work, so its refund ends nothing.
  if (!events.some((e) => e.outcome === 'mismatch')) {
    const { data: current, error: projectError } = await supabase
      .from('projects')
      .select('id')
      .eq('id', projectId)
      .eq('stripe_session_id', sessionId);
    if (projectError) throw projectError;
    if (current.length) await endProject(projectId, REFUNDED);
  }

  // Last, because a second attempt needs the old outcome to know what the payment was for.
  const { error: outcomeError } = await supabase
    .from('payment_events')
    .update({ outcome: 'refunded' })
    .eq('session_id', sessionId);
  if (outcomeError) throw outcomeError;
  await takeOffline(projectId);
}

/** Pays the whole deposit back through Stripe. */
export async function refundDeposit(stripe: Stripe, sessionId: string, projectId: string) {
  const { payment_intent: payment } = await stripe.checkout.sessions.retrieve(sessionId);
  if (!payment) throw new Error(`Checkout ${sessionId} has no payment to refund.`);
  try {
    const refund = await stripe.refunds.create(
      { payment_intent: typeof payment === 'string' ? payment : payment.id },
      // A second click can never refund twice.
      { idempotencyKey: `refund-${sessionId}` }
    );
    if (refund.status === 'failed' || refund.status === 'canceled') throw new Error(`Refund ${refund.id} is ${refund.status}.`);
  } catch (error) {
    // Refunded before, for example in Stripe itself. Then only our own record is missing.
    if ((error as { code?: string }).code !== 'charge_already_refunded') throw error;
  }
  await settleRefund(sessionId, projectId);
}
