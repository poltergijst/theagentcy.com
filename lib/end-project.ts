import { getSupabase } from '@/lib/supabase';

/**
 * Records that a paid project ended, which starts the period after which its data is deleted.
 * All work stops, because every step checks the status. Returns false when it had already ended.
 */
export async function endProject(projectId: string, message: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data: found, error } = await supabase
    .from('projects')
    .select('status, ended_at')
    .eq('id', projectId)
    .limit(1);
  if (error) throw error;
  const project = found[0];
  if (!project || project.ended_at) return false;

  const now = new Date().toISOString();
  const { data: ended, error: endError } = await supabase
    .from('projects')
    .update({
      // A completed job stays completed for the client.
      status: project.status === 'completed' ? 'completed' : 'ended',
      ended_at: now,
      updated_at: now,
    })
    .eq('id', projectId)
    .eq('status', project.status)
    .is('ended_at', null)
    .select('id');
  if (endError) throw endError;
  if (!ended.length) throw new Error(`Project ${projectId} changed while it was being ended. Try again.`);

  const { error: messageError } = await supabase
    .from('messages')
    .insert({ project_id: projectId, sender_role: 'pm_agent', content: message });
  // The end counts, so a missing update must not undo it.
  if (messageError) console.error('Unable to post that the job ended.', messageError);
  return true;
}
