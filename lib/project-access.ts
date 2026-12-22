import { timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { OPEN_STATUSES } from '@/lib/quote';
import { RETENTION } from '@/lib/retention-settings';
import { getSupabase } from '@/lib/supabase';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAY = 60 * 60 * 24;

const cookieName = (projectId: string) => `agentcy_project_${projectId}`;

function matches(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Returns the project when the request holds its access token, otherwise null.
 * The browser that started the project sends it as a cookie; our own
 * server-to-server calls send it as a bearer token.
 */
export async function authorizeProject(req: NextRequest, projectId: unknown) {
  if (typeof projectId !== 'string' || !UUID.test(projectId)) return null;

  const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const token = bearer ?? req.cookies.get(cookieName(projectId))?.value;
  if (!token) return null;

  const { data, error } = await getSupabase()
    .from('projects')
    .select('id, status, scope_json, access_token, stripe_session_id, quoted_amount_cents, planning_started_at, preview_url, updated_at, change_rounds, review_started_at, client_email, on_hold, deposit_received_at, refund_requested_at')
    .eq('id', projectId)
    .limit(1);
  if (error) throw error;

  const project = data?.[0];
  return project?.access_token && matches(token, project.access_token) ? project : null;
}

export function grantProjectAccess(
  res: NextResponse,
  project: { id: string; access_token: string; status: string }
) {
  res.cookies.set(cookieName(project.id), project.access_token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    // Someone who hasn't ordered keeps access as long as we keep the chat.
    maxAge: (OPEN_STATUSES.includes(project.status) ? RETENTION.unpaidDays : 90) * DAY,
  });
}

export async function triggerWorker(project: { id: string; access_token: string }) {
  try {
    const res = await fetch(new URL('/api/worker/execute', process.env.NEXT_PUBLIC_SITE_URL), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${project.access_token}`,
      },
      body: JSON.stringify({ projectId: project.id }),
    });
    if (!res.ok) console.error(`Worker call failed with status ${res.status}.`);
  } catch (error) {
    console.error('Unable to reach the worker.', error);
  }
}
