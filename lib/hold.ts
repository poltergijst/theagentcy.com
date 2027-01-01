import { after } from 'next/server';
import { balanceSession } from '@/lib/balance';
import { triggerWorker } from '@/lib/project-access';
import { OPEN_STATUSES, closeQuote } from '@/lib/quote';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';

/** Stops all work on a job and keeps its data, or lets it continue. Returns false when there is no such job. */
export async function setHold(projectId: string, hold: boolean, message: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data: changed, error } = await supabase
    .from('projects')
    .update({ on_hold: hold, updated_at: new Date().toISOString() })
    .eq('id', projectId)
    .eq('on_hold', !hold)
    .select('id, status, access_token');
  if (error) throw error;
  if (hold) await closePaymentLink(projectId);
  if (!changed.length) {
    const { data, error: findError } = await supabase.from('projects').select('id').eq('id', projectId);
    if (findError) throw findError;
    return data.length > 0;
  }

  const { error: messageError } = await supabase
    .from('messages')
    .insert({ project_id: projectId, sender_role: 'pm_agent', content: message });
  // The hold counts, so a missing update must not undo it.
  if (messageError) console.error('Unable to post an update.', messageError);
  // After the answer, because a step can take minutes.
  if (!hold && changed[0].status === 'in_progress') after(() => triggerWorker(changed[0]));
  return true;
}

/** Nobody should pay for a job on which no work can start. After the hold, the client gets a new link. */
async function closePaymentLink(projectId: string) {
  const { data, error } = await getSupabase()
    .from('projects')
    .select('status, stripe_session_id')
    .eq('id', projectId)
    .in('status', [...OPEN_STATUSES, 'accepted']);
  if (error) throw error;
  if (!data.length) return;
  const session = data[0].status === 'accepted' ? await balanceSession(projectId) : data[0].stripe_session_id;
  // A payment that is already on its way still counts. The webhook then tells the owner.
  if (session) await closeQuote(getStripe(), session);
}
