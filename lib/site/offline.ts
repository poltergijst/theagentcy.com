import { alertOwner } from '@/lib/email';
import { deleteSite } from '@/lib/site/deploy';
import { getSupabase } from '@/lib/supabase';

/**
 * Removes the page of an ended job from the internet. Our own copy stays until the data is deleted.
 * A finished job keeps its page. Returns whether the job has ended.
 */
export async function takeOffline(projectId: string): Promise<boolean> {
  const { data, error } = await getSupabase().from('projects').select('id').eq('id', projectId).eq('status', 'ended');
  if (error) throw error;
  if (!data.length) return false;
  try {
    await deleteSite(projectId);
  } catch (siteError) {
    // The end itself counts, so the owner has to finish this by hand.
    console.error(`Unable to take the page of project ${projectId} offline.`, siteError);
    await alertOwner(
      `offline/${projectId}`,
      'The page of an ended job is still online',
      'The job has ended, but Netlify did not remove its page. Delete the site in Netlify.',
      projectId
    );
  }
  return true;
}
