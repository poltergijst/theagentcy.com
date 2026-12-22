import { GoogleGenAI } from "@google/genai";
import Stripe from "stripe";
import { NextResponse, after } from "next/server";
import { AGENT_MODEL } from "@/lib/agents/model";
import { AGENT_PROMPTS } from "@/lib/agents/prompts";
import { triggerWorker } from "@/lib/project-access";
import { getSupabase } from "@/lib/supabase";

type BacklogTicket = {
  agent: string;
  title: string;
  acceptance_criteria: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  if (
    !stripeSecretKey ||
    !stripeWebhookSecret ||
    !supabaseUrl ||
    !supabaseServiceRoleKey ||
    !geminiApiKey ||
    !siteUrl
  ) {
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
  const payload = await request.text();
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      payload,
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

  if (event.type !== "checkout.session.completed") {
    return NextResponse.json({ received: true });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  if (session.payment_status !== "paid") {
    return NextResponse.json({ received: true, skipped: "Payment is not paid." });
  }

  const projectId = session.metadata?.projectId;
  if (!projectId) {
    return NextResponse.json(
      { error: "Checkout session is missing projectId metadata." },
      { status: 400 }
    );
  }

  const supabase = getSupabase();
  const { data: existingTasks, error: existingTasksError } = await supabase
    .from("agency_tasks")
    .select("id")
    .eq("project_id", projectId)
    .limit(1);

  if (existingTasksError) {
    console.error("Unable to check existing project tasks.", existingTasksError);
    return NextResponse.json(
      { error: "Unable to load project tasks." },
      { status: 500 }
    );
  }

  if (existingTasks?.length) {
    const { data: started, error: startedError } = await supabase
      .from("projects")
      .select("id, access_token")
      .eq("id", projectId)
      .single();
    if (startedError) {
      console.error("Unable to load the started project.", startedError);
      return NextResponse.json(
        { error: "Unable to load the project." },
        { status: 500 }
      );
    }
    after(() => triggerWorker(started));

    return NextResponse.json({
      ok: true,
      alreadyStarted: true,
    });
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .update({ status: "in_progress" })
    .eq("id", projectId)
    .select()
    .single();

  if (projectError) {
    if (projectError.code === "PGRST116") {
      return NextResponse.json(
        { error: "Project not found." },
        { status: 404 }
      );
    }

    console.error("Unable to update project status.", projectError);
    return NextResponse.json(
      { error: "Unable to update project status." },
      { status: 500 }
    );
  }

  let generatedContent: string | undefined;
  try {
    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const poResponse = await ai.models.generateContent({
      model: AGENT_MODEL,
      contents: `${AGENT_PROMPTS.PRODUCT_OWNER}\n\nAPPROVED SCOPE:\n${JSON.stringify(
        project.scope_json
      )}`,
      config: { responseMimeType: "application/json" },
    });
    generatedContent = poResponse.text;
  } catch (error) {
    console.error("Unable to generate the project backlog.", error);
    return NextResponse.json(
      { error: "Unable to generate the project backlog." },
      { status: 502 }
    );
  }

  let backlog: unknown;
  try {
    backlog = JSON.parse(generatedContent || '{"tickets":[]}');
  } catch (error) {
    console.error("Product Owner returned invalid JSON.", error);
    return NextResponse.json(
      { error: "Product Owner returned invalid backlog data." },
      { status: 502 }
    );
  }

  if (!isRecord(backlog) || !Array.isArray(backlog.tickets)) {
    return NextResponse.json(
      { error: "Product Owner returned an invalid ticket list." },
      { status: 502 }
    );
  }

  const tickets: BacklogTicket[] = [];
  for (const ticket of backlog.tickets) {
    if (
      !isRecord(ticket) ||
      typeof ticket.agent !== "string" ||
      typeof ticket.title !== "string"
    ) {
      return NextResponse.json(
        { error: "Product Owner returned an invalid ticket." },
        { status: 502 }
      );
    }

    tickets.push({
      agent: ticket.agent,
      title: ticket.title,
      acceptance_criteria: ticket.acceptance_criteria,
    });
  }

  // An empty backlog must fail, so that Stripe sends the event again.
  if (!tickets.length) {
    return NextResponse.json(
      { error: "Product Owner returned no tickets." },
      { status: 502 }
    );
  }

  const tasksToInsert = tickets.map((ticket) => ({
    project_id: projectId,
    assigned_agent: ticket.agent,
    title: ticket.title,
    input_artifact: {
      acceptance_criteria: ticket.acceptance_criteria,
      prd: typeof backlog.prd_markdown === "string" ? backlog.prd_markdown : "",
    },
    status: "pending",
  }));

  const { error: insertError } = await supabase
    .from("agency_tasks")
    .insert(tasksToInsert);

  if (insertError) {
    console.error("Unable to insert generated agency tasks.", insertError);
    return NextResponse.json(
      { error: "Unable to save the generated backlog." },
      { status: 500 }
    );
  }

  const { error: messageError } = await supabase.from("messages").insert({
    project_id: projectId,
    sender_role: "pm_agent",
    content:
      "Deposit confirmed. I have briefed the Product Owner and assigned your dedicated agent squad. Work is starting now.",
  });

  if (messageError) {
    console.error("Unable to create deposit confirmation message.", messageError);
    return NextResponse.json(
      { error: "Unable to create project message." },
      { status: 500 }
    );
  }

  after(() => triggerWorker(project));

  return NextResponse.json({ ok: true, ticketsCreated: tickets.length });
}
