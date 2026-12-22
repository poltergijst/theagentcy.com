"use client";

import { useState } from "react";
import { money } from "@/components/format";
import { PROMISES, SERVICES } from "@/lib/offer";
import type { Buyer, Sheet } from "@/lib/quote";

const ROW = "border-b-[1.5px] border-ink px-5 pt-2.5 pb-3";
const BIG = "min-h-[38px] text-[32px] leading-[38px] font-bold [font-stretch:82%]";

type SheetProps = { sheet: Sheet; projectId: string | null; onRefused: (started: boolean) => void };

export function JobSheet({ sheet, projectId, onRefused }: SheetProps) {
  const { quoteId } = sheet;
  const started = Boolean(sheet.job);
  return (
    <section id="sheet" aria-label="Job sheet" className="flex min-w-0 flex-[1_1_360px] flex-col rounded-[3px] bg-sheet">
      <div className="flex justify-between gap-4 border-b-2 border-ink px-5 py-3.5">
        <h2 className="font-bold">Job sheet</h2>
        <span>{quoteId ? "Ready for you to accept" : started ? "Being filled in" : "Empty"}</span>
      </div>
      <div className="min-h-[62px] border-b-[1.5px] border-ink px-5 pt-3.5 pb-4">
        <div className="text-sm">Job</div>
        <div className="mt-0.5 text-[26px] leading-[1.12] font-bold break-words [font-stretch:82%]">{sheet.job}</div>
      </div>
      <div className={ROW}>
        <div className="text-sm">Made for</div>
        <div className="font-semibold">{sheet.audience}</div>
      </div>
      <div className={ROW}>
        <div className="text-sm">It should get people to</div>
        <div className="font-semibold">{sheet.goal}</div>
      </div>
      <div className={`flex-auto ${ROW}`}>
        <div className="text-sm">You receive</div>
        <ul className="font-semibold">
          {sheet.deliverables.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </div>
      {sheet.facts.length > 0 && (
        <div className={ROW}>
          <div className="text-sm">Facts we use on the page. Check them.</div>
          <ul className="font-semibold break-words">
            {sheet.facts.map((fact, i) => (
              <li key={i}>{fact}</li>
            ))}
          </ul>
        </div>
      )}
      {quoteId && (
        <>
          <div className={ROW}>
            <div className="text-sm">Always included</div>
            <ul className="font-semibold">{PROMISES.included.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
          <div className={ROW}>
            <div className="text-sm">Not included</div>
            <ul className="font-semibold">{PROMISES.excluded.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        </>
      )}
      <div className="grid grid-cols-2 border-b-2 border-dashed border-ink">
        <div className="border-r-[1.5px] border-ink px-5 pt-2.5 pb-3.5">
          <div className="text-sm">Price without VAT</div>
          <div className={BIG}>
            {started && money(sheet.priceCents || SERVICES.landing_page.priceCents, sheet.currency)}
          </div>
        </div>
        <div className="px-5 pt-2.5 pb-3.5">
          <div className="text-sm">Our aim for the first preview</div>
          <div className={BIG}>{started && `${PROMISES.previewHours} hours`}</div>
        </div>
      </div>
      <div className="px-5 pt-4 pb-5">
        {quoteId && projectId ? (
          // A new quote starts with empty boxes, because it has to be accepted again.
          <Accept key={quoteId} sheet={sheet} quoteId={quoteId} projectId={projectId} onRefused={onRefused} />
        ) : (
          <p className="text-[15px]">
            This sheet fills in while you talk. You pay nothing until it&apos;s complete and you agree with it.
          </p>
        )}
      </div>
    </section>
  );
}

function Accept({ sheet, quoteId, projectId, onRefused }: SheetProps & { quoteId: string; projectId: string }) {
  const [agreed, setAgreed] = useState(false);
  const [buyerConfirmed, setBuyerConfirmed] = useState(false);
  const [buyer, setBuyer] = useState<Buyer>({ name: "", address: "", number: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const half = money(sheet.priceCents / 2, sheet.currency);
  const complete = agreed && (buyerConfirmed || !PROMISES.buyerCondition);

  const accept = async () => {
    if (busy) return;
    if (!complete) {
      setProblem(PROMISES.buyerCondition ? "Tick both boxes to continue." : "Tick the box to continue.");
      return;
    }
    if (Object.values(buyer).some((value) => !value.trim())) {
      setProblem("Fill in your business name, address, VAT or registration number and email address.");
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, quoteId, agreed, buyerConfirmed, buyer }),
      });
      const result = await response.json();
      if (response.ok && result.paymentUrl) {
        window.location.assign(result.paymentUrl);
        return;
      }
      setProblem(result.error);
      if (result.changed || result.started) onRefused(Boolean(result.started));
    } catch {
      setProblem("We couldn't open the payment page. Nothing was charged. Please try again.");
    }
    setBusy(false);
  };

  const field = (key: keyof Buyer, label: string, autoComplete: string) => (
    <label className="flex flex-col gap-1">
      <span className="font-semibold">{label}</span>
      <input
        type={key === "email" ? "email" : "text"}
        value={buyer[key]}
        onChange={(e) => setBuyer({ ...buyer, [key]: e.target.value })}
        autoComplete={autoComplete}
        maxLength={300}
        className="h-12 rounded-md border-[1.5px] border-ink bg-white px-3.5"
      />
    </label>
  );

  const box = (label: React.ReactNode, checked: boolean, set: (value: boolean) => void) => (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => set(e.target.checked)}
        className="size-6 flex-none accent-ink"
      />
      <span>{label}</span>
    </label>
  );

  return (
    <>
      <dl className="flex flex-col gap-1">
        <div className="flex justify-between gap-4">
          <dt>Deposit</dt>
          <dd className="font-bold">{half}</dd>
        </div>
        {/* Story 13 adds VAT. Until then checkout charges none, and the sheet has to say so. */}
        <div className="flex justify-between gap-4">
          <dt>VAT</dt>
          <dd className="font-bold">None added</dd>
        </div>
        <div className="flex justify-between gap-4 text-lg font-bold">
          <dt>You pay now</dt>
          <dd>{half}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>After you accept the page</dt>
          <dd className="font-bold">{half}</dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-col gap-3">
        {field("name", "Business name", "organization")}
        {field("address", "Business address", "street-address")}
        {field("number", "VAT or registration number", "off")}
        {field("email", "Email address", "email")}
      </div>
      <div className="mt-3.5 mb-2.5">
        {box(
          PROMISES.terms ? (
            <>
              I agree to this job sheet and the{" "}
              <a href={PROMISES.terms.url} className="font-semibold underline">
                terms
              </a>
            </>
          ) : (
            "I agree to this job sheet"
          ),
          agreed,
          setAgreed
        )}
        {PROMISES.buyerCondition && box(PROMISES.buyerCondition, buyerConfirmed, setBuyerConfirmed)}
      </div>
      <button
        type="button"
        onClick={accept}
        disabled={busy}
        className="min-h-[54px] w-full cursor-pointer rounded-md bg-ink text-lg font-bold text-white disabled:cursor-wait"
      >
        {busy ? "Opening the payment page" : `Accept and pay ${half}`}
      </button>
      {problem && !(complete && problem.startsWith("Tick")) && (
        <p role="alert" className="mt-2.5 rounded-[3px] bg-turn px-3.5 py-2.5 font-semibold">
          {problem}
        </p>
      )}
      <p className="mt-3 text-[15px]">You pay on Stripe&apos;s page. Work starts when the payment is confirmed.</p>
    </>
  );
}
