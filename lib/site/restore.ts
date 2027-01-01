import { deployPreview } from '@/lib/site/deploy';
import { getSupabase } from '@/lib/supabase';

/** Only a missing page counts. Another error is a problem at the host that a new copy won't solve. */
export async function isGone(url: string): Promise<boolean> {
  const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000), cache: 'no-store' });
  return res.status === 404;
}

/**
 * The host deletes old previews after a while, also when a job is paused or waits for payment.
 * Publishes the saved copy of this version again when its preview is gone. Returns whether it did.
 */
export async function restorePreview(projectId: string, version: number, previewUrl: string): Promise<boolean> {
  if (!(await isGone(previewUrl))) return false;

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('site_versions')
    .select('files')
    .eq('project_id', projectId)
    .eq('version', version)
    .single();
  if (error) throw error;

  const url = await deployPreview(projectId, data.files.site);
  // Only while the project still shows the preview that is gone.
  const { error: projectError } = await supabase
    .from('projects')
    .update({ preview_url: url })
    .eq('id', projectId)
    .eq('preview_url', previewUrl);
  if (projectError) throw projectError;
  const { error: versionError } = await supabase
    .from('site_versions')
    .update({ preview_url: url })
    .eq('project_id', projectId)
    .eq('version', version);
  if (versionError) throw versionError;
  return true;
}
