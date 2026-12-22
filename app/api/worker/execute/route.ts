import { NextResponse, after, type NextRequest } from 'next/server';
import { askForJson } from '@/lib/agents/ask';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { alertOwner } from '@/lib/email';
import { notifyClient } from '@/lib/notify';
import { planProject } from '@/lib/plan-project';
import { authorizeProject, triggerWorker } from '@/lib/project-access';
import { agreedScope } from '@/lib/quote';
import { isSiteStep, reopenBuild, runSiteStep } from '@/lib/site/steps';
import { loadTasks, stopReason } from '@/lib/stopped-project';
import { readBody } from '@/lib/read-body';
import { getSupabase } from '@/lib/supabase';
import { MAX_RETRIES, releaseStuckTasks } from '@/lib/stuck-tasks';

export const maxDuration = 300;

// Waits after a supplier such as Gemini or Netlify fails. That says nothing about the work, so it costs no retry.
const OUTAGE_WAITS_S = [15, 30, 60, 90, 90, 90, 90, 90, 90, 90];

const PROMPTS: Record<string, string> = {
  architect: AGENT_PROMPTS.TECH_ARCHITECT,
  dev: AGENT_PROMPTS.FULLSTACK_DEV,
  copywriter: AGENT_PROMPTS.GROWTH_STRATEGIST,
  growth: AGENT_PROMPTS.GROWTH_STRATEGIST,
};

export async function POST(req: NextRequest) {
  try {
    const { projectId } = await readBody(req);
    const project = await authorizeProject(req, projectId);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    if (project.status !== 'in_progress' || project.on_hold) {
      return NextResponse.json({ status: 'idle', message: 'This project has no work in progress.' });
    }

    const supabase = getSupabase();
    const { data: anyTask, error: anyTaskError } = await supabase
      .from('agency_tasks')
      .select('id')
      .eq('project_id', project.id)
      .limit(1);
    if (anyTaskError) throw anyTaskError;
    if (!anyTask.length) {
      if (await planProject(project.id)) after(() => triggerWorker(project));
      return NextResponse.json({ status: 'planning' });
    }

    await releaseStuckTasks(project.id);

    const { data: open, error: openError } = await supabase
      .from('agency_tasks')
      .select('*')
      .eq('project_id', project.id)
      .neq('status', 'completed')
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });
    if (openError) throw openError;

    // Site steps build on each other, so only the first open one may run.
    const inOrder = open.some((t) => isSiteStep(t.input_artifact?.step));
    const candidates = inOrder ? open.slice(0, 1) : open;
    const next = candidates.find((t) => t.status === 'pending');
    if (!next) {
      await finishProject(project.id, inOrder && open[0].status === 'failed');
      return NextResponse.json({ status: 'idle', message: 'No task can start now.' });
    }

    const waitUntil = next.input_artifact?.not_before;
    if (typeof waitUntil === 'string' && Date.parse(waitUntil) > Date.now()) {
      return NextResponse.json({ status: 'waiting', message: 'A supplier failed. This task starts again soon.' });
    }

    // Claim the task. The status filter means only one worker can win it.
    const { data: claimed, error: claimError } = await supabase
      .from('agency_tasks')
      .update({ status: 'running', started_at: new Date().toISOString() })
      .eq('id', next.id)
      .eq('status', 'pending')
      .select();
    if (claimError) throw claimError;
    if (!claimed.length) {
      return NextResponse.json({ status: 'busy', message: 'Another worker took this task.' });
    }

    const task = claimed[0];
    const { waitSeconds, ...result } = await runTask(task, agreedScope(project.scope_json));
    const { error: saveError } = await supabase
      .from('agency_tasks')
      .update(result)
      .eq('id', task.id)
      // Skip the save when this run took so long that the task was given to another worker.
      .eq('status', 'running')
      .eq('started_at', task.started_at);
    if (saveError) throw saveError;

    // Always continue: the next call starts the next task, or closes the project.
    after(async () => {
      if (waitSeconds) await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000 + 500));
      await triggerWorker(project);
    });

    return NextResponse.json({ status: result.status, taskId: task.id, title: task.title });
  } catch (error) {
    console.error('Worker failed.', error);
    return NextResponse.json({ error: 'The agent step failed.' }, { status: 500 });
  }
}

type Task = {
  id: string;
  project_id: string;
  title: string;
  assigned_agent: string;
  retry_count: number;
  input_artifact: Record<string, unknown> | null;
};

type TaskUpdate = {
  status: string;
  retry_count?: number;
  input_artifact?: Record<string, unknown>;
  output_artifact?: Record<string, unknown>;
  /** Not saved: how long to wait before the worker continues. */
  waitSeconds?: number;
};

