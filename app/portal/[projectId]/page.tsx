"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useCallback, useEffect, useRef, useState } from "react";
import { AccessForm } from "@/components/access-form";
import { Balance } from "@/components/portal/balance";
import { Answer } from "@/components/portal/answer";
import { day, money, when } from "@/components/format";
import { JobSheet, due } from "@/components/portal/job-sheet";
import { Preview } from "@/components/portal/preview";
import { Refund } from "@/components/portal/refund";
import { Steps } from "@/components/portal/steps";
import { BRAND, BRAND_TITLE, PROMISES } from "@/lib/offer";
import type { PortalView } from "@/lib/portal-view";

const POLL_MS = 5000;
const H1 = "text-[2.125rem] leading-[1.06] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[3.125rem]";

type PortalProps = { params: Promise<{ projectId: string }> };

export default function ClientPortal({ params }: PortalProps) {
  return (
    <div className="min-h-screen bg-paper font-sheet text-base leading-normal text-ink">
      <header className="mx-auto max-w-[1184px] px-4 py-3 md:px-8">
        <Link href="/" className="inline-block text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          {BRAND}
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

const close = (view: PortalView) =>
  view.emailed
    ? "You can close this page. We'll email you when the preview is ready."
    : "You can close this page and come back to it in this browser.";

const mail = (view: PortalView, about = "the preview") => (view.emailed ? ` We'll email you when ${about} is ready.` : "");

// Left out once the client can use it, because the page then shows the button.
const refundRight = (view: PortalView) =>
  view.refundFrom && !view.canAskRefund
    ? ` If you have no preview by ${day(view.refundFrom)}, you can stop and get your whole deposit back.`
    : "";

function headline(view: PortalView, backFromStripe: string | null): [string, string] {
  if (view.canAskRefund) {
    return [
      "You can get your deposit back",
      `It's more than ${PROMISES.refundAfterWorkingDays} working days after your deposit, and there's no preview yet. ${
        view.stage === "stopped" ? "We couldn't finish your page automatically, so we're checking it by hand." : "We're still working on it."
      } You can keep waiting, or stop and get your whole deposit back.`,
    ];
  }
  switch (view.stage) {
    case "unpaid":
      if (view.payment === "mismatch") {
        return [
          "We received a payment that doesn't match your job sheet",
          "Please don't pay again. Work hasn't started, and the payment needs a manual check. What happens next will appear on this page.",
        ];
      }
      if (view.payment === "processing") {
        return [
          "Your payment is on its way",
          "You don't need to pay again. Some payment methods take a few days. Work starts when the payment is confirmed.",
        ];
      }
      return backFromStripe === "true"
        ? [
            "Checking your payment",
            "Stripe is confirming your deposit. You don't need to pay again, and this page updates by itself.",
          ]
        : ["Your deposit isn't paid yet", "Work starts as soon as your deposit is in. Read your job sheet and accept it to pay."];
    case "planning":
      return ["Your deposit is in, and work has started", close(view)];
    case "working":
      return [
        "Your page is being built",
        `${view.dueAt ? `We aim to show you the first preview by ${when(view.dueAt)}. ` : ""}${close(view)} You can read the plan and the text below as soon as they're done.`,
      ];
    case "late":
      return [
        "This is taking longer than planned",
        `We're still working on your page, and what was finished is safe. You don't need to do anything. The preview appears here when it's ready.${mail(view)}${refundRight(view)}`,
      ];
    case "stopped":
      if (view.previewUrl) {
        return [
          "We couldn't finish your changes automatically",
          "They need a manual check, and what happens next will appear on this page. Your earlier preview is still below. You can wait, or accept that version as it is.",
        ];
      }
      return [
        "Your page needs a manual check",
        `We couldn't finish it automatically, so we're checking it by hand. You don't need to do anything.${mail(view)}${refundRight(view)}`,
      ];
    case "review":
      if (view.openRequest) {
        return [
          "Not everything fits your job sheet",
          "We haven't started yet, and you haven't used a change round for this list. Choose how you want to continue.",
        ];
      }
      return [
        "Your page is ready for you to check",
        "Try it on your phone and on a computer. Read the dates, prices and claims carefully, because AI can get facts wrong.",
      ];
    case "changes":
      return [
        "We're working on your changes",
        `The new preview appears here when it's ready.${mail(view, "it")} You have ${view.roundsLeft === 1 ? "1 change round" : `${view.roundsLeft} change rounds`} left after this.`,
      ];
    case "paused":
      return [
        "Your job is paused",
        "We haven't heard from you about the preview for a while. You can still look at it below and continue.",
      ];
    case "accepted":
      if (view.payment === "mismatch") {
        return [
          "We received a payment that doesn't match your job",
          "Please don't pay again. The payment needs a manual check, and what happens next will appear on this page.",
        ];
      }
      if (view.payment === "processing") {
        return [
          "Your payment is on its way",
          "You don't need to pay again. Some payment methods take a few days. Your page goes online when the payment is confirmed.",
        ];
      }
      if (backFromStripe === "balance") {
        return ["Checking your payment", "Stripe is confirming the second half. You don't need to pay again, and this page updates by itself."];
      }
      return [
        "You accepted the page. Pay the second half to put it online",
        `The second half is ${money(view.balanceCents, view.currency)} without VAT. After your payment, your page goes online at its own address. Until then it stays a preview for people who have the link.`,
      ];
    case "done":
      return view.live
        ? ["Your page is online", "Everything is accepted and paid, and you can use your page however you like."]
        : ["Everything is paid", "We're putting your page online. It appears here by itself, usually within a few minutes."];
    case "held":
      return [
        "Your job is on hold",
        "We've stopped the work for now, and you don't need to do anything here. What happens next will appear on this page.",
      ];
    case "refund":
      return [
        "We got your refund request",
        "We've stopped the work, and you don't need to do anything.",
      ];
    case "ended":
      return view.refunded
        ? ["Your deposit is refunded", "This job has ended, and you don't need to do anything."]
        : ["This job has ended", "We've stopped all work on it. You don't have to pay the second half."];
  }
}

/** Where the deposit is, once the client no longer gets a page for it. */
function whereMoneyIs(view: PortalView) {
  const deposit = `your whole deposit of ${money(view.depositCents, view.currency)}`;
  const bank = "to the card or account you paid with. It can take up to 10 working days before your bank shows it.";
  if (view.stage === "refund") {
    return `We check your request and send ${deposit} back${view.refundDueAt ? ` by ${day(view.refundDueAt)}` : ""}, ${bank} This page shows when we've sent it.`;
  }
  if (view.stage !== "ended" || !view.refunded) return "";
  return `We sent ${deposit} back${view.refundedAt ? ` on ${day(view.refundedAt)}` : ""}, ${bank} You owe us nothing.`;
}

function Job({ params }: PortalProps) {
  const { projectId } = use(params);
  const backFromStripe = useSearchParams().get("paid");
  const [view, setView] = useState<PortalView | null>(null);
  const [loadedAt, setLoadedAt] = useState("");
  const [problem, setProblem] = useState<"none" | "offline" | "no-access">("none");
  const [byEmail, setByEmail] = useState(false);

  const latest = useRef(0);

  // Only the newest request may change the screen, so a slow old answer can't undo a new one.
  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    let next: "none" | "offline" | "no-access" = "none";
    let loaded: PortalView | null = null;
    try {
      const response = await fetch(`/api/portal/${projectId}`);
      if (response.status === 404) {
        next = "no-access";
        setByEmail((await response.json()).byEmail === true);
      } else if (!response.ok) next = "offline";
      else loaded = await response.json();
    } catch {
      next = "offline";
    }
    if (turn !== latest.current) return;
    if (loaded) {
      setView(loaded);
      setLoadedAt(new Date().toISOString());
    }
    setProblem(next);
  }, [projectId]);

  // The button that was used is gone after an answer, so the keyboard goes to the new heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useCallback(async () => {
    await refresh();
    setTimeout(() => heading.current?.focus());
  }, [refresh]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    // Waits for each answer before asking again, so a slow server gets no pile of requests.
    const poll = async () => {
      await refresh();
      if (active) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refresh]);

  const [title, body] = view ? headline(view, backFromStripe) : ["", ""];
  const tab = problem === "no-access" ? "We can't open this job here" : view && `${title}, job ${view.jobNumber}`;
  useEffect(() => {
    if (tab) document.title = `${tab} | ${BRAND_TITLE}`;
  }, [tab]);

  if (problem === "no-access") {
    return (
      <div className="max-w-[620px]">
        <h1 className={H1}>We can&apos;t open this job here</h1>
        <p className="mt-4 text-lg">
          {byEmail
            ? "This browser has no access to the job yet. We can email you a link, or you can"
            : "A job opens only in the browser you started it in. Open this page there, or"}{" "}
          <Link href="/" className="font-semibold underline">
            start a new job
          </Link>
          .
        </p>
        {byEmail && <AccessForm />}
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

  // Pink only when the client can do something. A stop that needs nothing from them gets a line around it.
  const paying = view.stage === "accepted" && view.payment === "none" && backFromStripe !== "balance";
  const attention = paying || ["review", "paused"].includes(view.stage) || (view.stage === "stopped" && view.previewUrl) || view.canAskRefund;
  const stopped = ["stopped", "held", "refund", "ended"].includes(view.stage) || view.payment === "mismatch";
  const deciding = view.stage === "review" && !view.openRequest;
  const target = due(view);
  const moneyText = whereMoneyIs(view);
  const answer = <Answer key={view.version} projectId={projectId} view={view} onChanged={answered} />;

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
          <section className={
              attention
                ? "rounded-[3px] bg-turn px-4 py-5 md:p-7"
                : stopped
                  ? "rounded-[3px] border-[1.5px] border-ink bg-white px-4 py-5 md:p-7"
                  : ""
            }>
            <div aria-live="polite">
            <h1 ref={heading} tabIndex={-1} className={`${H1} outline-none`}>{title}</h1>
            <p className="mt-3.5 max-w-[600px] text-lg">{body}</p>
            </div>
            {view.stage === "unpaid" && view.payment === "none" && backFromStripe !== "true" && (
              <Link
                href={`/?project=${projectId}`}
                className="mt-5 inline-flex min-h-13 items-center rounded-md bg-ink px-5.5 font-bold text-white"
              >
                Go to my job sheet
              </Link>
            )}
            {deciding && (
              <div className="mt-5.5 flex flex-wrap items-center gap-x-5 gap-y-2.5">
                {view.previewUrl && (
                  <a
                    href={view.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-13 items-center justify-center rounded-md bg-ink px-5.5 font-bold text-white max-md:w-full"
                  >
                    Open the page
                  </a>
                )}
                <a href="#answer" className="inline-flex min-h-11 items-center font-semibold underline">
                  Accept or ask for changes
                </a>
              </div>
            )}
            {(view.openRequest || view.stage === "paused" || (view.stage === "stopped" && view.previewUrl)) && answer}
            {paying && <Balance projectId={projectId} view={view} onChanged={answered} />}
            {view.live && view.previewUrl && (
              <a href={view.previewUrl} target="_blank" rel="noreferrer" className="mt-5 inline-flex min-h-11 max-w-full items-center font-semibold underline [overflow-wrap:anywhere]">
                {view.previewUrl.replace("https://", "")}
              </a>
            )}
            {view.canAskRefund && <Refund projectId={projectId} view={view} onChanged={answered} />}
            {moneyText && (
              <div className="mt-5.5 max-w-[600px] rounded-[3px] bg-paper px-5 py-4">
                <h2 className="mb-1 text-lg font-bold">Where your money is</h2>
                <p>{moneyText}</p>
              </div>
            )}
            {(attention || stopped) && view.contactEmail && (
              <p className="mt-3">
                Questions? Write to{" "}
                <a href={`mailto:${view.contactEmail}`} className="font-semibold underline">
                  {view.contactEmail}
                </a>{" "}
                and mention job {view.jobNumber}.
              </p>
            )}
          </section>

          {/* On a small screen the job sheet comes last, so this shows the date and leads to it. */}
          <a
            href="#sheet"
            className="-mt-4 flex items-end justify-between gap-4 rounded-[3px] bg-sheet px-4 pt-2.5 pb-3 min-[984px]:hidden"
          >
            <span className="min-w-0">
              <span className="block text-sm">{target.label}</span>
              <span className="block text-[1.625rem] leading-8 font-bold [font-stretch:82%]">{target.value}</span>
            </span>
            <span className="flex-none leading-8 font-semibold underline">Job sheet</span>
          </a>

          {view.previewUrl && <Preview projectId={projectId} url={view.previewUrl} live={view.live} onRestored={refresh} />}
          {deciding && (
            <section id="answer" className="rounded-[3px] bg-turn px-4 py-5 md:p-7">
              <h2 className="text-[1.625rem] leading-[1.12] font-bold tracking-[-0.02em] [font-stretch:112%]">
                Is this the page you ordered?
              </h2>
              {answer}
            </section>
          )}
          {view.steps.length > 0 && <Steps steps={view.steps} stage={view.stage} />}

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
