import { getSupabase } from '@/lib/supabase';

export const MAX_RETRIES = 3;

// Longer than the worker's maxDuration of 5 minutes, so a live run is never taken for a stuck one.
const STUCK_AFTER_MS = 10 * 60 * 1000;

export function isStuck(startedAt: string | null) {
  return !startedAt || Date.now() - Date.parse(startedAt) > STUCK_AFTER_MS;
}

/** Puts tasks whose worker stopped midway back in the queue, or fails them after the last retry. */
export async function releaseStuckTasks(projectId: string) {
  const supabase = getSupabase();
  const { data: running, error } = await supabase
    .from('agency_tasks')
    .select('id, retry_count, started_at')
    .eq('project_id', projectId)
    .eq('status', 'running');
  if (error) throw error;

  for (const task of running.filter((t) => isStuck(t.started_at))) {
    const update =
      task.retry_count < MAX_RETRIES
        ? { status: 'pending', retry_count: task.retry_count + 1 }
        : { status: 'failed', output_artifact: { qa_failure: 'The agent stopped before finishing.' } };
    const query = supabase
      .from('agency_tasks')
      .update(update)
      .eq('id', task.id)
      .eq('status', 'running');
    const { error: releaseError } = await (task.started_at
      ? query.eq('started_at', task.started_at)
      : query.is('started_at', null));
    if (releaseError) throw releaseError;
  }
}
