"use client";

import { useRef, useState } from "react";
import { money } from "@/components/format";
import type { PortalView } from "@/lib/portal-view";

const MAIN = "min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";

type RefundProps = { projectId: string; view: PortalView; onChanged: () => Promise<void> };

/** The choice to stop and get the deposit back, when the first preview takes too long. */
export function Refund({ projectId, view, onChanged }: RefundProps) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const amount = money(view.depositCents, view.currency);
  const second = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5.5 font-semibold aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";

  // The keyboard moves to the question, and back to the button after "Keep waiting".
  const question = useRef<HTMLParagraphElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const choose = (next: boolean) => {
    setSure(next);
    setTimeout(() => (next ? question : button).current?.focus());
  };

  const ask = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, action: "refund" }),
      });
      if (!response.ok) setProblem((await response.json()).error);
      await onChanged();
    } catch {
      setProblem("We couldn't reach the server. Reload the page before you try again.");
    }
    setBusy(false);
  };

  return (
    <div className="mt-6 border-t-[1.5px] border-ink pt-4.5">
      <p ref={question} tabIndex={-1} className="max-w-[600px] outline-none">
        {sure
          ? `We then stop the work, and you don't get the page. You get your whole deposit of ${amount} back.`
          : "Your first preview takes much longer than we aim for. You can keep waiting, or stop and get your whole deposit back."}
      </p>
      <div className="mt-3.5 flex flex-wrap gap-2.5">
        {sure ? (
          // "Keep waiting" comes first, so a double click on the first button can't stop the job.
          <>
            <button key="wait" type="button" onClick={() => !busy && choose(false)} className={second}>
              Keep waiting
            </button>
            <button key="stop" type="button" aria-disabled={busy} onClick={ask} className={MAIN}>
              {busy ? "Sending" : "Stop and refund me"}
            </button>
          </>
        ) : (
          <button key="ask" ref={button} type="button" onClick={() => choose(true)} className={second}>
            Ask for a refund
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="mt-3 font-semibold">
          {problem}
        </p>
      )}
    </div>
  );
}
