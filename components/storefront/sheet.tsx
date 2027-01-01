"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "@/components/format";
import { PROMISES, REFUND_NOTE, SERVICES } from "@/lib/offer";
import type { Buyer, Sheet } from "@/lib/quote";

const ROW = "border-b-[1.5px] border-ink px-5 pt-2.5 pb-3";
const BIG = "text-[2rem] leading-[2.375rem] font-bold [font-stretch:82%]";

type SheetProps = { sheet: Sheet; projectId: string | null; onRefused: (started: boolean, reason: string) => void };

/** `notice` says why the sheet is suddenly another one. It takes the keyboard, because the form it was in is new. */
export function JobSheet({ sheet, projectId, onRefused, notice }: SheetProps & { notice: { text: string } | null }) {
  // Kept here, so that a new quote doesn't throw away what the client filled in.
  const [buyer, setBuyer] = useState<Buyer>({ name: "", address: "", number: "", email: "" });
  const noticed = useRef<HTMLParagraphElement>(null);
  useEffect(() => noticed.current?.focus(), [notice]);
  const { quoteId, facts, deliverables } = sheet;
  const list = (label: string, items: string[], className = "") => (
    <div className={`${ROW} ${className}`}>
      <div className="text-sm">{label}</div>
      <ul className="font-semibold break-words">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <section
      id="sheet"
      aria-label="Job sheet"
      className={`flex min-w-0 flex-col rounded-[3px] bg-sheet max-md:basis-full ${
        quoteId ? "flex-[999_1_700px] self-start" : "flex-[1_1_360px]"
      }`}
    >
      <div className="flex justify-between gap-4 border-b-2 border-ink px-5 py-3.5">
        <h2 className="font-bold">Job sheet</h2>
        <span role="status">
          {quoteId ? "Ready for you to accept" : sheet.job ? "Being filled in" : "Nothing agreed yet"}
        </span>
      </div>
      {notice && (
        <p ref={noticed} tabIndex={-1} role="alert" className="bg-turn px-5 py-3.5 font-semibold outline-none">
          {notice.text}
        </p>
      )}
      <div className="min-h-[3.875rem] border-b-[1.5px] border-ink px-5 pt-3.5 pb-4">
        <div className="text-sm">Job</div>
        <div
          className={`mt-0.5 text-[1.625rem] leading-[1.12] font-bold break-words [font-stretch:82%] ${
            quoteId ? "md:text-[2.125rem]" : ""
          }`}
        >
          {sheet.job}
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] border-b-[1.5px] border-ink">
        <div className="border-r-[1.5px] border-ink px-5 pt-2.5 pb-3.5">
          <div className="text-sm">Price without VAT</div>
          <div className={BIG}>{money(sheet.priceCents || SERVICES.landing_page.priceCents, sheet.currency)}</div>
        </div>
        <div className="px-5 pt-2.5 pb-3.5">
          <div className="text-sm">Preview, we aim for</div>
          <div className={BIG}>{PROMISES.previewHours} hours</div>
        </div>
      </div>
      <div className={quoteId ? "grid md:grid-cols-2" : ""}>
        <div className={ROW}>
          <div className="text-sm">Made for</div>
          <div className="min-h-6 font-semibold break-words">{sheet.audience}</div>
        </div>
        <div className={ROW}>
          <div className="text-sm">It should get people to</div>
          <div className="min-h-6 font-semibold break-words">{sheet.goal}</div>
        </div>
        {sheet.language && (
          <div className={`${ROW} ${quoteId ? "md:col-span-2" : ""}`}>
            <div className="text-sm">Page language</div>
            <div className="font-semibold">{sheet.language}</div>
          </div>
        )}
        {deliverables.length > 0 && list("You receive", deliverables)}
        {list("Always included", PROMISES.included)}
        {facts.length > 0 && list("Facts we use on the page. Check them.", facts)}
        {/* Fills the row when it stands alone in it. */}
        {list("Not included", PROMISES.excluded, quoteId && facts.length > 0 !== deliverables.length > 0 ? "md:col-span-2" : "")}
      </div>
      {quoteId && projectId ? (
        // A new quote starts with the boxes unticked, because it has to be accepted again.
        <Accept
          key={quoteId}
          sheet={sheet}
          quoteId={quoteId}
          projectId={projectId}
          buyer={buyer}
          setBuyer={setBuyer}
          onRefused={onRefused}
        />
      ) : (
        <p className="px-5 pt-4 pb-5 text-[0.9375rem]">
          The rest fills in while you talk. You pay nothing until it&apos;s complete and you agree with it.
        </p>
      )}
    </section>
  );
}

type AcceptProps = SheetProps & { quoteId: string; projectId: string; buyer: Buyer; setBuyer: (buyer: Buyer) => void };

