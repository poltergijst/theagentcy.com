"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useState } from "react";
import { when } from "@/components/format";
import { JobSheet } from "@/components/portal/job-sheet";
import { Preview } from "@/components/portal/preview";
import { Steps } from "@/components/portal/steps";
import type { PortalView } from "@/lib/portal-view";

const POLL_MS = 5000;
const H1 = "text-[34px] leading-[1.06] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[50px]";

type PortalProps = { params: Promise<{ projectId: string }> };

export default function ClientPortal({ params }: PortalProps) {
  return (
    <div className="min-h-screen bg-paper font-sheet text-base leading-normal text-ink">
      <header className="mx-auto max-w-[1184px] px-4 py-3 md:px-8">
        <Link href="/" className="text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          the agentcy
        </Link>
      </header>
      <main className="mx-auto max-w-[1184px] px-4 pt-3 pb-18 md:px-8 md:pt-7">
        <Suspense fallback={<p>Loading your job.</p>}>
          <Job params={params} />
        </Suspense>
      </main>
    </div>
  );
}

function headline(view: PortalView, backFromStripe: boolean): [string, string] {
  switch (view.stage) {
    case "unpaid":
      return backFromStripe
        ? [
            "Checking your payment",
            "Stripe is confirming your deposit. You don't need to pay again, and this page updates by itself.",
          ]
        : ["Your deposit isn't paid yet", "Work starts as soon as your deposit is in. Read your job sheet and accept it to pay."];
    case "planning":
      return ["Your deposit is in, and work has started", "You can close this page and come back to it in this browser."];
    case "working":
      return [
        "Your page is being built",
        "You can read the plan and the text below as soon as they're done. You can close this page and come back to it in this browser.",
      ];
    case "late":
      return [
        "This is taking longer than planned",
        "We're still working on your page, and what was finished is safe. You don't need to do anything. The preview appears here when it's ready.",
      ];
    case "stopped":
      return [
        "Your page didn't pass our check",
        "It's not good enough to show you yet, so it needs a manual check. You don't need to do anything. What happens next will appear on this page.",
      ];
    case "review":
      return [
        "Your page is ready for you to check",
        "Try it on your phone and on a computer. Read the dates, prices and claims carefully, because AI can get facts wrong.",
      ];
    case "done":
      return ["Your page is ready, and you can use it however you like", "Everything is accepted and paid."];
  }
}

function Job({ params }: PortalProps) {
  const { projectId } = use(params);
  const backFromStripe = useSearchParams().get("paid") === "true";
  const [view, setView] = useState<PortalView | null>(null);
  const [loadedAt, setLoadedAt] = useState("");
  const [problem, setProblem] = useState<"none" | "offline" | "no-access">("none");

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    // Waits for each answer before asking again, so a slow server gets no pile of requests.
    const load = async () => {
      let next: typeof problem = "none";
      try {
        const response = await fetch(`/api/portal/${projectId}`);
        if (response.status === 404) next = "no-access";
        else if (!response.ok) next = "offline";
        else {
          const latest: PortalView = await response.json();
          if (!active) return;
          setView(latest);
          setLoadedAt(new Date().toISOString());
        }
      } catch {
        next = "offline";
      }
      if (!active) return;
      setProblem(next);
      if (next !== "no-access") timer = setTimeout(load, POLL_MS);
    };

    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [projectId]);

  if (problem === "no-access") {
    return (
      <div className="max-w-[620px]">
        <h1 className={H1}>We can&apos;t open this job here</h1>
        <p className="mt-4 text-lg">
          A job opens only in the browser you started it in. Open this page there, or{" "}
          <Link href="/" className="font-semibold underline">
            start a new job
          </Link>
          .
        </p>
      </div>
    );
  }

  if (!view) {
    return (
      <p role="status">
        {problem === "offline" ? "We can't load your job right now. This page keeps trying." : "Loading your job."}
      </p>
    );
  }

  const [title, body] = headline(view, backFromStripe);
  const attention = view.stage === "stopped" || view.stage === "review";

  return (
    <>
      {problem === "offline" && (
        <div role="alert" className="mb-6 rounded-[3px] border-[1.5px] border-ink bg-white px-5 py-3.5">
          <strong>We can&apos;t load the latest status.</strong> This is how your job looked at {when(loadedAt)}. The
          work itself isn&apos;t affected, and this page keeps trying.
        </div>
      )}
      <div className="flex flex-wrap items-start gap-x-10 gap-y-8">
        <div className="flex min-w-0 flex-[999_1_540px] flex-col gap-9 max-md:basis-full">
          <section aria-live="polite" className={attention ? "rounded-[3px] bg-turn px-4 py-5 md:p-7" : ""}>
            <h1 className={H1}>{title}</h1>
            <p className="mt-3.5 max-w-[600px] text-lg">{body}</p>
            {view.stage === "unpaid" && !backFromStripe && (
              <Link
                href={`/?project=${projectId}`}
                className="mt-5 inline-flex min-h-13 items-center rounded-md bg-ink px-5.5 font-bold text-white"
              >
                Go to my job sheet
              </Link>
            )}
            {attention && view.contactEmail && (
              <p className="mt-3">
                Questions? Write to{" "}
                <a href={`mailto:${view.contactEmail}`} className="font-semibold underline">
                  {view.contactEmail}
                </a>{" "}
                and mention job {view.jobNumber}.
              </p>
            )}
          </section>

          {view.previewUrl && <Preview url={view.previewUrl} />}
          {view.steps.length > 0 && <Steps steps={view.steps} />}

          {view.updates.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold">Updates</h2>
              <ul className="flex flex-col gap-3.5">
                {view.updates.map((update) => (
                  <li key={update.id} className="flex flex-wrap gap-x-5">
                    <span className="flex-[0_0_110px] text-quiet">{when(update.at)}</span>
                    <span className="max-w-[560px] flex-[1_1_280px]">{update.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <JobSheet view={view} />
      </div>
    </>
  );
}
