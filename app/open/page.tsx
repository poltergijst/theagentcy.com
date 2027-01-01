"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { AccessForm } from "@/components/access-form";
import { BRAND } from "@/lib/offer";

/** The link in an email leads here. It needs a click, because some mail programs open every link to scan it. */
const onHash = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};

export default function OpenJob() {
  // Without a link from an email there is nothing to open, so the page asks for the address at once.
  const hasLink = useSyncExternalStore(onHash, () => window.location.hash.length > 1, () => true);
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
        <Link href="/" className="inline-block text-2xl leading-11 font-bold tracking-[-0.02em] [font-stretch:112%]">
          {BRAND}
        </Link>
      </header>
      <main className="mx-auto max-w-[1184px] px-4 pt-3 pb-18 md:px-8 md:pt-7">
        <h1 className="text-[2.125rem] leading-[1.06] font-bold tracking-[-0.03em] text-balance [font-stretch:112%] md:text-[3.125rem]">
          Open your job
        </h1>
        {hasLink ? (
          <>
        <p className="mt-4 max-w-[620px] text-lg">
          This browser then keeps access to your job. Only do this on a device you trust.
        </p>
        <button
          type="button"
          onClick={open}
          aria-disabled={busy}
          className="mt-5 min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait"
        >
          {busy ? "Opening" : "Open my job"}
        </button>
          </>
        ) : (
          <>
            <p className="mt-4 max-w-[620px] text-lg">
              You sign in with a link we email you, not with a password. A link works once, for 30 minutes, so ask for a
              new one whenever you need it.
            </p>
            <AccessForm />
            <p className="mt-5">
              Haven&apos;t paid a deposit yet?{" "}
              <Link href="/" className="font-semibold underline">
                Continue in the chat
              </Link>{" "}
              on the device you started on.
            </p>
          </>
        )}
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
