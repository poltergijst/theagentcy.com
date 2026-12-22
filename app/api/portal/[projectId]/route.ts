import { NextResponse, after, type NextRequest } from 'next/server';
import { emailConfigured } from '@/lib/email';
import { loadPortal } from '@/lib/portal-data';
import { toPortalView } from '@/lib/portal-view';
import { authorizeProject, grantProjectAccess, triggerWorker } from '@/lib/project-access';
import { OPEN_STATUSES } from '@/lib/quote';
import { isStuck } from '@/lib/stuck-tasks';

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

    const rows = await loadPortal(project.id);

    // The worker calls itself after each task. When the server stopped midway that chain
    // is broken, so restart it from here. Claims keep two workers off the same task.
    const running = rows.tasks.filter((t) => t.status === 'running');
    if (
      project.status === 'in_progress' &&
      !project.on_hold &&
      (rows.tasks.length
        ? running.every((t) => isStuck(t.started_at))
        : isStuck(project.planning_started_at))
    ) {
      after(() => triggerWorker(project));
    }

    const res = NextResponse.json(
      toPortalView({ project, ...rows }),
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
