import { askForJson } from '@/lib/agents/ask';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { alertOwner } from '@/lib/email';
import { SITE_STEPS } from '@/lib/site/steps';
import { isStuck } from '@/lib/stuck-tasks';
import { getSupabase } from '@/lib/supabase';

const MAX_ATTEMPTS = 3;

type Ticket = { agent: string; title: string; acceptance_criteria?: unknown };

function isTicket(value: unknown): value is Ticket {
  const ticket = value as Ticket | null;
  return typeof ticket?.agent === 'string' && typeof ticket.title === 'string';
}

async function writeBacklog(scope: unknown) {
  const backlog = await askForJson(
    `${AGENT_PROMPTS.PRODUCT_OWNER}\n\nAPPROVED SCOPE:\n${JSON.stringify(scope)}`
  );
  const tickets = backlog.tickets;
  if (!Array.isArray(tickets) || !tickets.length || !tickets.every(isTicket)) {
    throw new Error('The Product Owner returned no usable tickets.');
  }
  return tickets.map((ticket) => ({
    assigned_agent: ticket.agent,
    title: ticket.title,
    input_artifact: {
      acceptance_criteria: ticket.acceptance_criteria,
      prd: typeof backlog.prd_markdown === 'string' ? backlog.prd_markdown : '',
    },
  }));
}

/**
 * Turns the paid scope into tasks. Runs in the worker, so that
 * the payment webhook can answer Stripe right away.
 * Returns whether the worker should be called again.
 */
export async function planProject(projectId: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data: project, error } = await supabase
    .from('projects')
    .select('service_track, scope_json, planning_started_at, planning_attempts')
    .eq('id', projectId)
    .single();
  if (error) throw error;
  if (!isStuck(project.planning_started_at)) return false; // Another worker is planning.

  if (project.planning_attempts >= MAX_ATTEMPTS) {
    const { data: moved, error: moveError } = await supabase
      .from('projects')
      .update({ status: 'qa_review', updated_at: new Date().toISOString() })
      .eq('id', projectId)
      .eq('status', 'in_progress')
      .select('id');
    if (moveError) throw moveError;
    if (moved.length) {
      const { error: messageError } = await supabase.from('messages').insert({
        project_id: projectId,
        sender_role: 'pm_agent',
        content: "We couldn't plan your page automatically. It needs a manual check before work can start.",
      });
      if (messageError) console.error('Unable to post an update.', messageError);
      await alertOwner(
        `stopped/${projectId}/plan`,
        'A page needs a manual check',
        `The client paid, but planning the page failed ${MAX_ATTEMPTS} times.`,
        projectId
      );
    }
    return false;
  }

  // Claim the planning. The attempt number only matches for one worker.
  const { data: claimed, error: claimError } = await supabase
    .from('projects')
    .update({
      planning_started_at: new Date().toISOString(),
      planning_attempts: project.planning_attempts + 1,
    })
    .eq('id', projectId)
    .eq('planning_attempts', project.planning_attempts)
    .select('id');
  if (claimError) throw claimError;
  if (!claimed.length) return false;

  try {
    // A landing page always takes the same steps, so it needs no Product Owner.
    const tasks =
      project.service_track === 'landing_page'
        ? SITE_STEPS.map(({ step, agent, title }) => ({
            assigned_agent: agent,
            title,
            input_artifact: { step },
          }))
        : await writeBacklog(project.scope_json);

    const { error: insertError } = await supabase.from('agency_tasks').insert(
      tasks.map((task, position) => ({
        ...task,
        project_id: projectId,
        position,
        status: 'pending',
      }))
    );
    if (insertError) throw insertError;
  } catch (planError) {
    console.error(`Planning project ${projectId} failed.`, planError);
    const { error: releaseError } = await supabase
      .from('projects')
      .update({ planning_started_at: null })
      .eq('id', projectId);
    if (releaseError) throw releaseError;
  }
  return true;
}
