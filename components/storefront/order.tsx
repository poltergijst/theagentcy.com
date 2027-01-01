"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { JobSheet } from "@/components/storefront/sheet";
import { when } from "@/components/format";
import { BRAND, CURRENCY, PROMISES } from "@/lib/offer";
import type { Sheet } from "@/lib/quote";

type Message = { role: string; content: string };
type Trouble = { kind: "unsent" } | { kind: "limit"; retryAt: string; everyone: boolean } | { kind: "refused"; text: string } | null;

const STORED_JOB = "agentcy_job";
const GREETING = `Hi, I'm ${BRAND}'s sales agent, and I'm an AI. What should your page do for your business?`;
const STARTERS = [
  ["Get bookings", "I need a landing page that gets bookings for "],
  ["Launch a product", "I need a landing page to launch "],
  ["Present my business", "I need a landing page that presents "],
];
const EMPTY: Sheet = {
  job: "",
  audience: "",
  language: "",
  goal: "",
  deliverables: [],
  facts: [],
  quoteId: null,
  priceCents: 0,
  currency: CURRENCY,
};
const BUTTON = "cursor-pointer rounded-md bg-ink px-5 font-semibold text-white aria-disabled:cursor-wait aria-disabled:opacity-60";

const KEEP_JOB_MS = 90 * 24 * 60 * 60 * 1000;

// Private browsing can block storage. The chat then still works, but isn't kept.
const store = (id: string | null) => {
  try {
    if (id) localStorage.setItem(STORED_JOB, JSON.stringify({ id, until: Date.now() + KEEP_JOB_MS }));
    else localStorage.removeItem(STORED_JOB);
  } catch {}
};
const stored = (): string | null => {
  try {
    const job = JSON.parse(localStorage.getItem(STORED_JOB) ?? "null");
    if (typeof job?.id === "string" && job.until > Date.now()) return job.id;
  } catch {}
  store(null);
  return null;
};

