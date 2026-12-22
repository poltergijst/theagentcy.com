import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { GoogleGenAI } from '@google/genai';
import { AGENT_PROMPTS } from '@/lib/agents/prompts';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

// Fixed tier prices. Never trust a price written by the model: a client can talk it down.
const TIER_PRICE_CENTS: Record<string, number> = {
  landing_page: 150000,
  saas_mvp: 450000,
  marketing_campaign: 200000,
};

export async function POST(req: Request) {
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

async function handleChat(req: Request) {
  const { projectId, message, clientEmail } = await req.json();

  if (typeof message !== 'string' || !message.trim()) {
    return NextResponse.json({ error: 'message is required' }, { status: 400 });
  }

  // 1. Ensure project record exists
  let activeProjectId = projectId;
  if (!activeProjectId) {
    const { data: newProj, error: projectError } = await supabase
      .from('projects')
      .insert({ client_email: clientEmail || null, status: 'discovery' })
      .select()
      .single();
    if (projectError) throw projectError;
    activeProjectId = newProj.id;
  }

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
    model: 'gemini-2.5-pro',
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

    if (scopeData.ready_to_quote) {
      const priceCents = TIER_PRICE_CENTS[scopeData.service_track];
      if (!priceCents) throw new Error(`Unknown service track: ${scopeData.service_track}`);
      scopeData.price_cents = priceCents;

      // Finance Agent: Generate Stripe Checkout Link (50% Deposit)
      const depositCents = Math.round(priceCents * 0.5);
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [
          {
            price_data: {
              currency: 'usd',
              product_data: {
                name: `Agentcy.com — ${scopeData.project_title} (50% Kickoff Deposit)`,
                description: scopeData.summary,
              },
              unit_amount: depositCents,
            },
            quantity: 1,
          },
        ],
        metadata: { projectId: activeProjectId },
        success_url: `${process.env.NEXT_PUBLIC_SITE_URL}/portal/${activeProjectId}?paid=true`,
        cancel_url: `${process.env.NEXT_PUBLIC_SITE_URL}/?project=${activeProjectId}`,
      });

      paymentUrl = session.url;

      const { error: quoteError } = await supabase
        .from('projects')
        .update({
          service_track: scopeData.service_track,
          scope_json: scopeData,
          quoted_amount_cents: priceCents,
          stripe_session_id: session.id,
          status: 'awaiting_payment',
        })
        .eq('id', activeProjectId);
      if (quoteError) throw quoteError;
    }
  }

  // 6. Save Sales Agent reply
  await supabase.from('messages').insert({
    project_id: activeProjectId,
    sender_role: 'sales_agent',
    content: cleanReply,
    metadata: paymentUrl ? { payment_url: paymentUrl, scope: scopeData } : {},
  });

  return NextResponse.json({
    projectId: activeProjectId,
    reply: cleanReply,
    paymentUrl,
    scope: scopeData,
  });
}