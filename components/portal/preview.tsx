"use client";

import { useEffect, useRef, useState } from "react";

// The widths of the page inside the frame. A wide page is shown smaller, so its real layout stays visible.
const COMPUTER = 1280;
const PHONE = 390;

type PreviewProps = { projectId: string; url: string; live: boolean; onRestored: () => Promise<void> };

export function Preview({ projectId, url, live, onRestored }: PreviewProps) {
  const [phone, setPhone] = useState(false);
  const [room, setRoom] = useState(0);
  const frame = useRef<HTMLDivElement>(null);

  // On a phone the preview starts as a phone page. After that the client chooses.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    if (element.clientWidth < 600) setPhone(true);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Lower on a small screen, so there is room beside it to scroll the page.
  const height = room < 600 ? 420 : 640;
  const width = phone ? PHONE : COMPUTER;
  const scale = room ? Math.min(1, room / width) : 1;

  // The host may have deleted an old preview. The server then publishes our own copy again.
  useEffect(() => {
    let active = true;
    fetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, action: "preview" }),
    })
      .then((response) => response.json())
      .then((result) => {
        if (active && result.status === "restored") return onRestored();
      })
      .catch(() => {}); // The preview itself may still work.
    return () => {
      active = false;
    };
  }, [projectId, url, onRestored]);

  const button = (label: string, value: boolean) => (
    <button
      type="button"
      onClick={() => setPhone(value)}
      aria-pressed={phone === value}
      className={`min-h-11 cursor-pointer rounded-md px-3 font-semibold ${phone === value ? "bg-ink text-white" : "bg-white"}`}
    >
      {label}
    </button>
  );
  return (
    <section aria-label={live ? "Your page" : "Preview of your page"} className="rounded-[3px] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b-[1.5px] border-ink px-5 py-2">
        <h2 className="text-lg leading-11 font-bold">{live ? "Your page" : "Preview"}</h2>
        <div className="flex flex-wrap items-center gap-1">
          {button("Computer", false)}
          {button("Phone", true)}
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-md border-[1.5px] border-ink px-3 font-semibold">
            Open full size
          </a>
        </div>
      </div>
      <div className="bg-line p-5">
        {/* The page is written by agents, so it gets no access to this one. */}
        <div ref={frame} className="overflow-hidden" style={{ height }}>
          <iframe
            src={url}
            title={`Your page, as on a ${phone ? "phone" : "computer"}`}
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            className="block origin-top-left bg-white"
            style={{
              width,
              height: height / scale,
              transform: `scale(${scale})`,
              marginLeft: Math.max(0, (room - width * scale) / 2),
              visibility: room ? "visible" : "hidden",
            }}
          />
        </div>
      </div>
    </section>
  );
}
