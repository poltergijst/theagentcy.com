"use client";

import { Suspense, use, useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

type Project = {
  id: string;
  status: string;
  scope_json: { project_title?: string } | null;
};

type AgencyTask = {
  id: string;
  assigned_agent: string;
  status: string;
  title: string;
  output_artifact: unknown;
};

type ProjectMessage = {
  id: string;
  sender_role: string;
  content: string;
};

type PortalProps = {
  params: Promise<{ projectId: string }>;
};

export default function ClientPortal({ params }: PortalProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-neutral-950 text-neutral-400 flex items-center justify-center font-mono text-sm">
          Loading Agentcy Workspace...
        </div>
      }
    >
      <PortalBoard params={params} />
    </Suspense>
  );
}

function PortalBoard({ params }: PortalProps) {
  const { projectId } = use(params);
  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<AgencyTask[]>([]);
  const [messages, setMessages] = useState<ProjectMessage[]>([]);
  const [runningWorker, setRunningWorker] = useState(false);
  const [simulatingPayment, setSimulatingPayment] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBoard = useCallback(async () => {
    const [projectResult, taskResult, messageResult] = await Promise.all([
      supabase.from("projects").select("*").eq("id", projectId).single(),
      supabase
        .from("agency_tasks")
        .select("*")
        .eq("project_id", projectId)
        .order("created_at", { ascending: true }),
      supabase
        .from("messages")
        .select("*")
        .eq("project_id", projectId)
        .order("created_at", { ascending: true }),
    ]);

    const queryError =
      projectResult.error ?? taskResult.error ?? messageResult.error;
    if (queryError) {
      throw queryError;
    }

    setProject(projectResult.data);
    setTasks(taskResult.data ?? []);
    setMessages(messageResult.data ?? []);
    setError(null);
  }, [projectId]);

  useEffect(() => {
    let active = true;

    const loadBoard = async () => {
      try {
        await fetchBoard();
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load project data."
          );
        }
      }
    };

    void loadBoard();
    const interval = setInterval(() => void loadBoard(), 5000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [fetchBoard]);

  const triggerNextAgentStep = async () => {
    setRunningWorker(true);
    setError(null);
    try {
      const response = await fetch("/api/worker/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to run the next agent step.");
      }

      await fetchBoard();
    } catch (workerError) {
      setError(
        workerError instanceof Error
          ? workerError.message
          : "Unable to run the next agent step."
      );
    } finally {
      setRunningWorker(false);
    }
  };

  const simulatePayment = async () => {
    setSimulatingPayment(true);
    setError(null);
    try {
      const response = await fetch("/api/dev/simulate-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to simulate the deposit.");
      }

      await fetchBoard();
    } catch (paymentError) {
      setError(
        paymentError instanceof Error
          ? paymentError.message
          : "Unable to simulate the deposit."
      );
    } finally {
      setSimulatingPayment(false);
    }
  };

  if (!project) {
    return (
      <div className="min-h-screen bg-neutral-950 text-neutral-400 flex items-center justify-center font-mono text-sm">
        {error
          ? `Unable to load Agentcy Workspace: ${error}`
          : "Loading Agentcy Workspace..."}
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 p-6 md:p-12">
      <div className="max-w-6xl mx-auto space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-6">
          <div>
            <div className="text-xs font-mono text-emerald-400 uppercase tracking-wider mb-1">
              Project ID // {project.id.slice(0, 8)}
            </div>
            <h1 className="text-2xl md:text-3xl font-bold">
              {project.scope_json?.project_title || "New Agency Engagement"}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <span className="px-3 py-1.5 rounded-full text-xs font-mono uppercase bg-neutral-900 border border-neutral-700">
              Status:{" "}
              <strong className="text-emerald-400">{project.status}</strong>
            </span>
            {project.status === "awaiting_payment" && (
              <button
                onClick={simulatePayment}
                disabled={simulatingPayment}
                className="bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-neutral-950 font-semibold text-xs px-4 py-2 rounded-lg transition"
              >
                {simulatingPayment
                  ? "Simulating Deposit..."
                  : "⚡ Simulate Deposit (Test Kickoff)"}
              </button>
            )}
            <button
              onClick={triggerNextAgentStep}
              disabled={runningWorker}
              className="bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-neutral-950 font-semibold text-xs px-4 py-2 rounded-lg transition"
            >
              {runningWorker ? "Agent Working..." : "▶ Run Next Autonomous Step"}
            </button>
          </div>
        </header>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <section className="lg:col-span-2 space-y-4">
            <h2 className="text-sm font-mono uppercase tracking-wider text-neutral-400">
              Autonomous Squad Backlog (
              {tasks.filter((task) => task.status === "completed").length}/
              {tasks.length} Done)
            </h2>

            {tasks.length === 0 ? (
              <div className="bg-neutral-900/60 border border-neutral-800 rounded-xl p-8 text-sm text-neutral-400">
                Waiting for kickoff deposit confirmation to generate Product Owner backlog...
              </div>
            ) : (
              <div className="space-y-3">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono uppercase px-2.5 py-0.5 rounded bg-neutral-800 text-emerald-400">
                        @{task.assigned_agent}
                      </span>
                      <span
                        className={`text-xs font-mono uppercase ${
                          task.status === "completed"
                            ? "text-emerald-400"
                            : task.status === "running"
                              ? "text-amber-400 animate-pulse"
                              : "text-neutral-500"
                        }`}
                      >
                        ● {task.status}
                      </span>
                    </div>

                    <div className="font-medium text-neutral-100">
                      {task.title}
                    </div>

                    {Boolean(task.output_artifact) && (
                      <details className="text-xs bg-neutral-950 border border-neutral-800 rounded-lg p-3">
                        <summary className="cursor-pointer font-mono text-emerald-400">
                          View Generated Deliverable &amp; QA Sign-off
                        </summary>
                        <pre className="mt-3 overflow-x-auto text-neutral-300 whitespace-pre-wrap">
                          {JSON.stringify(task.output_artifact, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-mono uppercase tracking-wider text-neutral-400">
              Agency Comms Log
            </h2>
            <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-4 space-y-3 max-h-[600px] overflow-y-auto">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className="bg-neutral-950 border border-neutral-800/80 rounded-lg p-3"
                >
                  <div className="text-[11px] font-mono uppercase text-emerald-400 mb-1">
                    {message.sender_role}
                  </div>
                  <p className="text-xs text-neutral-300 leading-relaxed">
                    {message.content}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
