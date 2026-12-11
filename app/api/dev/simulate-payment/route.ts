import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { NextResponse } from "next/server";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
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

  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!stripeSecretKey?.startsWith("sk_test_") || !webhookSecret || !siteUrl) {
    console.error("Payment simulation is missing required server configuration.");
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

  const stripe = new Stripe(stripeSecretKey);
  const payload = JSON.stringify({
    id: `evt_test_${randomUUID().replaceAll("-", "")}`,
    object: "event",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: `cs_test_${randomUUID().replaceAll("-", "")}`,
        object: "checkout.session",
        metadata: { projectId: body.projectId },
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
