"use client";

import { useState } from "react";

/** Asks for an email with a link that opens a job in this browser. */
export function AccessForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [problem, setProblem] = useState("");

  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (state === "busy") return;
    setState("busy");
    setProblem("");
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (response.ok) return setState("sent");
      setProblem((await response.json()).error);
    } catch {
      setProblem("That didn't work. Check your connection and try again.");
    }
    setState("idle");
  };

  if (state === "sent") {
    return (
      <p role="status" className="mt-5 max-w-[620px] rounded-[3px] bg-white p-5">
        <strong>Check your email.</strong> If you ordered with {email.trim()}, a link is on its way. It works once, for 30
        minutes. Nothing after a few minutes? Check your spam folder, or{" "}
        <button type="button" onClick={() => setState("idle")} className="min-h-11 cursor-pointer font-semibold underline">
          try another address
        </button>
        .
      </p>
    );
  }
  return (
    <form onSubmit={ask} noValidate className="mt-5 flex max-w-[620px] flex-col gap-1.5 rounded-[3px] bg-white p-5">
      <label htmlFor="access-email" className="font-semibold">
        Email address you ordered with
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="access-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          maxLength={254}
          className="h-12 min-w-0 flex-[999_1_220px] rounded-md border-[1.5px] border-ink bg-white px-3.5"
        />
        <button
          type="submit"
          aria-disabled={state === "busy"}
          className="min-h-12 flex-[1_0_auto] cursor-pointer rounded-md bg-ink px-5 font-semibold text-white aria-disabled:cursor-wait"
        >
          {state === "busy" ? "Sending" : "Email me a link"}
        </button>
      </div>
      {problem && (
        <p role="alert" className="mt-2.5 rounded-[3px] bg-turn px-3.5 py-2.5 font-semibold">
          {problem}
        </p>
      )}
    </form>
  );
}
