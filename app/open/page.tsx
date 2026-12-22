"use client";

import Link from "next/link";
import { useState } from "react";
import { AccessForm } from "@/components/access-form";

/** The link in an email leads here. It needs a click, because some mail programs open every link to scan it. */
export default function OpenJob() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const open = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: window.location.hash.slice(1) }),
      });
      const result = await response.json();
      if (response.ok) return window.location.replace(`/portal/${result.projectId}`);
      setProblem(result.error);
    } catch {
      setProblem("That didn't work. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-paper font-sheet text-base leading-normal text-ink">
      <header className="mx-auto max-w-[1184px] px-4 py-3 md:px-8">
        <Link href="/" className="text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          the agentcy
        </Link>
      </header>
      <main className="mx-auto max-w-[1184px] px-4 pt-3 pb-18 md:px-8 md:pt-7">
        <h1 className="text-[34px] leading-[1.06] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[50px]">
          Open your job
        </h1>
        <p className="mt-4 max-w-[620px] text-lg">
          This browser then keeps access to your job. Only do this on a device you trust.
        </p>
        <button
          type="button"
          onClick={open}
          disabled={busy}
          className="mt-5 min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white disabled:cursor-wait"
        >
          {busy ? "Opening" : "Open my job"}
        </button>
        {problem && (
          <div className="mt-8">
            <p role="alert" className="font-semibold">
              {problem}
            </p>
            <AccessForm />
          </div>
        )}
      </main>
    </div>
  );
}
