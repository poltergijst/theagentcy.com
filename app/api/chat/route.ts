import { NextResponse, type NextRequest } from 'next/server';
import Stripe from 'stripe';
import { GoogleGenAI } from '@google/genai';
import { AGENT_MODEL } from '@/lib/agents/model';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';
import { MAX_MESSAGE_LENGTH, allowChatMessage } from '@/lib/chat-limits';
import { CURRENCY, SERVICES, depositCents, isAvailable } from '@/lib/offer';
import { authorizeProject, grantProjectAccess } from '@/lib/project-access';
import { getSupabase } from '@/lib/supabase';

// Before payment. After it, a new quote would reset work that is paid for.
const OPEN_STATUSES = ['discovery', 'quoted', 'awaiting_payment'];

/** Makes a payment link unusable. Returns false when the client has already paid with it. */
async function closeQuote(stripe: Stripe, sessionId: string) {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return true;
  } catch (error) {
    // Only an open session can expire, so find out what this one is.
    const { status } = await stripe.checkout.sessions.retrieve(sessionId);
    if (status === 'expired') return true;
    if (status === 'complete') return false;
    throw error;
  }
}

export async function POST(req: NextRequest) {
  try {
    return await handleChat(req);
  } catch (error) {
    console.error('Chat request failed.', error);
    return NextResponse.json(
      { error: 'The Account Executive is unavailable. Please try again.' },
      { status: 500 }
    );
  }
}

async function handleChat(req: NextRequest) {
  const { projectId, message, clientEmail } = await req.json();

  if (typeof message !== 'string' || !message.trim()) {
    return NextResponse.json({ error: 'message is required' }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Please keep a message under ${MAX_MESSAGE_LENGTH} characters.` },
      { status: 400 }
    );
  }

  const supabase = getSupabase();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  // 1. Load the project this browser has access to, or start a new one
  let project: { id: string; status: string; access_token: string; stripe_session_id: string | null };
  const alreadyPaid = () =>
    NextResponse.json(
      { error: 'We already received a payment for this project. Follow it in your portal.' },
      { status: 409 }
    );
  const tooMany = () =>
    NextResponse.json(
      { error: 'You have reached the message limit. Please try again later.' },
      { status: 429 }
    );
  if (projectId) {
    const existing = await authorizeProject(req, projectId);
    if (!existing) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    // A new quote would reset a project that is already paid for.
    if (!OPEN_STATUSES.includes(existing.status)) {
      return NextResponse.json(
        { error: 'This project has already started. Follow it in your portal.' },
        { status: 409 }
      );
    }
    if (!(await allowChatMessage(req, existing.id))) return tooMany();
    project = existing;
  } else {
    if (!(await allowChatMessage(req))) return tooMany();
    const { data: newProj, error: projectError } = await supabase
      .from('projects')
      .insert({ client_email: clientEmail || null, status: 'discovery' })
      .select('id, status, access_token, stripe_session_id')
      .single();
    if (projectError) throw projectError;
    project = newProj;
  }
  const activeProjectId = project.id;

  // 2. Save client message
  const { error: messageError } = await supabase.from('messages').insert({
    project_id: activeProjectId,
    sender_role: 'client',
    content: message,
  });
  if (messageError) throw messageError;

  // 3. Fetch conversation history
  const { data: history } = await supabase
    .from('messages')
    .select('sender_role, content')
    .eq('project_id', activeProjectId)
    .order('created_at', { ascending: true });

  const formattedHistory = (history || [])
    .map((m) => `${m.sender_role.toUpperCase()}: ${m.content}`)
    .join('\n');

  // 4. Run Sales Agent
  const response = await ai.models.generateContent({
    model: AGENT_MODEL,
    contents: `${AGENT_PROMPTS.SALES_EXECUTIVE}\n\nCONVERSATION:\n${formattedHistory}`,
  });

  const rawText = response.text || '';
  let cleanReply = rawText;
  let paymentUrl: string | null = null;
  let scopeData = null;

  // 5. Parse structured scope if Sales Agent is ready to quote
  const scopeMatch = rawText.match(/<SCOPE_UPDATE>([\s\S]*?)<\/SCOPE_UPDATE>/);
  if (scopeMatch) {
    cleanReply = rawText.replace(scopeMatch[0], '').trim();
    scopeData = JSON.parse(scopeMatch[1]);

    const track: unknown = scopeData.service_track;

    if (scopeData.ready_to_quote && !isAvailable(track)) {
      console.error(`Refused a quote for an unavailable service: ${track}`);
      cleanReply = "That service isn't available yet. I can scope a landing page for you if that helps.";
      scopeData = null;
    } else if (scopeData.ready_to_quote && isAvailable(track)) {
      // Never trust a price written by the model: a client can talk it down.
      const { priceCents } = SERVICES[track];
      scopeData.price_cents = priceCents;

      // Finance Agent: Generate Stripe Checkout Link (50% Deposit)
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
      // The old link must stop working, or it could pay for this new scope.
      if (project.stripe_session_id && !(await closeQuote(stripe, project.stripe_session_id))) {
        return alreadyPaid();
      }

      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: CURRENCY,
              product_data: {
                name: `The agentcy — ${scopeData.project_title} (50% Kickoff Deposit)`,
                description: scopeData.summary,
              },
              unit_amount: depositCents(priceCents),
            },
            quantity: 1,
          },
        ],
        metadata: { projectId: activeProjectId },
        success_url: `${process.env.NEXT_PUBLIC_SITE_URL}/portal/${activeProjectId}?paid=true`,
        cancel_url: `${process.env.NEXT_PUBLIC_SITE_URL}/?project=${activeProjectId}`,
      });

      paymentUrl = session.url;

      const { data: quoted, error: quoteError } = await supabase
        .from('projects')
        .update({
          service_track: track,
          scope_json: scopeData,
          quoted_amount_cents: priceCents,
          stripe_session_id: session.id,
          status: 'awaiting_payment',
        })
        .eq('id', activeProjectId)
        .in('status', OPEN_STATUSES)
        .select('id');
      if (quoteError) throw quoteError;
      if (!quoted.length) {
        await closeQuote(stripe, session.id);
        return alreadyPaid();
      }
    }
  }

  // 6. Save Sales Agent reply
  await supabase.from('messages').insert({
    project_id: activeProjectId,
    sender_role: 'sales_agent',
    content: cleanReply,
    metadata: paymentUrl ? { payment_url: paymentUrl, scope: scopeData } : {},
  });

  const res = NextResponse.json({
    projectId: activeProjectId,
    reply: cleanReply,
    paymentUrl,
    scope: scopeData,
  });
  grantProjectAccess(res, project);
  return res;
}