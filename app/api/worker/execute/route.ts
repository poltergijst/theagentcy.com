import { NextResponse, after, type NextRequest } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { AGENT_MODEL } from '@/lib/agents/model';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { planProject } from '@/lib/plan-project';
import { authorizeProject, triggerWorker } from '@/lib/project-access';
import { getSupabase } from '@/lib/supabase';
import { MAX_RETRIES, releaseStuckTasks } from '@/lib/stuck-tasks';

export const maxDuration = 300;

const PROMPTS: Record<string, string> = {
  architect: AGENT_PROMPTS.TECH_ARCHITECT,
  dev: AGENT_PROMPTS.FULLSTACK_DEV,
  copywriter: AGENT_PROMPTS.GROWTH_STRATEGIST,
  growth: AGENT_PROMPTS.GROWTH_STRATEGIST,
};

export async function POST(req: NextRequest) {
  try {
    const { projectId } = await req.json().catch(() => ({}));
    const project = await authorizeProject(req, projectId);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    if (project.status !== 'in_progress') {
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

    const { data: pending, error: pendingError } = await supabase
      .from('agency_tasks')
      .select('*')
      .eq('project_id', project.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1);
    if (pendingError) throw pendingError;

    if (!pending.length) {
      await finishProject(project.id);
      return NextResponse.json({ status: 'idle', message: 'No pending tasks remaining.' });
    }

    // Claim the task. The status filter means only one worker can win it.
    const { data: claimed, error: claimError } = await supabase
      .from('agency_tasks')
      .update({ status: 'running', started_at: new Date().toISOString() })
      .eq('id', pending[0].id)
      .eq('status', 'pending')
      .select();
    if (claimError) throw claimError;
    if (!claimed.length) {
      return NextResponse.json({ status: 'busy', message: 'Another worker took this task.' });
    }

    const task = claimed[0];
    const result = await runTask(task);
    const { error: saveError } = await supabase
      .from('agency_tasks')
      .update(result)
      .eq('id', task.id)
      // Skip the save when this run took so long that the task was given to another worker.
      .eq('status', 'running')
      .eq('started_at', task.started_at);
    if (saveError) throw saveError;

    // Always continue, so that one failed task does not stop the others.
    after(() => triggerWorker(project));

    return NextResponse.json({ status: result.status, taskId: task.id, title: task.title });
  } catch (error) {
    console.error('Worker failed.', error);
    return NextResponse.json({ error: 'The agent step failed.' }, { status: 500 });
  }
}

type Task = {
  id: string;
  title: string;
  assigned_agent: string;
  retry_count: number;
  input_artifact: Record<string, unknown> | null;
};

/** Runs the specialist and the QA gate, and returns the update to save on the task. */
async function runTask(task: Task) {
  let deliverable: Record<string, unknown> = {};
  let feedback: string;

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const ask = async (contents: string) => {
      const res = await ai.models.generateContent({
        model: AGENT_MODEL,
        contents,
        config: { responseMimeType: 'application/json' },
      });
      if (!res.text) throw new Error('The agent returned an empty response.');
      return JSON.parse(res.text);
    };

    deliverable = await ask(
      `${PROMPTS[task.assigned_agent] ?? AGENT_PROMPTS.FULLSTACK_DEV}\n\nTICKET: ${task.title}\nCONTEXT & ACCEPTANCE CRITERIA:\n${JSON.stringify(task.input_artifact)}`
    );
    const verdict = await ask(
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
    feedback = String(verdict.feedback ?? 'QA rejected the work without feedback.');
  } catch (error) {
    console.error(`Task ${task.id} failed.`, error);
    feedback = 'The agent could not finish this task.';
  }

  if (task.retry_count < MAX_RETRIES) {
    return {
      status: 'pending',
      retry_count: task.retry_count + 1,
      input_artifact: { ...task.input_artifact, previous_qa_feedback: feedback },
    };
  }
  return { status: 'failed', output_artifact: { ...deliverable, qa_failure: feedback } };
}

/** Closes the project once every task has ended. Failed work goes to qa_review, never to the client as passed. */
async function finishProject(projectId: string) {
  const supabase = getSupabase();
  const { data: tasks, error } = await supabase
    .from('agency_tasks')
    .select('status')
    .eq('project_id', projectId);
  if (error) throw error;
  if (!tasks.length || tasks.some((t) => t.status === 'pending' || t.status === 'running')) return;

  const failed = tasks.filter((t) => t.status === 'failed').length;
  const { data: moved, error: moveError } = await supabase
    .from('projects')
    .update({
      status: failed ? 'qa_review' : 'client_review',
      updated_at: new Date().toISOString(),
    })
    .eq('id', projectId)
    .eq('status', 'in_progress')
    .select('id');
  if (moveError) throw moveError;
  if (!moved.length) return; // Another worker already closed it.

  const { error: messageError } = await supabase.from('messages').insert({
    project_id: projectId,
    sender_role: 'pm_agent',
    content: failed
      ? `${tasks.length - failed} of ${tasks.length} tickets passed automated QA. The rest did not pass and need a manual check before we hand over your project.`
      : 'All sprint tickets have passed automated QA! Your deliverables are ready for review right here in your portal.',
  });
  if (messageError) throw messageError;
}
