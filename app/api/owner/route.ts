import { NextResponse, type NextRequest } from 'next/server';
import { endProject } from '@/lib/end-project';
import { deleteJob, exportJob, findJobs, type DeleteResult } from '@/lib/person-data';
import { OPEN_STATUSES } from '@/lib/quote';
import { hasSecret } from '@/lib/server-secret';
import { getSupabase } from '@/lib/supabase';

export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
const answer = (body: object) => NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });

const REFUSED: Record<Exclude<DeleteResult, 'deleted'>, [number, string]> = {
  not_found: [404, 'There is no such job, or it was already deleted.'],
  on_hold: [409, 'This job is on hold. Release it first.'],
  payment_open: [409, 'A payment for this job is on its way or needs a check. Handle that first.'],
  not_ended: [409, 'This paid job has not ended. End it first.'],
  just_ended: [409, 'This job ended only just now, and its last step may still be running. Try again in 10 minutes.'],
  still_hosted: [409, 'The page of this job is still hosted. Wait until its hosting ends.'],
  changed: [409, 'This job changed just now, so it was not deleted. Try again.'],
};

/**
 * What only the owner may do, with OWNER_SECRET as a bearer token. The body is JSON:
 * { action: 'find', text }                          jobs that mention an email address or name
 * { action: 'export' | 'delete', projectId }        one person's data. Check first who is asking.
 * { action: 'end' | 'hold' | 'release', projectId }
 */
export async function POST(req: NextRequest) {
  if (!hasSecret(req, 'OWNER_SECRET')) return refuse(404, 'Not found.');
  const { action, projectId, text } = await req.json().catch(() => ({}));

  try {
    if (action === 'find') {
      if (typeof text !== 'string' || text.trim().length < 3) return refuse(400, 'Give at least 3 characters to look for.');
      return answer({ projectIds: await findJobs(text.trim()) });
    }
    if (typeof projectId !== 'string' || !UUID.test(projectId)) return refuse(400, 'Give the full projectId.');

    switch (action) {
      case 'export': {
        const data = await exportJob(projectId);
        return data ? answer(data) : refuse(404, 'We keep nothing about this job.');
      }
      case 'delete': {
        const result = await deleteJob(projectId);
        return result === 'deleted' ? answer({ status: result }) : refuse(...REFUSED[result]);
      }
      case 'end':
        return await end(projectId);
      case 'hold':
      case 'release': {
        const { data, error } = await getSupabase()
          .from('projects')
          .update({ on_hold: action === 'hold' })
          .eq('id', projectId)
          .select('id');
        if (error) throw error;
        return data.length ? answer({ status: action === 'hold' ? 'on_hold' : 'released' }) : refuse(...REFUSED.not_found);
      }
      default:
        return refuse(400, 'Unknown action.');
    }
  } catch (error) {
    console.error('The owner action failed.', error);
    return refuse(500, 'That did not work. It is safe to try again.');
  }
}

async function end(projectId: string) {
  const { data, error } = await getSupabase().from('projects').select('status').eq('id', projectId);
  if (error) throw error;
  if (!data.length) return refuse(...REFUSED.not_found);
  if (OPEN_STATUSES.includes(data[0].status)) return refuse(409, 'This job was never paid, so there is nothing to end.');
  const ended = await endProject(projectId, 'This job has ended.');
  return answer({ status: ended ? 'ended' : 'already_ended' });
}
