import type Stripe from "stripe";
import { NextResponse, after } from "next/server";
import { BALANCE, finishPaidProject } from "@/lib/balance";
import { alertOwner } from "@/lib/email";
import { setHold } from "@/lib/hold";
import { notifyClient } from "@/lib/notify";
import { CURRENCY, depositCents } from "@/lib/offer";
import { triggerWorker } from "@/lib/project-access";
import { readEmail } from "@/lib/quote";
import { isProjectId } from "@/lib/project-id";
import { findCheckout, settleRefund } from "@/lib/refunds";
import { getStripe } from "@/lib/stripe";
import { getSupabase } from "@/lib/supabase";

// The second event arrives when a delayed payment method, such as a bank transfer, succeeds.
const PAYMENT_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
];

export async function POST(request: Request) {
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!process.env.STRIPE_SECRET_KEY || !stripeWebhookSecret || !process.env.NEXT_PUBLIC_SITE_URL) {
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

  const stripe = getStripe();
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

  const other = async () => {
    switch (event.type) {
      case "charge.refunded":
        return handleRefund(stripe, event.data.object);
      case "refund.failed":
        return handleFailedRefund(stripe, event.data.object);
      case "charge.dispute.created":
      case "charge.dispute.closed":
        return handleDispute(stripe, event.data.object, event.type === "charge.dispute.closed");
    }
  };
  try {
    const outcome = await other();
    if (outcome) return NextResponse.json({ received: true, outcome });
  } catch (error) {
    console.error(`Unable to process ${event.type}.`, error);
    return NextResponse.json({ error: "Unable to process the event." }, { status: 500 });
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
    const outcome = await handlePayment(event, session);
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

/** Null when the payment names no job of ours. It then counts as one that doesn't match. */
const projectOf = ({ metadata }: Stripe.Checkout.Session) => (isProjectId(metadata?.projectId) ? metadata.projectId : null);

async function recordEvent(eventId: string, session: Stripe.Checkout.Session, outcome: string) {
  const { error } = await getSupabase().from("payment_events").upsert(
    {
      id: eventId,
      session_id: session.id,
      project_id: projectOf(session),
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
  const projectId = projectOf(session);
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
  const checkout = charge.refunded ? await findCheckout(stripe, charge.payment_intent) : null;
  if (!checkout) return "ignored";
  await settleRefund(checkout.sessionId, checkout.projectId);
  return "refunded";
}

/** Stripe accepted a refund, but the bank of the client sent it back. */
async function handleFailedRefund(stripe: Stripe, refund: Stripe.Refund) {
  const checkout = await findCheckout(stripe, refund.payment_intent);
  await alertOwner(
    `refund-failed/${refund.id}`,
    "A refund did not reach the client",
    `Refund ${refund.id} failed. Look it up in Stripe and pay the client back another way.`,
    checkout?.projectId
  );
  return "alerted";
}

/** The client asked their bank for the money back. All work waits until the owner decides. */
async function handleDispute(stripe: Stripe, dispute: Stripe.Dispute, closed: boolean) {
  const checkout = await findCheckout(stripe, dispute.payment_intent);
  if (!checkout) return "ignored";
  const { data: current, error } = await getSupabase()
    .from("projects")
    .select("id")
    .eq("id", checkout.projectId)
    .eq("stripe_session_id", checkout.sessionId);
  if (error) throw error;
  if (!current.length) {
    // The second half, or an earlier payment that never matched the job sheet.
    await alertOwner(
      `dispute-${closed ? "closed" : "opened"}/${dispute.id}`,
      closed ? "A payment dispute was closed" : "A client disputes a payment",
      `Dispute ${dispute.id} is not about the deposit that this job runs on, so the job isn't on hold because of it. ${closed ? `It ended as "${dispute.status}".` : "Answer it in Stripe before its deadline."}`,
      checkout.projectId
    );
    return "disputed";
  }
  if (!closed) await setHold(checkout.projectId, true, "Your bank asked us about your payment, so your job is on hold.");
  await alertOwner(
    `dispute-${closed ? "closed" : "opened"}/${dispute.id}`,
    closed ? "A payment dispute was closed" : "A client disputes a payment",
    closed
      ? `Dispute ${dispute.id} ended as "${dispute.status}". The job stays on hold until you release or end it.`
      : `Dispute ${dispute.id} was opened, and the job is on hold. Answer it in Stripe before its deadline.`,
    checkout.projectId
  );
  return "disputed";
}

async function handlePayment({ id: eventId, created }: Stripe.Event, session: Stripe.Checkout.Session) {
  const supabase = getSupabase();
  const projectId = projectOf(session);
  await recordEvent(eventId, session, "received");

  const second = session.metadata?.part === BALANCE;
  const outcome =
    second && projectId ? await finishPaidProject(projectId, session) : await startPaidProject(projectId, session, created);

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
        second
          ? `Payment ${session.id} does not match the second half of its job. Check it in Stripe and refund it.`
          : `Payment ${session.id} does not match the current quote. No work was started. Check it in Stripe and refund it.`,
        projectId ?? undefined
      )
    );
  }
  return outcome;
}

/** Starts work only when this session is the project's current quote, with the same amount and currency. */
async function startPaidProject(
  projectId: string | null,
  session: Stripe.Checkout.Session,
  paidAt: number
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
      // Stripe's own time, so that a late delivery doesn't move the client's right to a refund.
      deposit_received_at: new Date(paidAt * 1000).toISOString(),
      updated_at: new Date().toISOString(),
      // The client can correct a typing mistake on Stripe's page.
      ...(paidWith ? { client_email: paidWith } : {}),
    })
    .eq("id", projectId)
    .eq("status", "awaiting_payment")
    .eq("stripe_session_id", session.id)
    .select("id, on_hold");
  if (startError) throw startError;

  if (started.length) {
    const held = started[0].on_hold;
    const { error: messageError } = await supabase.from("messages").insert({
      project_id: projectId,
      sender_role: "pm_agent",
      content: held
        ? "We received your deposit. Your job is on hold, so work hasn't started yet."
        : "We received your deposit and started work.",
    });
    // The payment counts, so a missing message must not stop the work.
    if (messageError) console.error("Unable to post the deposit message.", messageError);
    after(() => notifyClient(project.id, held ? "held" : "deposit"));
    if (held) {
      after(() =>
        alertOwner(
          `paid-on-hold/${project.id}`,
          "A client paid for a job that is on hold",
          "The deposit is in, but no work starts while the job is on hold. Release the job, or refund the deposit.",
          project.id
        )
      );
    }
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