/** Runs the specialist and the QA gate, and returns the update to save on the task. */
async function runTask(task: Task, scope: Record<string, unknown>): Promise<TaskUpdate> {
  let deliverable: Record<string, unknown> = {};

  try {
    const step = task.input_artifact?.step;
    if (isSiteStep(step)) {
      const { passed, feedback: note, output, rebuild } = await runSiteStep(
        task.project_id,
        step,
        scope,
        task.input_artifact?.previous_qa_feedback
      );
      if (passed) return { status: 'completed', output_artifact: { ...output, qa_signoff: note } };
      if (rebuild && task.retry_count < MAX_RETRIES) await reopenBuild(task.project_id, note);
      return retryOrFail(task, output, note);
    }

    deliverable = await askForJson(
      `${PROMPTS[task.assigned_agent] ?? AGENT_PROMPTS.FULLSTACK_DEV}\n\nTICKET: ${task.title}\nCONTEXT & ACCEPTANCE CRITERIA:\n${JSON.stringify(task.input_artifact)}`
    );
    const verdict = await askForJson(
      `${AGENT_PROMPTS.QA_AUDITOR}\n\nACCEPTANCE CRITERIA:\n${JSON.stringify(
        task.input_artifact?.acceptance_criteria ?? []
      )}\n\nAGENT OUTPUT:\n${JSON.stringify(deliverable)}`
    );

    if (verdict.passed === true) {
      return {
        status: 'completed',
        output_artifact: { ...deliverable, qa_signoff: verdict.feedback },
      };
    }
    return retryOrFail(task, deliverable, String(verdict.feedback ?? 'QA rejected the work without feedback.'));
  } catch (error) {
    console.error(`Task ${task.id} failed.`, error);
    return waitOrFail(task, deliverable);
  }
}

/** Tries the same task again later. Keeps the feedback, because the agent still has to act on it. */
function waitOrFail(task: Task, deliverable: Record<string, unknown>): TaskUpdate {
  const outages = Number(task.input_artifact?.outages ?? 0);
  if (outages >= OUTAGE_WAITS_S.length) {
    return { status: 'failed', output_artifact: { ...deliverable, qa_failure: 'A supplier kept failing.' } };
  }
  const waitSeconds = OUTAGE_WAITS_S[outages];
  return {
    status: 'pending',
    input_artifact: {
      ...task.input_artifact,
      outages: outages + 1,
      not_before: new Date(Date.now() + waitSeconds * 1000).toISOString(),
    },
    waitSeconds,
  };
}

function retryOrFail(task: Task, deliverable: Record<string, unknown>, feedback: string): TaskUpdate {
  if (task.retry_count < MAX_RETRIES) {
    return {
      status: 'pending',
      retry_count: task.retry_count + 1,
      input_artifact: { ...task.input_artifact, outages: 0, previous_qa_feedback: feedback },
    };
  }
  return { status: 'failed', output_artifact: { ...deliverable, qa_failure: feedback } };
}

/** Closes the project once every task has ended, or when a failed step blocks the rest. Failed work goes to qa_review, never to the client as passed. */
async function finishProject(projectId: string, blocked = false) {
  const supabase = getSupabase();
  const { data: tasks, error } = await supabase
    .from('agency_tasks')
    .select('status')
    .eq('project_id', projectId);
  if (error) throw error;
  const busy = tasks.some((t) => t.status === 'running' || (t.status === 'pending' && !blocked));
  if (!tasks.length || busy) return;

  const failed = tasks.filter((t) => t.status === 'failed').length;
  const now = new Date().toISOString();
  const { data: moved, error: moveError } = await supabase
    .from('projects')
    .update({
      status: failed ? 'qa_review' : 'client_review',
      updated_at: now,
      ...(failed ? {} : { review_started_at: now }),
    })
    .eq('id', projectId)
    .eq('status', 'in_progress')
    .select('id, change_rounds');
  if (moveError) throw moveError;
  if (!moved.length) return; // Another worker already closed it.

  const { error: messageError } = await supabase.from('messages').insert({
    project_id: projectId,
    sender_role: 'pm_agent',
    content: failed
      ? moved[0].change_rounds
        ? "We couldn't finish your changes automatically, so they need a manual check. Your earlier preview is still here."
        : 'Your page needs a manual check before we can show it to you.'
      : moved[0].change_rounds
        ? 'The new preview is ready.'
        : 'The first preview is ready.',
  });
  // The job has moved on already, so nothing would send the email below on a second try.
  if (messageError) console.error('Unable to post an update.', messageError);

  if (failed) {
    await alertOwner(
      `stopped/${projectId}/${moved[0].change_rounds}`,
      'A page needs a manual check',
      `The agents could not finish this page. The client sees that it needs a manual check.\n\n${stopReason(await loadTasks(projectId))}`,
      projectId
    );
  } else await notifyClient(projectId, 'preview');
}
