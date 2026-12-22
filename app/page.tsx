'use client';

import { useState } from 'react';

export default function AgentcyHome() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'sales_agent',
      content:
        "Welcome to Agentcy.com. I'm your Account Executive. Tell me what you want to launch—a high-converting landing page, a full-stack SaaS MVP, or an automated growth campaign—and our autonomous team will scope and build it.",
      paymentUrl: null as string | null,
    },
  ]);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const userMsg = input;
    setInput('');
    setMessages((prev) => [...prev, { role: 'client', content: userMsg, paymentUrl: null }]);
    setLoading(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, message: userMsg }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          { role: 'sales_agent', content: data.error, paymentUrl: null },
        ]);
        return;
      }
      if (data.projectId) setProjectId(data.projectId);

      setMessages((prev) => [
        ...prev,
        { role: 'sales_agent', content: data.reply, paymentUrl: data.paymentUrl },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'sales_agent',
          content: 'Something went wrong on our side. Please send that again.',
          paymentUrl: null,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col items-center px-6 py-16">
      {/* Header */}
      <header className="max-w-4xl w-full flex justify-between items-center mb-16">
        <div className="text-xl font-bold tracking-tight">
          agentcy<span className="text-emerald-400">.com</span>
        </div>
        <span className="text-xs font-mono uppercase tracking-widest text-emerald-400 bg-emerald-950/60 border border-emerald-800 px-3 py-1 rounded-full">
          ● Autonomous Squads Online
        </span>
      </header>

      {/* Hero */}
      <section className="max-w-3xl text-center mb-12">
        <h1 className="text-4xl md:text-6xl font-bold tracking-tight mb-4">
          A full-service digital agency. <span className="text-neutral-400">Zero humans in the loop.</span>
        </h1>
        <p className="text-neutral-400 text-lg">
          Pitch your idea to our Account Executive. Once approved, our autonomous PO, Architect, Dev, QA, and Growth agents build and ship it.
        </p>
      </section>

      {/* Live Sales Terminal */}
      <section className="max-w-3xl w-full bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden shadow-2xl">
        <div className="bg-neutral-950 px-5 py-3 border-b border-neutral-800 flex items-center justify-between">
          <span className="text-xs font-mono text-neutral-400">AGENT-01 // ACCOUNT EXECUTIVE</span>
          {projectId && (
            <a
              href={`/portal/${projectId}`}
              className="text-xs font-mono text-emerald-400 hover:underline"
            >
              Open Live Agency Board →
            </a>
          )}
        </div>

        <div className="h-96 overflow-y-auto p-6 space-y-4">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${m.role === 'client' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[80%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'client'
                    ? 'bg-emerald-500 text-neutral-950 font-medium'
                    : 'bg-neutral-800 text-neutral-100'
                }`}
              >
                {m.content}
              </div>
              {m.paymentUrl && (
                <a
                  href={m.paymentUrl}
                  className="mt-2 inline-block bg-emerald-400 hover:bg-emerald-300 text-neutral-950 font-semibold text-xs px-4 py-2.5 rounded-lg transition"
                >
                  Approve Scope & Pay 50% Kickoff Deposit →
                </a>
              )}
            </div>
          ))}
          {loading && (
            <div className="text-xs font-mono text-neutral-500 animate-pulse">
              Account Executive is scoping...
            </div>
          )}
        </div>

        <form onSubmit={sendMessage} className="p-4 border-t border-neutral-800 flex gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Describe what you want to build..."
            className="flex-1 bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-neutral-950 font-semibold px-6 py-3 rounded-xl text-sm transition"
          >
            Send
          </button>
        </form>
      </section>
    </main>
  );
}