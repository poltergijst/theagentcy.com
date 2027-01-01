import { NextResponse, type NextRequest } from 'next/server';
import { endProject } from '@/lib/end-project';
import { setHold } from '@/lib/hold';
import { CURRENCY, PROMISES, depositCents, refundDueAt } from '@/lib/offer';
import { deleteJob, exportJob, findJobs, type DeleteResult } from '@/lib/person-data';
import { OPEN_STATUSES } from '@/lib/quote';
import { isProjectId } from '@/lib/project-id';
import { refundDeposit } from '@/lib/refunds';
import { loadPortal } from '@/lib/portal-data';
import { toPortalView, type PortalView } from '@/lib/portal-view';
import { hasSecret } from '@/lib/server-secret';
import { takeOffline } from '@/lib/site/offline';
import { builtPage, deliverProject, loadTasks, retryProject, stopReason } from '@/lib/stopped-project';
import { readBody } from '@/lib/read-body';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';
import { addWorkingDays } from '@/lib/working-days';

export const maxDuration = 120;

/** What the owner sees about one job. */
export type OwnerView = {
  /** The job as the client sees it. */
  sheet: PortalView;
  client: { name: string; email: string };
  title: string;
  status: string;
  onHold: boolean;
  ended: boolean;
  /** The facts to check when the client asks for a refund. */
  depositReceivedAt: string | null;
  refundAskedAt: string | null;
  refundDueAt: string | null;
  hadPreview: boolean;
  /** From this moment the client may ask for a refund, as long as there is no preview. */
  refundFrom: string | null;
  reason: string;
  pageUrl: string | null;
  canRetry: boolean;
  canDeliver: boolean;
  canRefund: boolean;
  depositCents: number;
  currency: string;
};

const NOT_STOPPED = 'This only works for a stopped job that is not on hold and has no request for a refund.';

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
 * { action: 'show' | 'end' | 'hold' | 'release' | 'deliver', projectId }
 * { action: 'retry', projectId, note }              the agents try again, with this note
 * { action: 'refund', projectId, amountCents }      pays the whole deposit back
 */
export async function POST(req: NextRequest) {
  if (!hasSecret(req, 'OWNER_SECRET')) return refuse(404, 'Not found.');
  const { action, projectId, text, note, amountCents } = await readBody(req);

  try {
    if (action === 'find') {
      if (typeof text !== 'string' || text.trim().length < 3) return refuse(400, 'Give at least 3 characters to look for.');
      return answer({ projectIds: await findJobs(text.trim()) });
    }
    if (!isProjectId(projectId)) return refuse(400, 'Give the full projectId.');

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
      case 'show':
        return await show(projectId);
      case 'hold':
        return (await setHold(projectId, true, 'Your job is on hold for now.')) ? answer({ status: 'on_hold' }) : refuse(...REFUSED.not_found);
      case 'release':
        return (await setHold(projectId, false, 'Your job is no longer on hold.')) ? answer({ status: 'released' }) : refuse(...REFUSED.not_found);
      case 'retry':
        return (await retryProject(projectId, typeof note === 'string' ? note.trim().slice(0, 4000) : ''))
          ? answer({ status: 'retrying' })
          : refuse(409, NOT_STOPPED);
      case 'deliver':
        return (await deliverProject(projectId)) ? answer({ status: 'delivered' }) : refuse(409, `${NOT_STOPPED} There must also be a built page.`);
      case 'refund':
        return await refund(projectId, amountCents);
      default:
        return refuse(400, 'Unknown action.');
    }
  } catch (error) {
    console.error('The owner action failed.', error);
    return refuse(500, 'That did not work. It is safe to try again.');
  }
}

async function load(projectId: string) {
  const { data, error } = await getSupabase()
    .from('projects')
    .select('id, status, scope_json, quoted_amount_cents, stripe_session_id, on_hold, ended_at, preview_url, refund_requested_at, deposit_received_at, review_started_at, change_rounds, client_email')
    .eq('id', projectId);
  if (error) throw error;
  return data[0] ?? null;
}

async function show(projectId: string) {
  const project = await load(projectId);
  if (!project) return refuse(...REFUSED.not_found);
  const [tasks, rows] = await Promise.all([loadTasks(projectId), loadPortal(projectId)]);
  const stopped = project.status === 'qa_review';
  const page = stopped ? builtPage(tasks) : null;
  const paid = !OPEN_STATUSES.includes(project.status) && !project.ended_at;
  const view: OwnerView = {
    sheet: toPortalView({ project, ...rows }),
    client: { name: rows.order?.buyer?.name ?? '', email: project.client_email || rows.order?.buyer?.email || '' },
    title: String(project.scope_json?.project_title || 'Landing page'),
    status: project.status,
    onHold: project.on_hold,
    ended: Boolean(project.ended_at),
    depositReceivedAt: project.deposit_received_at,
    refundAskedAt: project.refund_requested_at,
    refundDueAt: project.refund_requested_at && refundDueAt(project.refund_requested_at),
    hadPreview: Boolean(project.review_started_at),
    refundFrom:
      paid && project.deposit_received_at && !project.review_started_at && PROMISES.refundAfterWorkingDays !== null
        ? addWorkingDays(project.deposit_received_at, PROMISES.refundAfterWorkingDays).toISOString()
        : null,
    reason: stopped ? stopReason(tasks) : '',
    pageUrl: project.status === 'ended' ? null : page ?? project.preview_url,
    canRetry: stopped && !project.on_hold && !project.refund_requested_at,
    canDeliver: Boolean(page) && !project.on_hold && !project.refund_requested_at,
    canRefund: paid && !project.on_hold,
    depositCents: depositCents(project.quoted_amount_cents ?? 0),
    currency: CURRENCY,
  };
  return answer(view);
}

async function refund(projectId: string, amountCents: unknown) {
  const project = await load(projectId);
  if (!project) return refuse(...REFUSED.not_found);
  if (OPEN_STATUSES.includes(project.status) || project.ended_at || !project.stripe_session_id) {
    return refuse(409, 'This job has no deposit to refund.');
  }
  // While a bank handles a dispute, a refund could pay the client twice.
  if (project.on_hold) return refuse(409, 'This job is on hold. Release it first, and never refund a payment that is still disputed.');
  if (amountCents !== depositCents(project.quoted_amount_cents ?? 0)) return refuse(400, 'Confirm the exact amount of the deposit.');
  try {
    await refundDeposit(getStripe(), project.stripe_session_id, projectId);
  } catch (error) {
    // Stripe can ask a person to approve each refund of a key. Its report of the refund then ends the job.
    if ((error as { code?: string }).code !== 'approval_required') throw error;
    return refuse(409, 'Stripe wants you to approve this refund first. Approve it in your Stripe dashboard. The job ends when Stripe reports the refund. Until then the work goes on, unless you put the job on hold.');
  }
  return answer({ status: 'refunded' });
}

async function end(projectId: string) {
  const { data, error } = await getSupabase().from('projects').select('status').eq('id', projectId);
  if (error) throw error;
  if (!data.length) return refuse(...REFUSED.not_found);
  if (OPEN_STATUSES.includes(data[0].status)) return refuse(409, 'This job was never paid, so there is nothing to end.');
  const ended = await endProject(projectId, 'This job has ended.');
  await takeOffline(projectId);
  return answer({ status: ended ? 'ended' : 'already_ended' });
}
