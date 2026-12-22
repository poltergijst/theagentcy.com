import { after } from 'next/server';
import { notifyClient } from '@/lib/notify';
import { triggerWorker } from '@/lib/project-access';
import { approveSite, reopenBuild } from '@/lib/site/steps';
import { getSupabase } from '@/lib/supabase';

type Json = Record<string, unknown>;
type Task = { id: string; title: string; status: string; input_artifact: Json | null; output_artifact: Json | null };

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export async function loadTasks(projectId: string): Promise<Task[]> {
  const { data, error } = await getSupabase()
    .from('agency_tasks')
    .select('id, title, status, input_artifact, output_artifact')
    .eq('project_id', projectId)
    .order('position', { ascending: true });
  if (error) throw error;
  return data;
}

/** Why the work stopped, for the owner. */
export function stopReason(tasks: Task[]): string {
  const failed = tasks.filter((t) => t.status === 'failed');
  if (!failed.length) return tasks.length ? '' : 'The planning failed.';
  return failed.map((t) => `${t.title}: ${text(t.output_artifact?.qa_failure) || 'no reason was saved.'}`).join('\n');
}

/** The built page that failed only its last checks. The owner can still show it to the client. */
export function builtPage(tasks: Task[]): string | null {
  const check = tasks.find((t) => t.status === 'failed' && t.input_artifact?.step === 'check');
  return text((check?.output_artifact?.result as Json | undefined)?.url) || null;
}

/** Checked before anything is written, so that a refused action leaves the steps as they are. */
async function findStopped(projectId: string) {
  const { data, error } = await getSupabase()
    .from('projects')
    .select('change_rounds')
    .eq('id', projectId)
    .eq('status', 'qa_review')
    .eq('on_hold', false)
    .is('refund_requested_at', null);
  if (error) throw error;
  return data.length ? data[0] : null;
}

async function restart(projectId: string, change: Json, message: string) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('projects')
    .update({ ...change, updated_at: new Date().toISOString() })
    .eq('id', projectId)
    .eq('status', 'qa_review')
    .eq('on_hold', false)
    .is('refund_requested_at', null)
    .select('id, access_token');
  if (error) throw error;
  if (!data.length) return null;
  const { error: messageError } = await supabase
    .from('messages')
    .insert({ project_id: projectId, sender_role: 'pm_agent', content: message });
  if (messageError) console.error('Unable to post an update.', messageError);
  return data[0];
}

/** The agents try the failed steps again, with the owner's note. Every write can be repeated. */
export async function retryProject(projectId: string, note: string): Promise<boolean> {
  if (!(await findStopped(projectId))) return false;
  const supabase = getSupabase();
  const tasks = await loadTasks(projectId);
  for (const task of tasks.filter((t) => t.status === 'failed')) {
    const step = task.input_artifact?.step;
    const outage = !note && Number(task.input_artifact?.outages ?? 0) > 0;
    const feedback = note || (outage ? '' : text(task.output_artifact?.qa_failure));

    // A check can't repair anything itself, so the developer goes first.
    const build = tasks.find((t) => t.input_artifact?.step === 'build');
    if (step === 'check' && feedback && build?.status === 'completed') await reopenBuild(projectId, feedback);

    const { error } = await supabase
      .from('agency_tasks')
      .update({
        status: 'pending',
        retry_count: 0,
        started_at: null,
        input_artifact: {
          ...task.input_artifact,
          outages: 0,
          not_before: null,
          ...(feedback && step !== 'check' ? { previous_qa_feedback: feedback } : {}),
        },
      })
      .eq('id', task.id)
      .eq('status', 'failed');
    if (error) throw error;
  }

  const project = await restart(
    projectId,
    { status: 'in_progress', planning_attempts: 0, planning_started_at: null },
    "We checked your page and started on it again. You don't need to do anything."
  );
  // After the answer, because a step can take minutes.
  if (project) after(() => triggerWorker(project));
  return Boolean(project);
}

/** Shows the client the page that failed only its last checks. */
export async function deliverProject(projectId: string): Promise<boolean> {
  const stopped = await findStopped(projectId);
  if (!stopped) return false;
  const supabase = getSupabase();
  const tasks = await loadTasks(projectId);
  const url = builtPage(tasks);
  // Without a failed check, an earlier attempt already saved the page and only the last step is left.
  if (url) {
    // The version of this moment: the client can accept the one before it while we save.
    await approveSite(projectId, stopped.change_rounds + 1, url);
    const { error } = await supabase
      .from('agency_tasks')
      .update({ status: 'completed' })
      .eq('project_id', projectId)
      .eq('status', 'failed');
    if (error) throw error;
  } else if (!tasks.length || tasks.some((t) => t.status !== 'completed')) return false;

  const project = await restart(
    projectId,
    { status: 'client_review', review_started_at: new Date().toISOString() },
    'We checked your page by hand, and the preview is ready.'
  );
  if (project) await notifyClient(projectId, 'preview');
  return Boolean(project);
}
