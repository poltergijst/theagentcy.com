import type { Mark as MarkName } from "@/lib/portal-view";

const MARKS: Record<MarkName, { path: string; circle: string; line: string }> = {
  done: { path: "M7.5 12.5l3 3 6-6.5", circle: "fill-ink", line: "stroke-white" },
  now: { path: "M12 7v5.5l3.5 2", circle: "fill-white", line: "stroke-ink" },
  stop: { path: "M12 6.5v7M12 16v2", circle: "fill-white", line: "stroke-ink" },
  wait: { path: "", circle: "fill-transparent", line: "stroke-ink" },
};

/** Decoration only: the state is always written out next to it. */
export function Mark({ name }: { name: MarkName }) {
  const { path, circle, line } = MARKS[name];
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" className="flex-none">
      <circle cx="12" cy="12" r="9.5" strokeWidth="2" className={`stroke-ink ${circle}`} />
      <path d={path} strokeWidth="2.5" className={line} />
    </svg>
  );
}
