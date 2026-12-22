"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "@/components/format";
import type { PortalView } from "@/lib/portal-view";

const MAIN = "min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";
const SECOND = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5.5 font-semibold aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full";

type AnswerProps = { projectId: string; view: PortalView; onChanged: () => Promise<void> };

/** The client's answer to a preview. */
export function Answer({ projectId, view, onChanged }: AnswerProps) {
  const { openRequest, roundsLeft } = view;
  const [form, setForm] = useState<"closed" | "changes" | "accept">("closed");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const send = async (body: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, ...body }),
      });
      if (!response.ok) setProblem((await response.json()).error);
      else setForm("closed");
      if (response.ok || response.status === 409) await onChanged();
    } catch {
      setProblem("We couldn't reach the server, so we don't know if that arrived. Reload the page before you try again.");
    }
    setBusy(false);
  };

  // The buttons come back after "Not yet", and so does the place of the keyboard.
  const list = useRef<HTMLTextAreaElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    setForm("closed");
    setTimeout(() => acceptButton.current?.focus());
  };

  const confirm = form === "accept" && (
    <Confirm busy={busy} view={view} onYes={() => send({ action: "accept", version: view.version })} onNo={cancel} />
  );
  const alert = problem && (
    <p role="alert" className="mt-3 font-semibold">
      {problem}
    </p>
  );

  if (view.stage === "stopped") {
    return (
      <>
        {confirm || (
          <button ref={acceptButton} type="button" aria-disabled={busy} onClick={() => setForm("accept")} className={`mt-5.5 ${MAIN}`}>
            Accept the earlier version
          </button>
        )}
        {alert}
      </>
    );
  }

  if (view.stage === "paused") {
    return (
      <div className="mt-5.5">
        <button type="button" aria-disabled={busy} onClick={() => send({ action: "resume" })} className={MAIN}>
          Continue with my page
        </button>
        {alert}
      </div>
    );
  }

  if (openRequest && form !== "changes") {
    return (
      <>
        <div className="mt-4.5 flex flex-col gap-3 rounded-[3px] bg-white px-4.5 py-4">
          {openRequest.doable.length > 0 && (
            <div>
              <strong>We can do:</strong>
              <ul className="list-disc pl-5">{openRequest.doable.map((text, i) => <li key={i}>{text}</li>)}</ul>
            </div>
          )}
          <div>
            <strong>Not on the job sheet:</strong>
            <ul className="list-disc pl-5">
              {openRequest.outside.map((item, i) => (
                <li key={i}>
                  {item.text}
                  {item.reason && <span className="block text-quiet">{item.reason}</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
        {confirm || (
        <div className="mt-4.5 flex flex-wrap gap-2.5">
          {openRequest.doable.length > 0 && (
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => send({ action: "start", requestId: openRequest.id })}
              className={MAIN}
            >
              Make only the changes that fit
            </button>
          )}
          <button
            type="button"
            aria-disabled={busy}
            onClick={() => {
              setDraft(openRequest.request);
              setForm("changes");
              setTimeout(() => list.current?.focus());
            }}
            className={SECOND}
          >
            Edit my list
          </button>
          <button ref={acceptButton} type="button" aria-disabled={busy} onClick={() => setForm("accept")} className={SECOND}>
            Accept the page as it is
          </button>
        </div>
        )}
        {!confirm && openRequest.doable.length > 0 && (
          <p className="mt-3">
            Making the changes that fit uses {roundsLeft === 1 ? "your last change round" : `1 of your ${roundsLeft} change rounds`}.
          </p>
        )}
        {alert}
      </>
    );
  }

  return (
    <>
      {confirm || (
      <div className="mt-5.5 flex flex-wrap gap-2.5">
        <button ref={acceptButton} type="button" aria-disabled={busy} onClick={() => setForm("accept")} className={MAIN}>
          Accept the page
        </button>
        {roundsLeft > 0 && (
          <button
            type="button"
            aria-disabled={busy}
            aria-expanded={form === "changes"}
            onClick={() => setForm(form === "changes" ? "closed" : "changes")}
            className={SECOND}
          >
            Ask for changes
          </button>
        )}
      </div>
      )}
      {!confirm && (
      <p className="mt-3">
        {roundsLeft > 0
          ? `You can ask for changes ${roundsLeft === 1 ? "once more" : `${roundsLeft} times`}. Accepting the page is final, and the second half of ${money(view.balanceCents, view.currency)} is then due.`
          : `You've used all your change rounds.${
              view.contactEmail ? ` If something on the job sheet is still missing, write to ${view.contactEmail}.` : ""
            }`}
      </p>
      )}
      {form === "changes" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send({ action: "changes", request: draft });
          }}
          className="mt-4.5 flex flex-col items-start gap-2 rounded-[3px] bg-white p-4.5"
        >
          <label htmlFor="changes" className="font-semibold">
            What should be different, and where? Put everything in one list.
          </label>
          <textarea
            id="changes"
            ref={list}
            rows={5}
            required
            maxLength={4000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full resize-y rounded-md border-[1.5px] border-ink bg-white px-3.5 py-2.5"
          />
          <button type="submit" aria-disabled={busy} className={MAIN}>
            {busy ? "Checking your list" : "Send my changes"}
          </button>
          <span className="text-[0.9375rem] text-quiet">
            Changes have to fit the job sheet. If something doesn&apos;t, we tell you before any work starts.
          </span>
        </form>
      )}
      {alert}
    </>
  );
}

type ConfirmProps = { busy: boolean; view: PortalView; onYes: () => void; onNo: () => void };

function Confirm({ busy, view, onYes, onNo }: ConfirmProps) {
  // The button that opened this is gone, so the keyboard continues here.
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => question.current?.focus(), []);
  return (
    <div role="group" aria-label="Confirm" className="mt-4.5 rounded-[3px] bg-white p-4.5">
      <p ref={question} tabIndex={-1} className="font-semibold outline-none">
        {view.stage === "stopped" ? "Accept the earlier version, without your last changes?" : "Accept this version?"} The second
        half of {money(view.balanceCents, view.currency)} is then due. You can&apos;t undo this or ask for changes afterwards.
      </p>
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" aria-disabled={busy} onClick={onYes} className={MAIN}>
          Yes, accept it
        </button>
        <button type="button" aria-disabled={busy} onClick={onNo} className={SECOND}>
          Not yet
        </button>
      </div>
    </div>
  );
}
