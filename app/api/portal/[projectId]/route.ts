import { NextResponse, after, type NextRequest } from 'next/server';
import { emailConfigured } from '@/lib/email';
import { toPortalView } from '@/lib/portal-view';
import { authorizeProject, grantProjectAccess, triggerWorker } from '@/lib/project-access';
import { OPEN_STATUSES } from '@/lib/quote';
import { isStuck } from '@/lib/stuck-tasks';
import { getSupabase } from '@/lib/supabase';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  try {
    const project = await authorizeProject(req, projectId);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.', byEmail: emailConfigured() }, { status: 404 });
    }

    const supabase = getSupabase();
    const [tasks, messages, payments, requests, acceptances] = await Promise.all([
      supabase
        .from('agency_tasks')
        .select('id, title, status, input_artifact, output_artifact, started_at')
        .eq('project_id', project.id)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
      // Only our own updates. The sales chat has its own page.
      supabase
        .from('messages')
        .select('id, content, created_at')
        .eq('project_id', project.id)
        .eq('sender_role', 'pm_agent')
        .order('created_at', { ascending: true }),
      supabase
        .from('payment_events')
        .select('outcome, session_id, created_at')
        .eq('project_id', project.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('change_requests')
        .select('id, request, items, round, created_at')
        .eq('project_id', project.id)
        .order('created_at', { ascending: true }),
      supabase.from('site_acceptances').select('accepted_at').eq('project_id', project.id).limit(1),
    ]);
    if (tasks.error) throw tasks.error;
    if (messages.error) throw messages.error;
    if (payments.error) throw payments.error;
    if (requests.error) throw requests.error;
    if (acceptances.error) throw acceptances.error;

    // The worker calls itself after each task. When the server stopped midway that chain
    // is broken, so restart it from here. Claims keep two workers off the same task.
    const running = tasks.data.filter((t) => t.status === 'running');
    if (
      project.status === 'in_progress' &&
      !project.on_hold &&
      (tasks.data.length
        ? running.every((t) => isStuck(t.started_at))
        : isStuck(project.planning_started_at))
    ) {
      after(() => triggerWorker(project));
    }

    const res = NextResponse.json(
      toPortalView({
        project,
        tasks: tasks.data,
        messages: messages.data,
        requests: requests.data,
        acceptedAt: acceptances.data[0]?.accepted_at ?? null,
        payments: payments.data,
      }),
      { headers: { 'Cache-Control': 'no-store' } }
    );
    // An order gives longer access than a chat.
    if (!OPEN_STATUSES.includes(project.status)) grantProjectAccess(res, project);
    return res;
  } catch (error) {
    console.error('Unable to load the portal.', error);
    return NextResponse.json({ error: 'Unable to load project data.' }, { status: 500 });
  }
}
