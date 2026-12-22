"use client";

import { useState } from "react";
import type { OwnerView } from "@/app/api/owner/route";
import { day, money } from "@/components/format";

const FIELD = "rounded-md border-[1.5px] border-ink bg-white px-3.5";
const BUTTON = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5.5 font-semibold disabled:cursor-wait disabled:opacity-60";
const MAIN = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-ink px-5.5 font-bold text-white disabled:cursor-wait disabled:opacity-60";

const STATUS: Record<string, string> = {
  discovery: "In the chat",
  quoted: "Job sheet ready",
  awaiting_payment: "Waiting for the deposit",
  in_progress: "The agents are working",
  qa_review: "Stopped",
  client_review: "The client has a preview",
  accepted: "The client accepted the page",
  completed: "Finished",
  ended: "Ended",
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

  const amount = view && money(view.depositCents, view.currency);
  return (
    <main className="min-h-screen bg-paper px-4 py-8 font-sheet text-base leading-normal text-ink md:px-8">
      <div className="mx-auto flex max-w-[680px] flex-col gap-5">
        <h1 className="text-[2.125rem] leading-[1.06] font-bold tracking-[-0.03em] [font-stretch:112%]">
          {view ? view.title : "Open a job as the owner"}
        </h1>
        {!view && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(null);
            }}
            className="flex max-w-[440px] flex-col gap-3"
          >
            <label className="flex flex-col gap-1">
              <span className="font-semibold">Owner key</span>
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" className={`h-12 ${FIELD}`} />
            </label>
            <button type="submit" disabled={busy || !key} className={`self-start ${MAIN}`}>
              Open
            </button>
          </form>
        )}
        {view && (
          <>
            <p className="text-lg">
              <strong>{STATUS[view.status] ?? view.status}</strong>
              {view.onHold && ", on hold"}
              <span className="block text-base">Job {projectId.slice(0, 8).toUpperCase()}</span>
            </p>
            {view.depositReceivedAt && !view.refundAskedAt && (
              <ul className="list-disc pl-5">
                <li>We received the deposit of {amount} on {day(view.depositReceivedAt)}.</li>
                <li>{view.hadPreview ? "The client has had a preview." : "The client has not had a preview."}</li>
                {view.refundFrom && <li>Without a preview, the client can ask for a full refund from {day(view.refundFrom)}.</li>}
              </ul>
            )}
            {view.refundAskedAt && view.refundDueAt && !view.ended && (
              <div className="rounded-[3px] bg-turn px-5 py-4">
                <strong>The client asks for a full refund</strong>
                <ul className="mt-2 list-disc pl-5">
                  {view.depositReceivedAt && <li>We received the deposit on {day(view.depositReceivedAt)}.</li>}
                  <li>The client asked on {day(view.refundAskedAt)}.</li>
                  <li>{view.hadPreview ? "The client did have a preview." : "The client never had a preview."}</li>
                  <li>Send {amount} back by {day(view.refundDueAt)}.</li>
                </ul>
              </div>
            )}
            {view.reason && <p className="rounded-[3px] bg-turn px-5 py-4 break-words whitespace-pre-line">{view.reason}</p>}
            {view.pageUrl && (
              <a href={view.pageUrl} target="_blank" rel="noreferrer" className="self-start font-semibold underline">
                Open the page
              </a>
            )}
            {view.canRetry && (
              <label className="flex flex-col gap-1">
                <span className="font-semibold">Note for the agents (optional)</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={4000} className={`py-2.5 ${FIELD}`} />
              </label>
            )}
            <div className="flex flex-wrap gap-2.5">
              {view.canRetry && (
                <button type="button" disabled={busy} className={MAIN} onClick={() => run({ action: "retry", note }, "The agents started again.")}>
                  Try again
                </button>
              )}
              {view.canDeliver && (
                <button type="button" disabled={busy} className={BUTTON} onClick={() => run({ action: "deliver" }, "The client can see the page now.")}>
                  Show this page to the client
                </button>
              )}
              {!view.ended && (
                <button
                  type="button"
                  disabled={busy}
                  className={BUTTON}
                  onClick={() => run({ action: view.onHold ? "release" : "hold" }, view.onHold ? "The job continues." : "The job is on hold.")}
                >
                  {view.onHold ? "Let the job continue" : "Put on hold"}
                </button>
              )}
              {view.canRefund && !confirming && (
                <button type="button" disabled={busy} className={BUTTON} onClick={() => setConfirming(true)}>
                  Refund {amount}
                </button>
              )}
            </div>
            {!view.ended && (
              <p className="text-[0.9375rem]">
                {view.onHold
                  ? "You can't refund here while the job is on hold. If the bank is checking the payment, wait for its answer first."
                  : `The client sees an update when you ${view.canRetry ? "try again or " : ""}put the job on hold.`}
              </p>
            )}
            {confirming && (
              <div className="rounded-[3px] bg-turn px-5 py-4">
                <p>This pays {amount} back to the client and ends the job. The client gets an email about it, if there is an address. You can&apos;t undo it. It doesn&apos;t make a credit note yet.</p>
                <div className="mt-3.5 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    className={MAIN}
                    onClick={() => run({ action: "refund", amountCents: view.depositCents }, "The deposit is refunded, and the job has ended.")}
                  >
                    Refund {amount} and end the job
                  </button>
                  <button type="button" disabled={busy} className={BUTTON} onClick={() => setConfirming(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {message && (
          <p role="status" className="font-semibold">
            {message}
          </p>
        )}
      </div>
    </main>
  );
}
