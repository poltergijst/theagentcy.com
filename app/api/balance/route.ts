import { NextResponse, type NextRequest } from 'next/server';
import { BALANCE, balanceCents, balanceSession } from '@/lib/balance';
import { CURRENCY } from '@/lib/offer';
import { authorizeProject } from '@/lib/project-access';
import { agreedScope, closeQuote } from '@/lib/quote';
import { readBody } from '@/lib/read-body';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
const moved = () => refuse(409, 'Your job has moved on. This page now shows the latest status.');

/** Opens Stripe's page for the second half, once the client accepted the page. */
export async function POST(req: NextRequest) {
  try {
    const { projectId } = await readBody(req);
    const project = await authorizeProject(req, projectId);
    if (!project) return refuse(404, 'Project not found.');
    if (project.on_hold) return refuse(409, 'Your job is on hold, so nothing can change right now.');
    if (project.status !== 'accepted') return moved();

    const supabase = getSupabase();
    const { data: payments, error: paymentsError } = await supabase.from('payment_events').select('session_id, outcome').eq('project_id', project.id);
    if (paymentsError) throw paymentsError;
    // It needs a manual check first, or the client could pay twice.
    if (payments.some((p) => p.outcome === 'mismatch')) return refuse(409, "We received a payment that doesn't match your job. Please don't pay again until we've checked it.");

    const stripe = getStripe();
    const previous = await balanceSession(project.id);
    if (previous) {
      const open = await stripe.checkout.sessions.retrieve(previous);
      if (open.status === 'open' && open.url) return NextResponse.json({ paymentUrl: open.url });
      const failed = payments.some((p) => p.session_id === previous && p.outcome === 'failed');
      if (open.status === 'complete' && !failed) return refuse(409, 'You already paid with this link. This page updates when Stripe confirms it.');
    }

    const page = `${process.env.NEXT_PUBLIC_SITE_URL}/portal/${project.id}`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      ...(project.client_email ? { customer_email: project.client_email } : {}),
      line_items: [
        {
          price_data: {
            currency: CURRENCY,
            product_data: { name: `Second half (50%) for ${agreedScope(project.scope_json).project_title || 'your landing page'}`.slice(0, 250) },
            unit_amount: balanceCents(project.quoted_amount_cents),
          },
          quantity: 1,
        },
      ],
      metadata: { projectId: project.id, part: BALANCE },
      success_url: `${page}?paid=balance`,
      cancel_url: page,
    });

    // Two clicks at once make two links, and only the saved one may stay open.
    const update = supabase
      .from('projects')
      .update({ balance_session_id: session.id })
      .eq('id', project.id)
      .eq('status', 'accepted')
      .eq('on_hold', false);
    const { data: saved, error } = await (previous ? update.eq('balance_session_id', previous) : update.is('balance_session_id', null)).select('id');
    if (error || !saved.length) await closeQuote(stripe, session.id);
    if (error) throw error;
    if (!saved.length) return moved();
    return NextResponse.json({ paymentUrl: session.url });
  } catch (error) {
    console.error('Unable to open the second payment.', error);
    return refuse(500, "We couldn't open the payment page. Nothing was charged. Please try again.");
  }
}
