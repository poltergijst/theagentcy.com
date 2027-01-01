"use client";

import { useState } from "react";
import { money } from "@/components/format";
import type { PortalView } from "@/lib/portal-view";

type BalanceProps = { projectId: string; view: PortalView; onChanged: () => Promise<void> };

/** The button that opens Stripe's page for the second half. */
export function Balance({ projectId, view, onChanged }: BalanceProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const result = await response.json();
      if (response.ok) {
        window.location.assign(result.paymentUrl);
        return;
      }
      setProblem(result.error);
      await onChanged();
    } catch {
      setProblem("We couldn't reach the server. Nothing was charged. Please try again.");
    }
    setBusy(false);
  };

  return (
    <div className="mt-5.5">
      <button
        type="button"
        aria-disabled={busy}
        onClick={pay}
        className="min-h-13 cursor-pointer rounded-md bg-ink px-5.5 font-bold text-white aria-disabled:cursor-wait aria-disabled:opacity-60 max-md:w-full"
      >
        {busy ? "Opening Stripe" : `Pay ${money(view.balanceCents, view.currency)}`}
      </button>
      {problem && (
        <p role="alert" className="mt-3 font-semibold">
          {problem}
        </p>
      )}
    </div>
  );
}
