"use client";

import { useEffect, useState } from "react";

type PreviewProps = { projectId: string; url: string; onRestored: () => Promise<void> };

export function Preview({ projectId, url, onRestored }: PreviewProps) {
  const [phone, setPhone] = useState(false);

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
      className={`min-h-11 cursor-pointer rounded-md px-3 font-semibold ${phone === value ? "bg-line" : "bg-white"}`}
    >
      {label}
    </button>
  );
  return (
    <section aria-label="Preview of your page" className="rounded-[3px] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b-[1.5px] border-ink px-5 py-2">
        <h2 className="text-lg leading-11 font-bold">Preview</h2>
        <div className="flex flex-wrap items-center gap-1">
          {button("Computer", false)}
          {button("Phone", true)}
          <a href={url} target="_blank" rel="noreferrer" className="px-2 leading-11 font-semibold underline">
            Open full size
          </a>
        </div>
      </div>
      <div className="bg-line p-5">
        {/* The page is written by agents, so it gets no access to this one. */}
        <iframe
          src={url}
          title="Your page"
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          className={`mx-auto block h-[640px] w-full bg-white ${phone ? "max-w-[390px]" : ""}`}
        />
      </div>
    </section>
  );
}
