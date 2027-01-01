import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { BALANCE, balanceCents, balanceSession } from "@/lib/balance";
import { CURRENCY, depositCents } from "@/lib/offer";
import { authorizeProject } from "@/lib/project-access";
import { getStripe } from "@/lib/stripe";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (!isRecord(body) || typeof body.projectId !== "string" || !body.projectId) {
    return NextResponse.json(
      { error: "projectId is required." },
      { status: 400 }
    );
  }

  const project = await authorizeProject(request, body.projectId);
  const second = body.part === BALANCE;
  const sessionId = second && project ? await balanceSession(project.id) : project?.stripe_session_id;
  if (!project || !sessionId) {
    return NextResponse.json(
      { error: "This project has no open quote." },
      { status: 404 }
    );
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!process.env.STRIPE_SECRET_KEY || !webhookSecret || !siteUrl) {
    console.error("Payment simulation needs STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and NEXT_PUBLIC_SITE_URL.");
    return NextResponse.json(
      { error: "Payment simulation requires Stripe test-mode configuration." },
      { status: 500 }
    );
  }

  let webhookUrl: URL;
  try {
    webhookUrl = new URL("/api/webhooks/stripe", siteUrl);
  } catch {
    return NextResponse.json(
      { error: "NEXT_PUBLIC_SITE_URL is invalid." },
      { status: 500 }
    );
  }

  // Refuses a live key, because this route only exists outside production.
  const stripe = getStripe();
  const payload = JSON.stringify({
    id: `evt_test_${randomUUID().replaceAll("-", "")}`,
    object: "event",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        metadata: { projectId: project.id, ...(second ? { part: BALANCE } : {}) },
        amount_total: (second ? balanceCents : depositCents)(project.quoted_amount_cents),
        currency: CURRENCY,
        payment_status: "paid",
      },
    },
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type: "checkout.session.completed",
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: webhookSecret,
  });

  try {
    const webhookResponse = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": signature,
      },
      body: payload,
    });
    const responseBody = await webhookResponse.json();

    return NextResponse.json(responseBody, { status: webhookResponse.status });
  } catch (error) {
    console.error("Unable to invoke the Stripe webhook for simulation.", error);
    return NextResponse.json(
      { error: "Unable to simulate the deposit." },
      { status: 502 }
    );
  }
}
