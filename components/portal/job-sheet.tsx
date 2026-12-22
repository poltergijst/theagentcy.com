import { money, when } from "@/components/format";
import { Mark } from "@/components/portal/mark";
import type { Mark as MarkName, PortalView } from "@/lib/portal-view";

function route(view: PortalView): { name: string; mark: MarkName; at: string }[] {
  const { stage, paidAt, previewAt } = view;
  const paid = stage !== "unpaid";
  const ready = stage === "review" || stage === "done";
  const accepted = stage === "done";
  const later = { mark: accepted ? "done" : "wait", at: "" } as const;
  return [
    { name: "Deposit paid", mark: paid ? "done" : "now", at: paid ? (paidAt ? when(paidAt) : "") : "Not yet" },
    {
      name: "First preview",
      mark: ready ? "done" : stage === "stopped" ? "stop" : paid ? "now" : "wait",
      at: ready ? (previewAt ? when(previewAt) : "") : stage === "stopped" ? "On hold" : paid ? "Now" : "",
    },
    { name: "Page accepted", ...(stage === "review" ? ({ mark: "now", at: "Your turn" } as const) : later) },
    { name: "Second half paid", ...later },
    { name: "Files handed over", ...later },
  ];
}

function due(view: PortalView): { label: string; value: string } {
  if (view.stage === "unpaid") return { label: "First preview", value: "After your deposit" };
  if (view.stage === "stopped") return { label: "First preview", value: "On hold" };
  if (view.stage === "late") return { label: "First preview", value: "Later than planned" };
  if (view.previewAt) return { label: "First preview", value: when(view.previewAt) };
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
        <div className={`mt-0.5 text-[26px] leading-[1.12] break-words ${narrow}`}>{view.jobTitle}</div>
      </div>
      <div className="border-b-[1.5px] border-ink px-5 pt-2.5 pb-3.5">
        <div className="text-sm">{target.label}</div>
        <div className={`text-[32px] leading-[38px] ${narrow}`}>{target.value}</div>
      </div>
      <ol aria-label="Route" className="flex flex-col gap-2 border-b-[1.5px] border-ink px-5 py-3.5">
        {route(view).map((stop) => (
          <li
            key={stop.name}
            className={`flex items-start gap-3 ${stop.mark === "now" || stop.mark === "stop" ? "font-bold" : ""}`}
          >
            <Mark name={stop.mark} />
            <span className="flex-auto">{stop.name}</span>
            <span className="whitespace-nowrap">{stop.at || (stop.mark === "done" ? "Done" : "")}</span>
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
          <dd className="font-bold">{view.stage === "unpaid" ? "Not paid yet" : "Paid"}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>Final payment {money(view.balanceCents, view.currency)}</dt>
          <dd className="font-bold">{view.stage === "done" ? "Paid" : "After you accept"}</dd>
        </div>
      </dl>
    </aside>
  );
}
