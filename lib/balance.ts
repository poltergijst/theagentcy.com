import { after } from 'next/server';
import type Stripe from 'stripe';
import { alertOwner } from '@/lib/email';
import { CURRENCY, depositCents } from '@/lib/offer';
import { publishLive } from '@/lib/site/live';
import { getSupabase } from '@/lib/supabase';

/** In the metadata of a checkout, this tells the second half from a deposit. */
export const BALANCE = 'balance';

export const balanceCents = (priceCents: number) => priceCents - depositCents(priceCents);

/** The link for the second half. Read apart from the rest, so that only this payment needs the column. */
export async function balanceSession(projectId: string): Promise<string | null> {
  const { data, error } = await getSupabase().from('projects').select('balance_session_id').eq('id', projectId).limit(1);
  if (error) throw error;
  return data[0]?.balance_session_id ?? null;
}

/** Finishes the job only when this is its own link for the second half, with the right amount. Safe to repeat. */
export async function finishPaidProject(projectId: string, session: Stripe.Checkout.Session) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('projects')
    .select('status, quoted_amount_cents, balance_session_id')
    .eq('id', projectId)
    .limit(1);
  if (error) throw error;
  const project = data[0];
  if (
    !project ||
    project.balance_session_id !== session.id ||
    session.currency !== CURRENCY ||
    session.amount_total !== balanceCents(project.quoted_amount_cents)
  ) {
    return 'mismatch';
  }

  // Only one delivery can win this update, also when Stripe sends the event twice at once.
  const { data: finished, error: finishError } = await supabase
    .from('projects')
    .update({ status: 'completed', updated_at: new Date().toISOString() })
    .eq('id', projectId)
    .eq('status', 'accepted')
    .eq('balance_session_id', session.id)
    .select('id');
  if (finishError) throw finishError;
  if (!finished.length) {
    const { data: now, error: nowError } = await supabase.from('projects').select('status').eq('id', projectId).limit(1);
    if (nowError) throw nowError;
    // The job ended while the client was paying, so this money has to go back.
    if (now[0]?.status !== 'completed') return 'mismatch';
  } else {
    const { error: messageError } = await supabase.from('messages').insert({
      project_id: projectId,
      sender_role: 'pm_agent',
      content: 'We received the second half. Everything is paid.',
    });
    // The payment counts, so a missing message must not stop the rest.
    if (messageError) console.error('Unable to post the payment message.', messageError);
  }

  // Stripe gets its answer first, because publishing takes longer than it waits.
  after(() => handOver(projectId));
  return finished.length ? 'started' : 'already_started';
}

/** A failure here is not final: opening the job page tries again. */
async function handOver(projectId: string) {
  try {
    await publishLive(projectId);
  } catch (error) {
    console.error(`Unable to publish the paid page of project ${projectId}.`, error);
    await alertOwner(
      `live/${projectId}`,
      'A paid page is not online yet',
      'The client paid everything, but Netlify did not publish the page. Open the job page to try again.',
      projectId
    );
  }
}
