import { NextResponse, after, type NextRequest } from 'next/server';
import { askForJson } from '@/lib/agents/ask';
import { MAX_MESSAGE_LENGTH, changesBlockedUntil } from '@/lib/chat-limits';
import { alertOwner } from '@/lib/email';
import { PROMISES, refundDueAt } from '@/lib/offer';
import { canAskRefund, shownVersion } from '@/lib/portal-view';
import { authorizeProject, triggerWorker } from '@/lib/project-access';
import { agreedScope } from '@/lib/quote';
import { SITE_PROMPTS } from '@/lib/site/prompts';
import { publishLive } from '@/lib/site/live';
import { restorePreview } from '@/lib/site/restore';
import { queueRebuild, type ChangeItem } from '@/lib/site/steps';
import { readBody } from '@/lib/read-body';
import { getSupabase } from '@/lib/supabase';

export const maxDuration = 120;

type Project = NonNullable<Awaited<ReturnType<typeof authorizeProject>>>;

const refuse = (status: number, error: string, extra = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const moved = () => refuse(409, 'Your job has moved on. This page now shows the latest status.');

/** The client's answer to a preview: accept it, ask for changes, or continue a paused job. */
export async function POST(req: NextRequest) {
  try {
    const body = await readBody(req);
    const project = await authorizeProject(req, body.projectId);
    if (!project) return refuse(404, 'Project not found.');

    if (project.on_hold) return refuse(409, 'Your job is on hold, so nothing can change right now.');

    switch (body.action) {
      case 'accept':
        return await acceptSite(project, body.version);
      case 'changes':
        return await askForChanges(project, body.request);
      case 'start':
        return await startOpenRequest(project, body.requestId);
      case 'preview':
        return await checkPreview(project);
      case 'refund':
        return await askForRefund(project);
      case 'resume':
        return await resume(project);
      default:
        return refuse(400, 'Unknown action.');
    }
  } catch (error) {
    console.error('Unable to handle the review.', error);
    return refuse(500, "That didn't work, and nothing has changed. Please try again.");
  }
}

async function tell(projectId: string, content: string) {
  const { error } = await getSupabase()
    .from('messages')
    .insert({ project_id: projectId, sender_role: 'pm_agent', content });
  // The step itself counts, so a missing update must not undo it.
  if (error) console.error('Unable to post an update.', error);
}

async function acceptSite(project: Project, version: unknown) {
  const supabase = getSupabase();
  const current = shownVersion(project);
  if (current === null || version !== current) return moved();
  // The change round after this version failed. Accepting ends it, so its address and number have to match again.
  const failedRound = project.status === 'qa_review';
  const { data: saved, error: savedError } = await supabase
    .from('site_versions')
    .select('preview_url')
    .eq('project_id', project.id)
    .eq('version', current)
    .limit(1);
  if (savedError) throw savedError;
  if (failedRound && !saved.length) return moved();

  const { data: claimed, error } = await supabase
    .from('projects')
    .update({
      status: 'accepted',
      updated_at: new Date().toISOString(),
      ...(failedRound ? { change_rounds: current - 1, preview_url: saved[0].preview_url } : {}),
    })
    .eq('id', project.id)
    .eq('status', failedRound ? 'qa_review' : 'client_review')
    .eq('on_hold', false)
    .eq('change_rounds', project.change_rounds)
    .select('id');
  if (error) throw error;
  // Already accepted is fine: the record below may be missing when an earlier attempt broke off.
  if (!claimed.length && project.status !== 'accepted') return moved();

  // Never overwrites, so the first accepted version and time stay.
  const { error: recordError } = await supabase
    .from('site_acceptances')
    .upsert({ project_id: project.id, version: current }, { onConflict: 'project_id', ignoreDuplicates: true });
  if (recordError) throw recordError;
  if (claimed.length) await tell(project.id, 'You accepted the page.');
  return NextResponse.json({ status: 'accepted' });
}

function readItems(value: unknown): ChangeItem[] {
  const items = (Array.isArray(value) ? value : [])
    .filter((v) => typeof v?.text === 'string' && v.text.trim())
    .map((v) => ({ text: v.text.trim(), fits: v.fits === true, reason: typeof v.reason === 'string' ? v.reason : '' }));
  if (!items.length) throw new Error('The project manager returned no changes.');
  return items;
}

async function askForChanges(project: Project, request: unknown) {
  if (project.status !== 'client_review') return moved();
  if (typeof request !== 'string' || !request.trim()) return refuse(400, 'Write what should be different.');
  if (request.length > MAX_MESSAGE_LENGTH) {
    return refuse(400, `Please keep your list under ${MAX_MESSAGE_LENGTH} characters.`);
  }
  if (project.change_rounds >= PROMISES.changeRounds) return refuse(409, 'You have used all your change rounds.');
  const retryAt = await changesBlockedUntil(project.id);
  if (retryAt) return refuse(429, "You've sent too many lists today. Please try again tomorrow.", { retryAt });

  const answer = await askForJson(
    `${SITE_PROMPTS.checkChanges}\n\nJOB SHEET:\n${JSON.stringify(agreedScope(project.scope_json))}\n\nNOT INCLUDED:\n${JSON.stringify(PROMISES.excluded)}\n\nCLIENT REQUEST:\n${request}`
  );
  const items = readItems(answer.changes);
  const { data, error } = await getSupabase()
    .from('change_requests')
    .insert({ project_id: project.id, request: request.trim(), items })
    .select('id')
    .single();
  if (error) throw error;

  // Anything outside the job sheet goes back to the client first. That costs no round.
  if (items.some((i) => !i.fits)) return NextResponse.json({ status: 'choose' });
  return startRound(project, data.id);
}

/** The client continues with only the changes that fit. */
async function startOpenRequest(project: Project, requestId: unknown) {
  if (project.status !== 'client_review') return moved();
  if (project.change_rounds >= PROMISES.changeRounds) return refuse(409, 'You have used all your change rounds.');
  const { data, error } = await getSupabase()
    .from('change_requests')
    .select('id, items, round')
    .eq('project_id', project.id)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const latest = data[0];
  const usable = latest?.round === null || latest?.round === project.change_rounds + 1;
  if (!latest || latest.id !== requestId || !usable) return moved();
  if (!(latest.items as ChangeItem[]).some((i) => i.fits)) return refuse(400, 'None of these changes fit your job sheet.');
  return startRound(project, latest.id);
}

/** Every write can be repeated, so a client can simply try again when one of them fails. */
async function startRound(project: Project, requestId: string) {
  const supabase = getSupabase();
  const round = project.change_rounds + 1;

  // Each round belongs to one request. With two at once, or after a start that broke off, the first one wins.
  const { error: roundError } = await supabase
    .from('change_requests')
    .update({ round })
    .eq('id', requestId)
    .is('round', null);
  const earlierListWins = roundError?.code === '23505';
  if (roundError && !earlierListWins) throw roundError;

  await queueRebuild(project.id);

  const { data: started, error } = await supabase
    .from('projects')
    .update({ status: 'in_progress', change_rounds: round, updated_at: new Date().toISOString() })
    .eq('id', project.id)
    .eq('status', 'client_review')
    .eq('change_rounds', project.change_rounds)
    .select('id');
  if (error) throw error;
  if (!started.length) return moved();

  await tell(
    project.id,
    earlierListWins
      ? 'We started on the list you sent first. Your newer list is not part of this round.'
      : 'We received your changes and started on them.'
  );
  after(() => triggerWorker(project));
  return NextResponse.json({ status: 'started' });
}

/** The portal asks this once when it shows a preview. */
async function checkPreview(project: Project) {
  const version = shownVersion(project);
  if (version === null || !project.preview_url) return moved();
  // A paid page belongs at its fixed address. This also finishes a publication that failed right after the payment.
  const restored =
    project.status === 'completed' ? await publishLive(project.id) : await restorePreview(project.id, version, project.preview_url);
  return NextResponse.json({ status: restored ? 'restored' : 'ok' });
}

/** The first preview took too long. The work stops, and the owner pays the deposit back. */
async function askForRefund(project: Project) {
  if (project.refund_requested_at) return NextResponse.json({ status: 'asked' });
  if (!canAskRefund(project)) return moved();
  const now = new Date().toISOString();
  const { data, error } = await getSupabase()
    .from('projects')
    .update({ status: 'qa_review', refund_requested_at: now, updated_at: now })
    .eq('id', project.id)
    .eq('status', project.status)
    .eq('on_hold', false)
    .is('refund_requested_at', null)
    .select('id');
  if (error) throw error;
  if (!data.length) return moved();

  await tell(project.id, 'You asked for a full refund. We stopped the work.');
  await alertOwner(
    `refund-asked/${project.id}`,
    'A client asks for a full refund',
    `There was no first preview within ${PROMISES.refundAfterWorkingDays} working days, so the client may have the whole deposit back. The work has stopped. Send the refund by ${refundDueAt(now).slice(0, 10)}.`,
    project.id
  );
  return NextResponse.json({ status: 'asked' });
}

async function resume(project: Project) {
  const { error } = await getSupabase()
    .from('projects')
    .update({ review_started_at: new Date().toISOString() })
    .eq('id', project.id)
    .eq('status', 'client_review');
  if (error) throw error;
  return NextResponse.json({ status: 'resumed' });
}
