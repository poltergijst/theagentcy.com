import Stripe from "stripe";
import { NextResponse, after } from "next/server";
import { alertOwner } from "@/lib/email";
import { endProject } from "@/lib/end-project";
import { notifyClient } from "@/lib/notify";
import { CURRENCY, depositCents } from "@/lib/offer";
import { triggerWorker } from "@/lib/project-access";
import { readEmail } from "@/lib/quote";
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

  const stripe = new Stripe(stripeSecretKey);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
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

  if (event.type === "charge.refunded") {
    try {
      return NextResponse.json({ received: true, outcome: await handleRefund(stripe, event.data.object) });
    } catch (error) {
      console.error("Unable to process the refund.", error);
      return NextResponse.json({ error: "Unable to process the refund." }, { status: 500 });
    }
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

/** A full refund ends the job. After a partial refund it simply goes on. */
async function handleRefund(stripe: Stripe, charge: Stripe.Charge) {
  const payment = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!charge.refunded || !payment) return "ignored";
  const { data: sessions } = await stripe.checkout.sessions.list({ payment_intent: payment, limit: 1 });
  const session = sessions[0];
  const projectId = session?.metadata?.projectId;
  if (!projectId) return "ignored";

  const supabase = getSupabase();
  const { data: events, error } = await supabase
    .from("payment_events")
    .select("outcome")
    .eq("session_id", session.id);
  if (error) throw error;
  // The payment itself wasn't handled yet, so Stripe has to send this again later.
  if (!events.some((e) => !["processing", "failed"].includes(e.outcome))) {
    throw new Error(`Refund for ${session.id} arrived before its payment.`);
  }

  // A payment that never matched started no work, so its refund ends nothing.
  if (!events.some((e) => e.outcome === "mismatch")) {
    const { data: current, error: projectError } = await supabase
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("stripe_session_id", session.id);
    if (projectError) throw projectError;
    if (current.length) await endProject(projectId, "Your deposit was refunded in full, so this job has ended.");
  }

  // Last, because a second attempt needs the old outcome to know what the payment was for.
  const { error: outcomeError } = await supabase
    .from("payment_events")
    .update({ outcome: "refunded" })
    .eq("session_id", session.id);
  if (outcomeError) throw outcomeError;
  return "refunded";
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
    after(() =>
      alertOwner(
        `mismatch/${session.id}`,
        "A payment does not match its job sheet",
        `Payment ${session.id} does not match the current quote. No work was started. Check it in Stripe and refund it.`,
        projectId ?? undefined
      )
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
  const paidWith = readEmail(session.customer_details?.email);
  const { data: started, error: startError } = await supabase
    .from("projects")
    .update({
      status: "in_progress",
      updated_at: new Date().toISOString(),
      // The client can correct a typing mistake on Stripe's page.
      ...(paidWith ? { client_email: paidWith } : {}),
    })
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
    after(() => notifyClient(project.id, "deposit"));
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
