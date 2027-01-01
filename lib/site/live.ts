import { notifyClient } from '@/lib/notify';
import { isGone } from '@/lib/site/restore';
import { deployLive, liveUrl } from '@/lib/site/deploy';
import type { SiteFile } from '@/lib/site/rules';
import { renderSite } from '@/lib/site/template';
import { getSupabase } from '@/lib/supabase';

/**
 * Puts the accepted page of a paid job at its fixed address, where search engines may find it.
 * Does nothing when it is already there. Safe to repeat, also when an earlier attempt broke off.
 */
export async function publishLive(projectId: string): Promise<boolean> {
  const supabase = getSupabase();
  const [projects, acceptances] = await Promise.all([
    supabase.from('projects').select('preview_url').eq('id', projectId).eq('status', 'completed').eq('on_hold', false).is('ended_at', null),
    supabase.from('site_acceptances').select('version').eq('project_id', projectId),
  ]);
  for (const { error } of [projects, acceptances]) if (error) throw error;
  if (!projects.data!.length) return false;
  const current = projects.data![0].preview_url;
  if (current === liveUrl(projectId) && !(await isGone(current))) return false;

  const version = acceptances.data![0]?.version;
  const { data: versions, error } = await supabase.from('site_versions').select('files').eq('project_id', projectId).eq('version', version ?? 0);
  if (error) throw error;
  if (!versions.length) throw new Error(`Project ${projectId} has no accepted version to publish.`);

  const url = await deployLive(projectId, renderSite((versions[0].files as { source: SiteFile[] }).source, { preview: false }));
  const { error: urlError } = await supabase.from('projects').update({ preview_url: url }).eq('id', projectId).eq('status', 'completed');
  if (urlError) throw urlError;
  // The client gets this once, also when a second attempt puts the page online.
  if (current !== url) await notifyClient(projectId, 'live');
  return true;
}
