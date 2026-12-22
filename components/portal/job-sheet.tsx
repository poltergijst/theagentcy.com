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
  if (stage === "ended") {
    return [
      { name: view.refunded ? "Deposit refunded" : "Deposit paid", mark: "done", at: paidAt ? when(paidAt) : "" },
      { name: "Job ended", mark: "done", at: "" },
    ];
  }
  if (stage === "refund") {
    return [
      { name: "Deposit paid", mark: "done", at: paidAt ? when(paidAt) : "" },
      { name: "Work stopped", mark: "done", at: "" },
      { name: "Deposit sent back", mark: "now", at: view.refundDueAt ? `By ${day(view.refundDueAt)}` : "" },
    ];
  }
  return [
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
    { name: "Second half paid", ...(stage === "accepted" ? ({ mark: "now", at: "Next" } as const) : later) },
    { name: "Files handed over", ...later },
  ];
}

function due(view: PortalView): { label: string; value: string } {
  if (view.stage === "unpaid") return { label: "First preview", value: "After your deposit" };
  if (view.stage === "ended") return { label: "Status", value: "Ended" };
  if (view.stage === "held") return { label: "Status", value: "On hold" };
  if (view.stage === "refund") return { label: "Status", value: "Stopped" };
  if (view.stage === "stopped") return { label: view.previewUrl ? "New preview" : "First preview", value: "On hold" };
  if (view.stage === "late") return { label: "First preview", value: "Later than planned" };
  if (view.stage === "changes") return { label: "New preview", value: "Being made" };
  if (view.previewAt) return { label: view.version > 1 ? "New preview" : "First preview", value: when(view.previewAt) };
  return { label: "Our aim for the first preview", value: view.dueAt ? when(view.dueAt) : "Being planned" };
}

export function JobSheet({ view }: { view: PortalView }) {
  const target = due(view);
  const narrow = "font-bold [font-stretch:82%]";
  return (
    <aside aria-label="Job sheet" className="min-w-0 flex-[1_1_340px] rounded-[3px] bg-sheet">
      <div className="flex justify-between gap-4 border-b-2 border-ink px-5 py-3.5">
        <h2 className="font-bold">Job sheet</h2>
        <span>{view.jobNumber}</span>
      </div>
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
      {view.deliverables.length > 0 && (
        <div className="border-b-2 border-dashed border-ink px-5 py-3">
          <div className="text-sm">You receive</div>
          <ul className="font-semibold">
            {view.deliverables.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      <dl className="flex flex-col gap-1 px-5 pt-3.5 pb-4.5">
        <div className="flex justify-between gap-4">
          <dt>Deposit {money(view.depositCents, view.currency)}</dt>
          <dd className="font-bold">{view.stage === "unpaid" ? "Not paid yet" : view.refunded ? "Refunded" : "Paid"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Second half {money(view.balanceCents, view.currency)}</dt>
          <dd className="font-bold">{view.stage === "done" ? "Paid" : ["ended", "refund"].includes(view.stage) ? "Not due" : view.stage === "accepted" ? "Next" : "After you accept"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Change rounds left</dt>
          <dd className="font-bold">{["accepted", "done", "ended", "refund"].includes(view.stage) ? "Closed" : view.roundsLeft}</dd>
        </div>
      </dl>
    </aside>
  );
}
