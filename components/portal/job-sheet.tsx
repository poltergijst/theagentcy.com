import { day, money, when } from "@/components/format";
import { Mark } from "@/components/portal/mark";
import type { Mark as MarkName, PortalView } from "@/lib/portal-view";

function route(view: PortalView): { name: string; mark: MarkName; at: string }[] {
  const { stage, paidAt, previewAt, acceptedAt } = view;
  const paid = stage !== "unpaid";
  const stopped = ["stopped", "held"].includes(stage);
  const done = stage === "done";
  const accepted = stage === "accepted" || done;
  const ready = accepted || stage === "review" || stage === "paused";
  const later = { mark: done ? "done" : "wait", at: "" } as const;
  const ordered = { name: "Job sheet accepted", mark: "done", at: view.orderedAt ? when(view.orderedAt) : "" } as const;
  if (stage === "ended") {
    return [
      ordered,
      { name: "Deposit paid", mark: "done", at: paidAt ? when(paidAt) : "" },
      ...(view.refunded
        ? [{ name: "Deposit refunded", mark: "done", at: view.refundedAt ? when(view.refundedAt) : "" } as const]
        : []),
      { name: "Job ended", mark: "done", at: "" },
    ];
  }
  if (stage === "refund") {
    return [
      ordered,
      { name: "Deposit paid", mark: "done", at: paidAt ? when(paidAt) : "" },
      { name: "Work stopped", mark: "done", at: "" },
      { name: "Deposit sent back", mark: "now", at: view.refundDueAt ? `By ${day(view.refundDueAt)}` : "" },
    ];
  }
  return [
    ...(paid ? [ordered] : []),
    { name: "Deposit paid", mark: paid ? "done" : "now", at: paid ? (paidAt ? when(paidAt) : "") : "Not yet" },
    {
      name: view.version > 1 || (stopped && view.previewUrl) ? "New preview" : "First preview",
      mark: ready ? "done" : stopped ? "stop" : paid ? "now" : "wait",
      at: ready ? (previewAt ? when(previewAt) : "") : stopped ? "On hold" : paid ? "Now" : "",
    },
    {
      name: "Page accepted",
      mark: accepted ? "done" : stage === "paused" ? "stop" : ready ? "now" : "wait",
      at: accepted ? (acceptedAt ? when(acceptedAt) : "") : stage === "paused" ? "Paused" : ready ? "Your turn" : "",
    },
    { name: "Second half paid", ...(stage === "accepted" ? ({ mark: "now", at: view.payment === "processing" ? "On its way" : "Your turn" } as const) : later) },
    { name: "Page online", ...(done && !view.live ? ({ mark: "now", at: "Now" } as const) : later) },
  ];
}

export function due(view: PortalView): { label: string; value: string } {
  if (view.stage === "unpaid") return { label: "First preview", value: "After your deposit" };
  if (view.stage === "ended") {
    return view.refundedAt ? { label: "Refund sent on", value: day(view.refundedAt) } : { label: "Status", value: "Ended" };
  }
  if (view.stage === "held") return { label: "Status", value: "On hold" };
  if (view.stage === "refund") {
    return { label: "Refund sent by", value: view.refundDueAt ? day(view.refundDueAt) : "Being checked" };
  }
  if (view.stage === "stopped") return { label: view.previewUrl ? "New preview" : "First preview", value: "On hold" };
  if (view.stage === "late") return { label: "First preview", value: "Later than planned" };
  if (view.stage === "changes") return { label: "New preview", value: "Being made" };
  if (view.previewAt) return { label: view.version > 1 ? "New preview" : "First preview", value: when(view.previewAt) };
  return { label: "Our aim for the first preview", value: view.dueAt ? when(view.dueAt) : "Being planned" };
}

type JobSheetProps = {
  view: PortalView;
  /** Only for the owner. */
  client?: { name: string; email: string };
};

export function JobSheet({ view, client }: JobSheetProps) {
  const target = due(view);
  const narrow = "font-bold [font-stretch:82%]";
  const list = (label: string, items: string[], line: string) =>
    items.length > 0 && (
      <div className={`${line} border-ink px-5 py-3`}>
        <div className="text-sm">{label}</div>
        <ul className="font-semibold break-words">
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <aside id="sheet" aria-label="Job sheet" className="min-w-0 flex-[1_1_340px] rounded-[3px] bg-sheet">
      <div className="flex justify-between gap-4 border-b-2 border-ink px-5 py-3.5">
        <h2 className="font-bold">Job sheet</h2>
        <span>{view.jobNumber}</span>
      </div>
      {client && (
        <div className="border-b-[1.5px] border-ink px-5 pt-2.5 pb-3">
          <div className="text-sm">Client</div>
          <div className="font-semibold break-words">{client.name || "No name yet"}</div>
          <div className="[overflow-wrap:anywhere]">
            {client.email ? (
              <a href={`mailto:${client.email}`} className="inline-flex min-h-11 items-center underline">
                {client.email}
              </a>
            ) : (
              "No email address yet"
            )}
          </div>
        </div>
      )}
      <div className="border-b-[1.5px] border-ink px-5 pt-3.5 pb-4">
        <div className="text-sm">Job</div>
        <div className={`mt-0.5 text-[1.625rem] leading-[1.12] break-words ${narrow}`}>{view.jobTitle}</div>
      </div>
      <div className="border-b-[1.5px] border-ink px-5 pt-2.5 pb-3.5">
        <div className="text-sm">{target.label}</div>
        <div className={`text-[2rem] leading-[2.375rem] ${narrow}`}>{target.value}</div>
      </div>
      <ol aria-label="Route" className="flex flex-col gap-2 border-b-[1.5px] border-ink px-5 py-3.5">
        {route(view).map((stop) => (
          <li
            key={stop.name}
            className={`flex items-start gap-3 ${stop.mark === "now" || stop.mark === "stop" ? "font-bold" : ""}`}
          >
            <Mark name={stop.mark} />
            <span className="flex-auto">{stop.name}</span>
            <span className="whitespace-nowrap">{stop.at || (stop.mark === "done" ? "Done" : <span className="sr-only">Not yet</span>)}</span>
          </li>
        ))}
      </ol>
      {list("You receive", view.deliverables, "border-b-[1.5px]")}
      {list("Always included", view.included, "border-b-[1.5px]")}
      {list("Not included", view.excluded, "border-b-2 border-dashed")}
      <dl className="flex flex-col gap-1 px-5 pt-3.5">
        <div className="flex justify-between gap-4">
          <dt>Deposit {money(view.depositCents, view.currency)}</dt>
          <dd className="font-bold">{view.stage === "unpaid" ? "Not paid yet" : view.refunded ? "Refunded" : view.stage === "refund" ? "To be sent back" : "Paid"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Second half {money(view.balanceCents, view.currency)}</dt>
          <dd className="font-bold">{view.stage === "done" ? "Paid" : ["ended", "refund"].includes(view.stage) ? "Not due" : view.stage === "accepted" ? (view.payment === "processing" ? "On its way" : "Your turn") : "After you accept"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Change rounds left</dt>
          <dd className="font-bold">{["accepted", "done", "ended", "refund"].includes(view.stage) ? "Closed" : view.roundsLeft}</dd>
        </div>
      </dl>
      <p className="px-5 pt-2 pb-4.5 text-sm">Both payments are without VAT.</p>
    </aside>
  );
}
