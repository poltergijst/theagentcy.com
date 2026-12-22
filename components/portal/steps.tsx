import { Mark } from "@/components/portal/mark";
import type { Mark as MarkName, PortalView } from "@/lib/portal-view";

function word(mark: MarkName, stage: PortalView["stage"]) {
  if (mark === "stop") return stage === "held" ? "On hold" : stage === "refund" ? "Stopped" : "Not passed";
  return { done: "Done", now: "Busy now", wait: "Waiting" }[mark];
}

export function Steps({ steps, stage }: Pick<PortalView, "steps" | "stage">) {
  return (
    <section className="rounded-[3px] bg-white">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b-[1.5px] border-ink px-5 py-3.5">
        <h2 className="text-lg font-bold">Steps</h2>
        <span>
          {steps.filter((s) => s.mark === "done").length} of {steps.length} done
        </span>
      </div>
      <ol>
        {steps.map((step) => (
          <li
            key={step.id}
            className="border-b-[1.5px] border-line px-5 py-4"
          >
            <div className="flex items-start gap-3.5">
              <Mark name={step.mark} />
              <div className="flex min-w-0 flex-auto flex-wrap justify-between gap-x-5">
                <div className="flex-[1_1_260px]">
                  <h3 className="text-[1.0625rem] font-semibold">{step.title}</h3>
                  {step.who && <div className="text-quiet">{step.who}</div>}
                </div>
                <div className="font-semibold">{word(step.mark, stage)}</div>
              </div>
            </div>
            {step.text && (
              <details className="mt-1 ml-[38px]">
                <summary className="cursor-pointer leading-11 font-semibold">
                  Read it<span className="sr-only">: {step.title}</span>
                </summary>
                <p className="max-w-[560px] rounded-[3px] bg-paper px-4.5 py-4 break-words whitespace-pre-line">
                  {step.text}
                </p>
              </details>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