export function Order() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sheet, setSheet] = useState(EMPTY);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<Trouble>(null);
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const [cancelled, setCancelled] = useState(false);
  // "now" means that the job turned out to be paid while the client was using the chat or the form.
  const [started, setStarted] = useState<"before" | "now" | null>(null);
  const [loading, setLoading] = useState(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const newest = useRef<HTMLLIElement>(null);
  const moved = useRef<HTMLHeadingElement>(null);

  // The chat is then replaced by a link to the job, so the keyboard goes there too.
  useEffect(() => {
    if (started === "now") moved.current?.focus();
  }, [started]);

  const load = async (id: string, startedWhen: "before" | "now", isActive = () => true) => {
    const response = await fetch(`/api/chat?projectId=${encodeURIComponent(id)}`);
    if (!isActive()) return false;
    if (response.status === 404) {
      if (stored() === id) store(null);
      return false;
    }
    if (!response.ok) throw new Error("Unable to load the conversation.");
    const chat: { started: boolean; messages: Message[]; sheet: Sheet } = await response.json();
    if (!isActive()) return false;
    setProjectId(id);
    setMessages(chat.messages);
    setSheet(chat.sheet);
    setStarted(chat.started ? startedWhen : null);
    store(id);
    return !chat.started;
  };

  useEffect(() => {
    let active = true;
    const resume = async () => {
      const address = new URLSearchParams(window.location.search);
      const id = address.get("project") ?? stored();
      try {
        const open = id ? await load(id, "before", () => active) : false;
        if (active && open && address.has("cancelled")) setCancelled(true);
      } catch {
        if (active) {
          setTrouble({ kind: "refused", text: "We can't load your earlier conversation. Reload the page to try again." });
        }
      }
      if (active) setLoading(false);
    };
    void resume();
    return () => {
      active = false;
    };
  }, []);

  const send = async () => {
    const message = draft.trim();
    if (!message || sending || loading) return;
    setSending(message);
    // With a mouse or keyboard the next message can follow at once. On a phone this would keep the keyboard open.
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus();
    setDraft("");
    setTrouble(null);
    setCancelled(false);
    setNotice(null);
    const giveBack = (next: Trouble) => {
      setDraft(message);
      setTrouble(next);
    };
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, message }),
      });
      const result = await response.json();
      if (response.ok) {
        setProjectId(result.projectId);
        store(result.projectId);
        setMessages((prev) => [
          ...prev,
          { role: "client", content: message },
          { role: "sales_agent", content: result.reply },
        ]);
        setSheet(result.sheet);
        setTimeout(() => newest.current?.scrollIntoView({ block: "nearest" }));
      } else if (result.started) setStarted("now");
      else if (response.status === 429) giveBack({ kind: "limit", retryAt: result.retryAt, everyone: result.everyone });
      else if (response.status < 500) giveBack({ kind: "refused", text: result.error });
      else giveBack({ kind: "unsent" });
    } catch {
      giveBack({ kind: "unsent" });
    }
    setSending(null);
  };

  const startNew = () => {
    store(null);
    window.history.replaceState(null, "", "/");
    // The chat has to be on the page before its message field can take the keyboard.
    flushSync(() => {
      setProjectId(null);
      setMessages([]);
      setSheet(EMPTY);
      setNotice(null);
      setStarted(null);
    });
    input.current?.focus();
  };

  const refused = (hasStarted: boolean, text: string) => {
    if (hasStarted) setStarted("now");
    else if (projectId) load(projectId, "now").then(() => setNotice({ text })).catch(() => setTrouble({ kind: "refused", text: "Reload the page to see your latest job sheet." }));
  };

  if (started && projectId) {
    return (
      <div className="rounded-[3px] bg-white p-5 md:p-7">
        <h2 ref={moved} tabIndex={-1} className="text-[1.625rem] leading-tight font-bold outline-none">Your job has its own page</h2>
        <p className="mt-2 mb-5">Follow your payment, the work and your preview there.</p>
        <div className="flex flex-wrap gap-2.5">
          <Link href={`/portal/${projectId}`} className={`inline-flex min-h-12 items-center ${BUTTON}`}>
            Open my job
          </Link>
          <button
            type="button"
            onClick={startNew}
            className="min-h-12 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-5 font-semibold"
          >
            Start a new job
          </button>
        </div>
      </div>
    );
  }

  const shown: Message[] = [
    { role: "sales_agent", content: GREETING },
    ...messages,
    ...(sending ? [{ role: "client", content: sending }] : []),
  ];

  return (
    <>
      {cancelled && (
        <div role="status" className="mb-4 rounded-[3px] bg-turn px-5 py-4">
          <strong>The deposit wasn&apos;t paid, and nothing was charged.</strong> Your job sheet is still here. Pay when
          you&apos;re ready, or tell the sales agent what to change.
        </div>
      )}
      <div className="flex flex-wrap items-stretch gap-4">
        <section
          aria-label="Chat with the sales agent"
          className={`flex min-w-0 flex-col rounded-[3px] bg-white max-md:basis-full ${
            // Once there is something to accept, the job sheet is what matters, so it gets the wide column.
            sheet.quoteId ? "flex-[1_1_300px] self-start" : "flex-[999_1_540px]"
          }`}
        >
          <div className="flex flex-wrap justify-between gap-x-4 border-b-[1.5px] border-line px-5 py-3.5">
            <strong>Sales agent</strong>
            <span>You&apos;re talking to an AI, not a person</span>
          </div>
          <div role="log" aria-live="polite" className="flex min-h-[15.625rem] flex-auto flex-col gap-4.5 p-5">
            <ol className="flex flex-col gap-4.5">
            {shown.map((message, i) => (
              <li
                key={i}
                ref={i === shown.length - 1 ? newest : undefined}
                className={`max-w-[480px] break-words whitespace-pre-line ${
                  message.role === "client" ? "self-end rounded-[3px] bg-paper px-3.5 py-2.5" : "self-start"
                }`}
              >
                <span className="sr-only">{message.role === "client" ? "You: " : "Sales agent: "}</span>
                {message.content}
              </li>
            ))}
            </ol>
            {!loading && !messages.length && !sending && (
              <div className="flex flex-wrap gap-2">
                {STARTERS.map(([label, start]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setDraft(start);
                      input.current?.focus();
                    }}
                    className="min-h-11 cursor-pointer rounded-md border-[1.5px] border-ink bg-white px-4 font-semibold"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {sending && <div className="text-quiet">The sales agent is reading your message.</div>}
            {trouble && (
              <div
                role="alert"
                className={`flex flex-wrap items-center justify-between gap-3 rounded-[3px] px-4.5 py-4 ${
                  trouble.kind === "limit" ? "border-[1.5px] border-ink" : "bg-turn"
                }`}
              >
                {trouble.kind === "unsent" && (
                  <>
                    <div className="flex-[1_1_260px]">
                      <strong>Your last message wasn&apos;t sent.</strong> The sales agent isn&apos;t responding. Your
                      text is still in the box below.
                    </div>
                    <button type="button" onClick={send} className={`min-h-11 ${BUTTON}`}>
                      Send again
                    </button>
                  </>
                )}
                {trouble.kind === "limit" && (
                  <div>
                    <strong>
                      {trouble.everyone ? "Our chat is full for today." : "You've reached the message limit."}
                    </strong>{" "}
                    You can continue from {when(trouble.retryAt)}
                    {PROMISES.contactEmail && `, or write to ${PROMISES.contactEmail}`}. Your job sheet is saved in this
                    browser.
                  </div>
                )}
                {trouble.kind === "refused" && <strong>{trouble.text}</strong>}
              </div>
            )}
            {sheet.quoteId && (
              <a
                href="#sheet"
                className="self-start rounded-md bg-sheet px-4.5 leading-12 font-bold min-[1081px]:hidden"
              >
                Read your job sheet
              </a>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="flex flex-col gap-1.5 border-t-[1.5px] border-line px-5 pt-4 pb-5"
          >
            <label htmlFor="message" className="font-semibold">
              {sheet.quoteId ? "Want something changed?" : "Your message"}
            </label>
            <div className="flex flex-wrap items-stretch gap-2">
              <textarea
                id="message"
                ref={input}
                rows={2}
                maxLength={4000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  sheet.quoteId
                    ? "Tell the sales agent what to change on the job sheet"
                    : "What you offer, who it is for, and what visitors should do"
                }
                className="min-w-0 flex-[999_1_220px] resize-y rounded-md border-[1.5px] border-ink bg-white px-3.5 py-2.5 placeholder:text-quiet"
              />
              <button type="submit" aria-disabled={Boolean(sending) || loading} className={`min-h-12 flex-[1_0_100px] ${BUTTON}`}>
                Send
              </button>
            </div>
            <p className="text-sm text-quiet">Don&apos;t share passwords or other people&apos;s personal details.</p>
          </form>
        </section>
        <JobSheet sheet={sheet} projectId={projectId} onRefused={refused} notice={notice} />
      </div>
    </>
  );
}
