"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BRAND, PROMISES } from "@/lib/offer";
import type { OwnerView } from "@/app/api/owner/route";
import { day, money } from "@/components/format";
import { JobSheet } from "@/components/portal/job-sheet";

const FIELD = "rounded-md border-[1.5px] border-ink bg-white px-3.5";
const BUTTON = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5.5 font-semibold aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";
const MAIN = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";
const H1 = "text-[2.125rem] leading-[1.06] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[3.125rem]";

const STATUS: Record<string, string> = {
  discovery: "The client is still in the chat",
  quoted: "The job sheet is ready for the client",
  awaiting_payment: "Waiting for the deposit",
  in_progress: "The agents are working",
  qa_review: "This job stopped",
  client_review: "The client has a preview",
  accepted: "The client accepted the page",
  completed: "This job is finished",
  ended: "This job has ended",
};

/** Where the emails to the owner lead. The key stays in this tab and is gone after a reload. */
export default function OwnerPage() {
  const [key, setKey] = useState("");
  const [projectId, setProjectId] = useState("");
  const [view, setView] = useState<OwnerView | null>(null);
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const call = async (id: string, body: Record<string, unknown>) => {
    const response = await fetch("/api/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ projectId: id, ...body }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 404 ? "The key is wrong, or this job doesn't exist." : result.error);
    return result;
  };

  const run = async (body: Record<string, unknown> | null, done = "") => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const id = projectId || (new URLSearchParams(window.location.search).get("project") ?? "");
    try {
      if (body) await call(id, body);
      setView(await call(id, { action: "show" }));
      setProjectId(id);
      setConfirming(false);
      setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That didn't work.");
    }
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-paper font-sheet text-base leading-normal text-ink">
      <header className="mx-auto flex max-w-[1184px] flex-wrap items-center justify-between gap-x-6 px-4 py-3 md:px-8">
        <Link href="/" className="inline-block text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          {BRAND}
        </Link>
        <span className="leading-11 font-semibold">Owner page</span>
      </header>
      <main className="mx-auto max-w-[1184px] px-4 pt-3 pb-18 md:px-8 md:pt-7">
        {message && (
          <p role="status" className="mb-6 rounded-[3px] border-[1.5px] border-ink bg-white px-5 py-3.5 font-semibold">
            {message}
          </p>
        )}
        {view ? (
          <OwnerJob
            view={view}
            busy={busy}
            note={note}
            setNote={setNote}
            confirming={confirming}
            setConfirming={setConfirming}
            run={run}
          />
        ) : (
          <>
            <h1 className={H1}>Open a job as the owner</h1>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(null);
              }}
              className="mt-6 max-w-[620px] rounded-[3px] bg-white p-5"
            >
              <label htmlFor="key" className="font-semibold">
                Owner key
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input
                  id="key"
                  type="password"
                  required
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  autoComplete="off"
                  className={`h-12 min-w-0 flex-[999_1_220px] ${FIELD}`}
                />
                <button
                  type="submit"
                  aria-disabled={busy}
                  className="min-h-12 flex-[1_0_120px] cursor-pointer rounded-md bg-ink px-5 font-semibold text-white aria-disabled:cursor-wait"
                >
                  Open
                </button>
              </div>
              <p className="mt-2.5 text-[0.9375rem] text-quiet">The key stays in this tab and is gone after a reload.</p>
            </form>
          </>
        )}
      </main>
    </div>
  );
}

type OwnerJobProps = {
  view: OwnerView;
  busy: boolean;
  note: string;
  setNote: (note: string) => void;
  confirming: boolean;
  setConfirming: (confirming: boolean) => void;
  run: (body: Record<string, unknown>, done: string) => Promise<void>;
};