function Accept({ sheet, quoteId, projectId, buyer, setBuyer, onRefused }: AcceptProps) {
  const [agreed, setAgreed] = useState(false);
  const [buyerConfirmed, setBuyerConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [checked, setChecked] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const half = money(sheet.priceCents / 2, sheet.currency);

  // Shown next to the fields after the first try, and gone as soon as a field is right.
  const wrong = {
    name: !buyer.name.trim() && "Fill in your business name.",
    email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.email.trim()) && "Fill in an email address like name@example.com.",
    address: !buyer.address.trim() && "Fill in your business address.",
    number: !buyer.number.trim() && "Fill in your VAT number or registration number.",
    agreed: !agreed && "Tick this box to continue.",
    buyerConfirmed: Boolean(PROMISES.buyerCondition) && !buyerConfirmed && "Tick this box to continue.",
  };

  const accept = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    const first = Object.entries(wrong).find(([, text]) => text)?.[0];
    if (first) {
      form.current?.querySelector<HTMLElement>(`#accept-${first}`)?.focus();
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
      if (result.changed || result.started) onRefused(Boolean(result.started), result.error);
    } catch {
      setProblem("We couldn't open the payment page. Nothing was charged. Please try again.");
    }
    setBusy(false);
  };

  const error = (key: keyof typeof wrong) =>
    checked && wrong[key] ? (
      <span id={`accept-${key}-error`} className="mt-1 rounded-[3px] bg-turn px-2.5 py-1 font-semibold">
        {wrong[key]}
      </span>
    ) : null;
  const describe = (key: keyof typeof wrong) => ({
    id: `accept-${key}`,
    "aria-required": true,
    "aria-invalid": checked && Boolean(wrong[key]),
    "aria-describedby": checked && wrong[key] ? `accept-${key}-error` : undefined,
  });

  const field = (key: keyof Buyer, label: string, autoComplete: string) => {
    const Field = key === "address" ? "textarea" : "input";
    return (
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1">
        <label htmlFor={`accept-${key}`} className="font-semibold">
          {label}
        </label>
        <Field
          {...describe(key)}
          {...(key === "address" ? { rows: 2 } : { type: key === "email" ? "email" : "text" })}
          value={buyer[key]}
          onChange={(e: { target: { value: string } }) => setBuyer({ ...buyer, [key]: e.target.value })}
          autoComplete={autoComplete}
          maxLength={300}
          className="min-h-12 rounded-md border-[1.5px] border-ink bg-white px-3.5 py-2.5"
        />
        {error(key)}
      </div>
    );
  };

  const box = (key: "agreed" | "buyerConfirmed", label: React.ReactNode, on: boolean, set: (value: boolean) => void) => (
    <div className="flex flex-col">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
        <input
          {...describe(key)}
          type="checkbox"
          checked={on}
          onChange={(e) => set(e.target.checked)}
          className="size-6 flex-none accent-ink"
        />
        <span>{label}</span>
      </label>
      {error(key)}
    </div>
  );

  const row = (label: string, amount: string) => (
    <div className="flex justify-between gap-4">
      <dt>{label}</dt>
      <dd className="text-right font-bold">{amount}</dd>
    </div>
  );

  return (
    <form ref={form} onSubmit={accept} noValidate>
      <div className="px-5 pt-4 pb-4.5">
        <h3 className="text-lg font-bold">Your business, for the agreement and the invoice</h3>
        <div className="mt-2.5 flex flex-wrap items-start gap-x-5 gap-y-3">
          {field("name", "Business name", "organization")}
          {field("email", "Email address for your preview and job link", "email")}
          {field("address", "Business address, with country", "street-address")}
          {field("number", "VAT or registration number", "off")}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-x-10 gap-y-3.5 border-t-2 border-dashed border-ink px-5 pt-4 pb-5">
        <div className="flex-[1_1_260px]">
          <dl className="flex flex-col gap-1">
            {row("Deposit, half the price", half)}
            {/* Story 13 adds VAT. Until then checkout charges none, and the sheet has to say so. */}
            {row("VAT", "None added")}
            <div className="mt-1 flex items-baseline justify-between gap-4 border-t-[1.5px] border-ink pt-1.5 font-bold">
              <dt>You pay now</dt>
              <dd className={BIG}>{half}</dd>
            </div>
            {row("After you accept the page, without VAT", half)}
            {row("Total for the whole job, without VAT", money(sheet.priceCents, sheet.currency))}
          </dl>
          {REFUND_NOTE && <p className="mt-2">{REFUND_NOTE}</p>}
        </div>
        <div className="min-w-0 flex-[1_1_260px]">
          {box(
            "agreed",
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
          {PROMISES.buyerCondition && box("buyerConfirmed", PROMISES.buyerCondition, buyerConfirmed, setBuyerConfirmed)}
          <button
            type="submit"
            aria-disabled={busy}
            className="mt-2.5 min-h-[3.375rem] w-full cursor-pointer rounded-md bg-ink text-lg font-bold text-white aria-disabled:cursor-wait"
          >
            {busy ? "Opening the payment page" : `Accept and pay ${half}`}
          </button>
          {problem && (
            <p role="alert" className="mt-2.5 rounded-[3px] bg-turn px-3.5 py-2.5 font-semibold">
              {problem}
            </p>
          )}
          <p className="mt-3 text-[0.9375rem]">
            You pay on Stripe&apos;s page. Work starts when the payment is confirmed.
          </p>
        </div>
      </div>
    </form>
  );
}
