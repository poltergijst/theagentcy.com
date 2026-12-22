import { randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { NextResponse, type NextRequest } from 'next/server';
import Stripe from 'stripe';
import { AGENT_MODEL } from '@/lib/agents/model';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { MAX_MESSAGE_LENGTH, chatBlockedUntil } from '@/lib/chat-limits';
import { SERVICES, isAvailable } from '@/lib/offer';
import { authorizeProject, grantProjectAccess } from '@/lib/project-access';
import { OPEN_STATUSES, closeQuote, texts, toSheet } from '@/lib/quote';
import { getSupabase } from '@/lib/supabase';

type Scope = Record<string, unknown>;

const refuse = (status: number, error: string, extra = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const alreadyStarted = () =>
  refuse(409, 'We already received a payment for this job. Follow it on your job page.', { started: true });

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
    } catch (error) {
      // The reply is still useful. The next answer brings a new sheet.
      console.error('The sales agent returned an unreadable job sheet.', error);
    }
  }
  return { reply: reply.trim(), scope };
}

async function handleChat(req: NextRequest) {
  const { projectId, message } = await req.json();

  if (typeof message !== 'string' || !message.trim()) return refuse(400, 'message is required');
  if (message.length > MAX_MESSAGE_LENGTH) {
    return refuse(400, `Please keep a message under ${MAX_MESSAGE_LENGTH} characters.`);
  }

  const supabase = getSupabase();
  const existing = projectId ? await authorizeProject(req, projectId) : null;
  if (projectId && !existing) return refuse(404, 'Project not found.');
  if (existing && !OPEN_STATUSES.includes(existing.status)) return alreadyStarted();

  const retryAt = await chatBlockedUntil(req, existing?.id);
  if (retryAt) return refuse(429, "You've reached the message limit.", { retryAt });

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
  const response = await new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }).models.generateContent({
    model: AGENT_MODEL,
    contents: `${AGENT_PROMPTS.SALES_EXECUTIVE}\n\nCONVERSATION:\n${[...history, { sender_role: 'client', content: message }]
      .map((m) => `${m.sender_role.toUpperCase()}: ${m.content}`)
      .join('\n')}`,
  });
  const answer = readAnswer(response.text ?? '');
  let { reply, scope } = answer;
  if (!reply && !scope) throw new Error('The sales agent returned an empty answer.');

  let ready = scope?.ready_to_quote === true;
  if (ready && !isAvailable(scope?.service_track)) {
    console.error(`Refused a quote for an unavailable service: ${scope?.service_track}`);
    reply = "That service isn't available yet. I can make a landing page for you if that helps.";
    scope = null;
    ready = false;
  } else if (ready && !texts(scope?.deliverables).length) {
    ready = false; // Nothing to accept yet.
  }
  reply ||= 'I updated your job sheet. Is anything wrong or missing?';

  let project = existing;
  if (!project) {
    const { data, error } = await supabase
      .from('projects')
      .insert({ status: 'discovery' })
      .select('id, status, scope_json, access_token, stripe_session_id, quoted_amount_cents, planning_started_at, preview_url, updated_at, change_rounds, review_started_at')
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
      !(await closeQuote(new Stripe(process.env.STRIPE_SECRET_KEY!), project.stripe_session_id))
    ) {
      return alreadyStarted();
    }

    const track = scope.service_track;
    // Never trust a price written by the model: a client can talk it down.
    const priceCents = ready && isAvailable(track) ? SERVICES[track].priceCents : 0;
    const status = ready ? 'quoted' : 'discovery';
    const scopeJson = { ...scope, price_cents: priceCents, quote_id: ready ? randomUUID() : null };
    const { data: saved, error } = await supabase
      .from('projects')
      .update({
        scope_json: scopeJson,
        status,
        quoted_amount_cents: priceCents,
        stripe_session_id: null,
        ...(ready ? { service_track: track } : {}),
      })
      .eq('id', project.id)
      .in('status', OPEN_STATUSES)
      .select('id');
    if (error) throw error;
    if (!saved.length) return alreadyStarted();
    sheet = toSheet(scopeJson, status, priceCents);
  }

  // One after the other, because the time of saving sets the order.
  for (const [sender_role, content] of [['client', message], ['sales_agent', reply]]) {
    const { error } = await supabase.from('messages').insert({ project_id: project.id, sender_role, content });
    if (error) throw error;
  }

  const res = NextResponse.json({ projectId: project.id, reply, sheet });
  grantProjectAccess(res, project);
  return res;
}
