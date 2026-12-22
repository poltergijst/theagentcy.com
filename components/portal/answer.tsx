"use client";

import { useState } from "react";
import type { PortalView } from "@/lib/portal-view";

const MAIN = "min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white disabled:cursor-wait disabled:opacity-60 max-md:w-full";
const SECOND = "min-h-13 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5.5 font-semibold disabled:cursor-wait disabled:opacity-60 max-md:w-full";

type AnswerProps = { projectId: string; view: PortalView; onChanged: () => Promise<void> };

/** The client's answer to a preview. */
export function Answer({ projectId, view, onChanged }: AnswerProps) {
  const { openRequest, roundsLeft } = view;
  const [form, setForm] = useState<"closed" | "changes" | "accept">("closed");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const send = async (body: Record<string, unknown>) => {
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

  const alert = problem && (
    <p role="alert" className="mt-3 font-semibold">
      {problem}
    </p>
  );

  if (view.stage === "stopped") {
    return (
      <>
        <button type="button" disabled={busy} onClick={() => setForm("accept")} className={`mt-5.5 ${MAIN}`}>
          Accept the earlier version
        </button>
        {form === "accept" && <Confirm busy={busy} onYes={() => send({ action: "accept", version: view.version })} onNo={() => setForm("closed")} />}
        {alert}
      </>
    );
  }

  if (view.stage === "paused") {
    return (
      <div className="mt-5.5">
        <button type="button" disabled={busy} onClick={() => send({ action: "resume" })} className={MAIN}>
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
        <div className="mt-4.5 flex flex-wrap gap-2.5">
          {openRequest.doable.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => send({ action: "start", requestId: openRequest.id })}
              className={MAIN}
            >
              Continue with what you can do
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(openRequest.request);
              setForm("changes");
            }}
            className={SECOND}
          >
            Edit my list
          </button>
          <button type="button" disabled={busy} onClick={() => setForm("accept")} className={SECOND}>
            Accept the page as it is
          </button>
        </div>
        {form === "accept" && <Confirm busy={busy} onYes={() => send({ action: "accept", version: view.version })} onNo={() => setForm("closed")} />}
        {alert}
      </>
    );
  }

  return (
    <>
      <div className="mt-5.5 flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} onClick={() => setForm("accept")} className={MAIN}>
          Accept the page
        </button>
        {roundsLeft > 0 && (
          <button
            type="button"
            disabled={busy}
            aria-expanded={form === "changes"}
            onClick={() => setForm(form === "changes" ? "closed" : "changes")}
            className={SECOND}
          >
            Ask for changes
          </button>
        )}
      </div>
      <p className="mt-3">
        {roundsLeft > 0
          ? `You can ask for changes ${roundsLeft === 1 ? "once more" : `${roundsLeft} times`}. Accepting is final and ends the change rounds.`
          : `You've used all your change rounds.${
              view.contactEmail ? ` If something on the job sheet is still missing, write to ${view.contactEmail}.` : ""
            }`}
      </p>
      {form === "accept" && <Confirm busy={busy} onYes={() => send({ action: "accept", version: view.version })} onNo={() => setForm("closed")} />}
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
            rows={5}
            required
            maxLength={4000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full resize-y rounded-md border-[1.5px] border-ink bg-white px-3.5 py-2.5"
          />
          <button type="submit" disabled={busy} className={MAIN}>
            {busy ? "Checking your list" : "Send my changes"}
          </button>
          <span className="text-[15px] text-quiet">
            Changes have to fit the job sheet. If something doesn&apos;t, we tell you before any work starts.
          </span>
        </form>
      )}
      {alert}
    </>
  );
}

function Confirm({ busy, onYes, onNo }: { busy: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <div role="group" aria-label="Confirm" className="mt-4.5 rounded-[3px] bg-white p-4.5">
      <p className="font-semibold">Accept this version? You can&apos;t undo this or ask for changes afterwards.</p>
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} onClick={onYes} className={MAIN}>
          Yes, accept it
        </button>
        <button type="button" disabled={busy} onClick={onNo} className={SECOND}>
          Not yet
        </button>
      </div>
    </div>
  );
}