function OwnerJob({ view, busy, note, setNote, confirming, setConfirming, run }: OwnerJobProps) {
  const amount = money(view.depositCents, view.currency);
  // After each action the button that was used may be gone, so the keyboard goes to the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [view]);
  const refundAsked = Boolean(view.refundAskedAt) && !view.ended;
  // Pink shows what the owner has to decide. Everything else stands apart, below it.
  const deciding = refundAsked || view.canRetry || view.canDeliver;

  const refund = view.canRefund && (
    <Refund
      amount={amount}
      main={refundAsked}
      busy={busy}
      confirming={confirming}
      setConfirming={setConfirming}
      onYes={() => run({ action: "refund", amountCents: view.depositCents }, "The deposit is refunded, and the job has ended.")}
    />
  );

  return (
    <div className="flex flex-wrap items-start gap-x-10 gap-y-8">
      <div className="flex min-w-0 flex-[999_1_540px] flex-col gap-9 max-md:basis-full">
        <section className={deciding ? "rounded-[3px] bg-turn px-4 py-5 md:p-7" : ""}>
          <h1 ref={heading} tabIndex={-1} className={`${H1} outline-none`}>
            {refundAsked ? "The client asks for a full refund" : (STATUS[view.status] ?? view.status)}
          </h1>
          {view.onHold && <p className="mt-3.5 text-lg font-semibold">This job is on hold.</p>}
          {refundAsked && view.refundDueAt && (
            <p className="mt-3.5 max-w-[600px] text-lg">
              Check these facts, then send {amount} back by {day(view.refundDueAt)}.
            </p>
          )}
          {view.canRetry && (
            <p className="mt-3.5 max-w-[600px] text-lg">The client sees that this job needs a manual check, and waits for your answer.</p>
          )}
          {view.depositReceivedAt && (
            <ul className="mt-3.5 list-disc pl-5">
              <li>
                We received the deposit of {amount} on {day(view.depositReceivedAt)}.
              </li>
              {view.refundAskedAt && (
                <li>
                  The client asked for it back on {day(view.refundAskedAt)}
                  {view.refundFrom && view.refundAskedAt > view.refundFrom && `, more than ${PROMISES.refundAfterWorkingDays} working days later`}.
                </li>
              )}
              <li>{view.hadPreview ? "The client has had a preview." : "The client has not had a preview."}</li>
              {view.refundFrom && !view.refundAskedAt && (
                <li>Without a preview, the client can ask for a full refund from {day(view.refundFrom)}.</li>
              )}
            </ul>
          )}
          {view.reason && (
            <div className="mt-4.5 rounded-[3px] bg-white px-4.5 py-4">
              <h2 className="font-bold">Why it stopped</h2>
              <p className="mt-1.5 break-words whitespace-pre-line">{view.reason}</p>
            </div>
          )}
          {view.canRetry && (
            <label className="mt-4.5 flex flex-col gap-1">
              <span className="font-semibold">Note for the agents (optional)</span>
              <textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={4000} className={`py-2.5 ${FIELD}`} />
            </label>
          )}
          <div className="mt-4.5 flex flex-wrap gap-2.5 empty:hidden">
            {view.canRetry && (
              <button type="button" aria-disabled={busy} className={MAIN} onClick={() => run({ action: "retry", note }, "The agents started again.")}>
                Let the agents try again
              </button>
            )}
            {view.pageUrl && (
              <a href={view.pageUrl} target="_blank" rel="noreferrer" className={`inline-flex items-center justify-center ${BUTTON}`}>
                Open the page
              </a>
            )}
            {view.canDeliver && (
              <button type="button" aria-disabled={busy} className={BUTTON} onClick={() => run({ action: "deliver" }, "The client can see the page now.")}>
                Show it to the client
              </button>
            )}
            {refundAsked && refund}
          </div>
        </section>
        {!view.ended && (
          <section className="rounded-[3px] bg-white px-5 pt-4.5 pb-5">
            <h2 className="text-lg font-bold">Other actions</h2>
            <p className="mt-1 mb-3.5 max-w-[560px]">
              {view.onHold
                ? "You can't refund here while the job is on hold. If a bank still checks or disputes the payment, wait for its answer first."
                : `On hold stops all work until you let the job continue, and the client sees that.${view.canRefund ? " Never refund a payment that a bank still disputes." : ""}`}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                aria-disabled={busy}
                className={BUTTON}
                onClick={() => run({ action: view.onHold ? "release" : "hold" }, view.onHold ? "The job continues." : "The job is on hold.")}
              >
                {view.onHold ? "Let the job continue" : "Put on hold"}
              </button>
              {!refundAsked && refund}
            </div>
          </section>
        )}
      </div>
      <JobSheet view={view.sheet} client={view.client} />
    </div>
  );
}

type RefundProps = {
  amount: string;
  /** Whether this is what the owner has to decide now. */
  main: boolean;
  busy: boolean;
  confirming: boolean;
  setConfirming: (confirming: boolean) => void;
  onYes: () => void;
};

function Refund({ amount, main, busy, confirming, setConfirming, onYes }: RefundProps) {
  // The keyboard moves to the question once, when it opens, and back to the button after "Cancel".
  const question = useRef<HTMLParagraphElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const choose = (next: boolean) => {
    if (busy) return;
    setConfirming(next);
    setTimeout(() => (next ? question : button).current?.focus());
  };

  if (!confirming) {
    return (
      <button ref={button} type="button" aria-disabled={busy} className={main ? MAIN : BUTTON} onClick={() => choose(true)}>
        Refund {amount}
      </button>
    );
  }
  return (
    <div role="group" aria-label="Confirm the refund" className="w-full rounded-[3px] border-[1.5px] border-ink bg-white p-4.5">
      <p ref={question} tabIndex={-1} className="max-w-[600px] font-semibold outline-none">
        This pays {amount} back to the client and ends the job. You can&apos;t undo it.
      </p>
      <p className="mt-2 max-w-[600px]">
        The client gets an email about it, if there is an address. It doesn&apos;t make a credit note yet.
      </p>
      <div className="mt-3.5 flex flex-wrap gap-2.5">
        {/* "Cancel" comes first, so a double click can't refund anything. */}
        <button type="button" className={BUTTON} onClick={() => choose(false)}>
          Cancel
        </button>
        <button type="button" aria-disabled={busy} className={MAIN} onClick={onYes}>
          Refund {amount} and end the job
        </button>
      </div>
    </div>
  );
}
