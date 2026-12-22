import { NextResponse, type NextRequest } from 'next/server';
import Stripe from 'stripe';
import { acceptBlockedUntil } from '@/lib/chat-limits';
import { CURRENCY, PROMISES, depositCents } from '@/lib/offer';
import { authorizeProject } from '@/lib/project-access';
import { closeQuote, readBuyer, toSheet } from '@/lib/quote';
import { readBody } from '@/lib/read-body';
import { getSupabase } from '@/lib/supabase';

const refuse = (status: number, error: string, extra = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const changed = () => refuse(409, 'Your job sheet has changed. Read it again before you accept it.', { changed: true });

/** The client accepts the job sheet. Only then does a payment link exist. */
export async function POST(req: NextRequest) {
  try {
    const { projectId, quoteId, agreed, buyerConfirmed, buyer: buyerInput } = await readBody(req);
    const project = await authorizeProject(req, projectId);
    if (!project) return refuse(404, 'Project not found.');
    if (project.on_hold) return refuse(409, 'Your job is on hold, so nothing can change right now.');
    if (agreed !== true || (PROMISES.buyerCondition && buyerConfirmed !== true)) {
      return refuse(400, 'Tick every box to continue.');
    }

    const buyer = readBuyer(buyerInput);
    if (!buyer) return refuse(400, 'Fill in your business name, address, VAT or registration number and a valid email address.');

    const sheet = toSheet(project.scope_json, project.status, project.quoted_amount_cents);
    if (!sheet.quoteId || sheet.quoteId !== quoteId) return changed();

    if (await acceptBlockedUntil(project.id)) return refuse(429, "You've opened the payment page too often today. Please try again tomorrow.");

    // A payment we couldn't match needs a manual check first, or the client could pay twice.
    const { data: unmatched, error: unmatchedError } = await getSupabase()
      .from('payment_events')
      .select('id')
      .eq('project_id', project.id)
      .eq('outcome', 'mismatch')
      .limit(1);
    if (unmatchedError) throw unmatchedError;
    if (unmatched.length) {
      return refuse(409, "We received a payment that doesn't match this job sheet. See your job page.", { started: true });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    if (project.stripe_session_id && !(await closeQuote(stripe, project.stripe_session_id))) {
      return refuse(409, 'You already used the payment link for this job. Follow it on your job page.', { started: true });
    }

    // Each acceptance is a new row, so what the client agreed to can't change later.
    const supabase = getSupabase();
    const { error: acceptError } = await supabase.from('scope_acceptances').insert({
      project_id: project.id,
      quote_id: sheet.quoteId,
      scope_json: project.scope_json,
      price_cents: sheet.priceCents,
      currency: CURRENCY,
      terms_version: PROMISES.terms?.version ?? null,
      buyer_condition: PROMISES.buyerCondition,
      buyer,
      conditions: {
        preview_hours: PROMISES.previewHours,
        included: PROMISES.included,
        excluded: PROMISES.excluded,
      },
    });
    if (acceptError) throw acceptError;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: buyer.email,
      line_items: [
        {
          price_data: {
            currency: CURRENCY,
            product_data: { name: `Deposit (50%) for ${sheet.job || 'your landing page'}`.slice(0, 250) },
            unit_amount: depositCents(sheet.priceCents),
          },
          quantity: 1,
        },
      ],
      metadata: { projectId: project.id, quoteId: sheet.quoteId },
      success_url: `${process.env.NEXT_PUBLIC_SITE_URL}/portal/${project.id}?paid=true`,
      cancel_url: `${process.env.NEXT_PUBLIC_SITE_URL}/?project=${project.id}&cancelled=true`,
    });

    // Saves only when the sheet and the payment link are still the ones we read above.
    const update = supabase
      .from('projects')
      .update({ stripe_session_id: session.id, status: 'awaiting_payment', client_email: buyer.email, updated_at: new Date().toISOString() })
      .eq('id', project.id)
      .eq('status', project.status)
      .eq('on_hold', false)
      .eq('scope_json->>quote_id', sheet.quoteId);
    const { data: saved, error } = await (project.stripe_session_id
      ? update.eq('stripe_session_id', project.stripe_session_id)
      : update.is('stripe_session_id', null)
    ).select('id');
    if (error || !saved.length) await closeQuote(stripe, session.id);
    if (error) throw error;
    if (!saved.length) return changed();

    return NextResponse.json({ paymentUrl: session.url });
  } catch (error) {
    console.error('Unable to accept the job sheet.', error);
    return refuse(500, "We couldn't open the payment page. Nothing was charged. Please try again.");
  }
}
