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
      <p role="status" className="mt-5 rounded-[3px] bg-white px-5 py-3.5">
        <strong>Check your email.</strong> If you ordered with {email.trim()}, a link is on its way. It works once, for 30
        minutes.
      </p>
    );
  }
  return (
    <form onSubmit={ask} noValidate className="mt-5 max-w-[440px]">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Email address you ordered with</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          maxLength={254}
          className="h-12 rounded-md border-[1.5px] border-ink bg-white px-3.5"
        />
      </label>
      {problem && (
        <p role="alert" className="mt-2.5 rounded-[3px] bg-turn px-3.5 py-2.5 font-semibold">
          {problem}
        </p>
      )}
      <button
        type="submit"
        aria-disabled={state === "busy"}
        className="mt-3 min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait"
      >
        {state === "busy" ? "Sending" : "Email me a link"}
      </button>
    </form>
  );
}
