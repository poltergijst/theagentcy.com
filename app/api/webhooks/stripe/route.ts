import Stripe from "stripe";
import { NextResponse, after } from "next/server";
import { CURRENCY, depositCents } from "@/lib/offer";
import { triggerWorker } from "@/lib/project-access";
import { getSupabase } from "@/lib/supabase";

// The second event arrives when a delayed payment method, such as a bank transfer, succeeds.
const PAYMENT_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
];

export async function POST(request: Request) {
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripeSecretKey || !stripeWebhookSecret || !process.env.NEXT_PUBLIC_SITE_URL) {
    console.error("Stripe webhook is missing required server configuration.");
    return NextResponse.json(
      { error: "Webhook configuration is incomplete." },
      { status: 500 }
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json(
      { error: "Missing Stripe signature." },
      { status: 400 }
    );
  }

  let event: Stripe.Event;
  try {
    event = new Stripe(stripeSecretKey).webhooks.constructEvent(
      await request.text(),
      signature,
      stripeWebhookSecret
    );
  } catch (error) {
    console.error("Stripe webhook signature verification failed.", error);
    return NextResponse.json(
      { error: "Invalid Stripe signature." },
      { status: 400 }
    );
  }

  const failed = event.type === "checkout.session.async_payment_failed";
  if (!failed && !PAYMENT_EVENTS.includes(event.type)) {
    return NextResponse.json({ received: true });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  try {
    if (failed || session.payment_status !== "paid") {
      const skipped = failed ? "failed" : "processing";
      await handleUnpaid(event.id, session, skipped);
      return NextResponse.json({ received: true, skipped });
    }
    const outcome = await handlePayment(event.id, session);
    return NextResponse.json({ received: true, outcome });
  } catch (error) {
    // An error status makes Stripe send the event again.
    console.error("Unable to process the payment.", error);
    return NextResponse.json(
      { error: "Unable to process the payment." },
      { status: 500 }
    );
  }
}

async function recordEvent(eventId: string, session: Stripe.Checkout.Session, outcome: string) {
  const { error } = await getSupabase().from("payment_events").upsert(
    {
      id: eventId,
      session_id: session.id,
      project_id: session.metadata?.projectId ?? null,
      amount_cents: session.amount_total,
      currency: session.currency,
      outcome,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (error) throw error;
}

/** A delayed payment, such as a bank transfer, that is still on its way or that failed. */
async function handleUnpaid(eventId: string, session: Stripe.Checkout.Session, outcome: "processing" | "failed") {
  await recordEvent(eventId, session, outcome);
  const projectId = session.metadata?.projectId;
  if (outcome !== "failed" || !projectId) return;

  // The link is used up, so the client has to accept the sheet again to get a new one.
  const { error } = await getSupabase()
    .from("projects")
    .update({ status: "quoted", stripe_session_id: null, updated_at: new Date().toISOString() })
    .eq("id", projectId)
    .eq("status", "awaiting_payment")
    .eq("stripe_session_id", session.id);
  if (error) throw error;
}

async function handlePayment(eventId: string, session: Stripe.Checkout.Session) {
  const supabase = getSupabase();
  const projectId = session.metadata?.projectId ?? null;
  await recordEvent(eventId, session, "received");

  const outcome = await startPaidProject(projectId, session);

  const { error: outcomeError } = await supabase
    .from("payment_events")
    .update({ outcome })
    .eq("id", eventId)
    // Stripe can send an event again. The first outcome stays.
    .eq("outcome", "received");
  if (outcomeError) throw outcomeError;

  if (outcome === "mismatch") {
    console.error(
      `OWNER ACTION: payment ${session.id} does not match the current quote of project ${projectId}. No work was started. Check it in Stripe and refund it.`
    );
  }
  return outcome;
}

/** Starts work only when this session is the project's current quote, with the same amount and currency. */
async function startPaidProject(
  projectId: string | null,
  session: Stripe.Checkout.Session
) {
  if (!projectId) return "mismatch";

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("projects")
    .select("id, status, access_token, quoted_amount_cents, stripe_session_id")
    .eq("id", projectId)
    .limit(1);
  if (error) throw error;

  const project = data[0];
  if (
    !project ||
    project.stripe_session_id !== session.id ||
    session.currency !== CURRENCY ||
    session.amount_total !== depositCents(project.quoted_amount_cents)
  ) {
    return "mismatch";
  }

  // Only one delivery can win this update, also when Stripe sends the event twice at once.
  const { data: started, error: startError } = await supabase
    .from("projects")
    .update({ status: "in_progress", updated_at: new Date().toISOString() })
    .eq("id", projectId)
    .eq("status", "awaiting_payment")
    .eq("stripe_session_id", session.id)
    .select("id");
  if (startError) throw startError;

  if (started.length) {
    const { error: messageError } = await supabase.from("messages").insert({
      project_id: projectId,
      sender_role: "pm_agent",
      content:
        "We received your deposit and started work.",
    });
    // The payment counts, so a missing message must not stop the work.
    if (messageError) console.error("Unable to post the deposit message.", messageError);
  } else if (project.status === "awaiting_payment") {
    // Another delivery started it, or a new quote replaced this one just now.
    const { data: now, error: nowError } = await supabase
      .from("projects")
      .select("stripe_session_id")
      .eq("id", projectId)
      .single();
    if (nowError) throw nowError;
    if (now.stripe_session_id !== session.id) return "mismatch";
  }

  // The AI work runs in the worker, after Stripe has its answer.
  after(() => triggerWorker(project));
  return started.length ? "started" : "already_started";
}
