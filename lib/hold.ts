import { triggerWorker } from '@/lib/project-access';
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
  if (!hold && changed[0].status === 'in_progress') await triggerWorker(changed[0]);
  return true;
}
