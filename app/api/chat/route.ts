import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { askForJson } from '@/lib/agents/ask';
import { generate } from '@/lib/agents/generate';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { MAX_MESSAGE_LENGTH, chatBlockedUntil } from '@/lib/chat-limits';
import { PROMISES, SERVICES, isAvailable } from '@/lib/offer';
import { authorizeProject, grantProjectAccess } from '@/lib/project-access';
import { SITE_PROMPTS } from '@/lib/site/prompts';
import { OPEN_STATUSES, agreedScope, closeQuote, languageCode, texts, toSheet } from '@/lib/quote';
import { readBody } from '@/lib/read-body';
import { brokenLinks } from '@/lib/site/client-links';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';

type Scope = Record<string, unknown>;

/** Someone is waiting for the answer, so the backup model takes over soon. */
const CHAT_TIMES = { patience: 15_000, backup: 30_000, hurry: true };

const refuse = (status: number, error: string, extra = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const alreadyStarted = () =>
  refuse(409, 'You already used the payment link for this job. Follow it on your job page.', { started: true });

const onHold = () => refuse(409, 'Your job is on hold, so nothing can change right now.');

/** Returns the conversation, so that a client can continue after leaving the page. */
export async function GET(req: NextRequest) {
  try {
    const project = await authorizeProject(req, req.nextUrl.searchParams.get('projectId'));
    if (!project) return refuse(404, 'Project not found.');

    const { data, error } = await getSupabase()
      .from('messages')
      .select('sender_role, content')
      .eq('project_id', project.id)
      .in('sender_role', ['client', 'sales_agent'])
      .order('created_at', { ascending: true });
    if (error) throw error;

    return NextResponse.json(
      {
        started: !OPEN_STATUSES.includes(project.status),
        messages: data.map((m) => ({ role: m.sender_role, content: m.content })),
        sheet: toSheet(project.scope_json, project.status, project.quoted_amount_cents),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Unable to load the chat.', error);
    return refuse(500, 'Unable to load your conversation.');
  }
}

export async function POST(req: NextRequest) {
  try {
    return await handleChat(req);
  } catch (error) {
    console.error('Chat request failed.', error);
    return refuse(500, "The sales agent isn't responding.");
  }
}

/** Splits the agent's answer into the reply for the client and the job sheet. */
function readAnswer(answer: string): { reply: string; scope: Scope | null } {
  const [reply, block] = answer.split('<SCOPE_UPDATE>');
  let scope: Scope | null = null;
  if (block) {
    try {
      const parsed: unknown = JSON.parse(block.split('</SCOPE_UPDATE>')[0]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) scope = parsed as Scope;
    } catch {
      // The reply is still useful. The next answer brings a new sheet.
      // The error itself quotes the text of the chat, which doesn't belong in a log.
      console.error('The sales agent returned an unreadable job sheet.');
    }
  }
  return { reply: reply.trim(), scope };
}

const KEPT = 'Your job sheet changed while I was answering, so I left it as it is. Tell me if something still has to change.';
const MAX_DELIVERABLES = 12;

/** Keeps only what one landing page can have. A client can talk the sales agent into more. */
async function checkDeliverables(wanted: string[]): Promise<{ fits: string[]; left: string[] }> {
  const items = wanted.slice(0, MAX_DELIVERABLES).map((text) => text.slice(0, 200));
  if (!items.length) return { fits: [], left: [] };
  const answer = await askForJson(
    `${SITE_PROMPTS.checkScope}\n\nNOT INCLUDED:\n${JSON.stringify(PROMISES.excluded)}\n\nITEMS:\n${items.map((text, i) => `${i + 1}. ${text}`).join('\n')}`,
    CHAT_TIMES
  );
  const allowed = new Set(Array.isArray(answer.fits) ? answer.fits : []);
  return { fits: items.filter((_, i) => allowed.has(i + 1)), left: items.filter((_, i) => !allowed.has(i + 1)) };
}

async function handleChat(req: NextRequest) {
  const { projectId, message } = await readBody(req);

  if (typeof message !== 'string' || !message.trim()) return refuse(400, 'message is required');
  if (message.length > MAX_MESSAGE_LENGTH) {
    return refuse(400, `Please keep a message under ${MAX_MESSAGE_LENGTH} characters.`);
  }

  const supabase = getSupabase();
  const existing = projectId ? await authorizeProject(req, projectId) : null;
  if (projectId && !existing) return refuse(404, 'Project not found.');
  if (existing && !OPEN_STATUSES.includes(existing.status)) return alreadyStarted();

  if (existing?.on_hold) return onHold();

  const blocked = await chatBlockedUntil(req, existing?.id);
  if (blocked) return refuse(429, 'The message limit is reached.', blocked);

  let history: { sender_role: string; content: string }[] = [];
  if (existing) {
    const { data, error } = await supabase
      .from('messages')
      .select('sender_role, content')
      .eq('project_id', existing.id)
      .order('created_at', { ascending: true });
    if (error) throw error;
    history = data;
  }

  // Nothing is saved before the agent answers, so sending a failed message again doesn't double it.
  const text = await generate(
    `${AGENT_PROMPTS.SALES_EXECUTIVE}\n\nCONVERSATION:\n${[...history, { sender_role: 'client', content: message }]
      .map((m) => `${m.sender_role.toUpperCase()}: ${m.content}`)
      .join('\n')}`,
    CHAT_TIMES
  );
  const answer = readAnswer(text);
  let { reply, scope } = answer;
  if (!reply && !scope) throw new Error('The sales agent returned an empty answer.');

  let ready = scope?.ready_to_quote === true;
  if (ready && !isAvailable(scope?.service_track)) {
    console.error('Refused a quote for an unavailable service.');
    reply = "That service isn't available yet. I can make a landing page for you if that helps.";
    scope = null;
    ready = false;
  } else if (ready && scope) {
    const { fits, left } = await checkDeliverables(texts(scope.deliverables));
    scope = { ...scope, deliverables: fits };
    if (left.length) reply = `${reply}\n\nNot on the job sheet, because it isn't part of a landing page:\n${left.map((l) => `- ${l}`).join('\n')}`.trim();
    if (!fits.length) ready = false; // Nothing to accept yet.
    if (!languageCode(scope.language)) {
      ready = false;
      reply = `${reply}\n\nIn which language should the page be? I need that to finish your job sheet.`.trim();
    }
    // No rebuild can repair a link of the client, so ask for a working one before they pay.
    const broken = await brokenLinks([...fits, ...texts(scope.facts)].join('\n'));
    if (broken.length) {
      ready = false;
      reply = `${reply}\n\nI can't finish your job sheet yet, because a visitor couldn't open this:\n${broken.map((b) => `- ${b}`).join('\n')}\n\nSend me a working link, or ask me to leave it out.`.trim();
    }
  }
  reply ||= 'I updated your job sheet. Is anything wrong or missing?';

  // The agent took a while. Read the project again, because the client may have accepted or paid meanwhile.
  let project = existing ? await authorizeProject(req, existing.id) : null;
  if (existing && (!project || !OPEN_STATUSES.includes(project.status))) return alreadyStarted();
  if (project?.on_hold) return onHold();
  if (existing && scope && project?.stripe_session_id !== existing.stripe_session_id) {
    scope = null;
    reply = `${reply}\n\n${KEPT}`;
  }
  if (!project) {
    const { data, error } = await supabase
      .from('projects')
      .insert({ status: 'discovery' })
      .select('id, status, scope_json, access_token, stripe_session_id, quoted_amount_cents, planning_started_at, preview_url, updated_at, change_rounds, review_started_at, client_email, on_hold, deposit_received_at, refund_requested_at')
      .single();
    if (error) throw error;
    project = data;
  }
  if (!project) throw new Error('The project was not created.');

  let sheet = toSheet(project.scope_json, project.status, project.quoted_amount_cents);
  // A complete sheet stays as it is until the agent has a new complete one.
  if (scope && (ready || project.status === 'discovery')) {
    // The old link must stop working, or it could pay for this new scope.
    if (
      project.stripe_session_id &&
      !(await closeQuote(getStripe(), project.stripe_session_id))
    ) {
      return alreadyStarted();
    }

    const track = scope.service_track;
    // Never trust a price written by the model: a client can talk it down.
    const priceCents = ready && isAvailable(track) ? SERVICES[track].priceCents : 0;
    const status = ready ? 'quoted' : 'discovery';
    const scopeJson = { ...agreedScope(scope), service_track: track, price_cents: priceCents, quote_id: ready ? randomUUID() : null };
    const update = supabase
      .from('projects')
      .update({
        scope_json: scopeJson,
        status,
        quoted_amount_cents: priceCents,
        stripe_session_id: null,
        ...(ready ? { service_track: track } : {}),
      })
      .eq('id', project.id)
      .eq('status', project.status)
      .eq('on_hold', false);
    // Only while the project still holds the payment link we know, or a client could pay with a link we lost.
    const { data: saved, error } = await (project.stripe_session_id
      ? update.eq('stripe_session_id', project.stripe_session_id)
      : update.is('stripe_session_id', null)
    ).select('id');
    if (error) throw error;
    if (saved.length) {
      sheet = toSheet(scopeJson, status, priceCents);
    } else {
      const now = await authorizeProject(req, project.id);
      if (!now || !OPEN_STATUSES.includes(now.status)) return alreadyStarted();
      sheet = toSheet(now.scope_json, now.status, now.quoted_amount_cents);
      reply = `${reply}\n\n${KEPT}`;
    }
  }

  // Together, so that a question is never saved without its answer. The times set the order.
  const now = Date.now();
  const { error: messageError } = await supabase.from('messages').insert([
    { project_id: project.id, sender_role: 'client', content: message, created_at: new Date(now).toISOString() },
    { project_id: project.id, sender_role: 'sales_agent', content: reply, created_at: new Date(now + 1).toISOString() },
  ]);
  if (messageError) {
    // The client has no access to a new project yet, so sending again would leave this one behind.
    if (!existing) await supabase.from('projects').delete().eq('id', project.id);
    throw messageError;
  }

  const res = NextResponse.json({ projectId: project.id, reply, sheet });
  grantProjectAccess(res, project);
  return res;
}
