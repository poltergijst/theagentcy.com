import { CURRENCY, PROMISES, depositCents } from '@/lib/offer';
import { isSiteStep, type SiteStep } from '@/lib/site/steps';

export type Stage = 'unpaid' | 'planning' | 'working' | 'late' | 'stopped' | 'review' | 'done';
export type Mark = 'done' | 'now' | 'stop' | 'wait';

export type PortalStep = { id: string; title: string; who: string; mark: Mark; text: string };

/** Everything the client may see. Check notes, retries and raw agent output stay on the server. */
export type PortalView = {
  stage: Stage;
  jobNumber: string;
  jobTitle: string;
  deliverables: string[];
  depositCents: number;
  balanceCents: number;
  currency: string;
  paidAt: string | null;
  dueAt: string | null;
  previewAt: string | null;
  previewUrl: string | null;
  steps: PortalStep[];
  updates: { id: string; at: string; text: string }[];
  contactEmail: string | null;
};

type Json = Record<string, unknown>;

export type PortalRows = {
  project: {
    id: string;
    status: string;
    scope_json: Json | null;
    quoted_amount_cents: number | null;
    preview_url: string | null;
    updated_at: string | null;
  };
  tasks: {
    id: string;
    title: string;
    status: string;
    input_artifact: Json | null;
    output_artifact: Json | null;
  }[];
  messages: { id: string; content: string; created_at: string }[];
  paidAt: string | null;
};

const STEP_WORDS: Record<SiteStep, { title: string; who: string }> = {
  plan: { title: 'Plan the page', who: 'Planning agent' },
  copy: { title: 'Write the text', who: 'Writing agent' },
  build: { title: 'Build the page', who: 'Building agent' },
  check: { title: 'Check speed, links and accessibility', who: 'Checking agent' },
};

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The plan or the copy as plain text. */
function readable(step: SiteStep, output: Json | null): string {
  if (step !== 'plan' && step !== 'copy') return '';
  const result = output?.result as Json | undefined;
  return list(result?.sections)
    .map((value) => {
      const section = (value ?? {}) as Json;
      return step === 'plan'
        ? [text(section.name), text(section.purpose)].filter(Boolean).join(': ')
        : [text(section.heading), text(section.body), text(section.button) && `Button: ${text(section.button)}`]
            .filter(Boolean)
            .join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}

function stageOf(status: string, planned: boolean, dueAt: string | null, now: number): Stage {
  if (status === 'qa_review') return 'stopped';
  if (status === 'client_review') return 'review';
  if (status === 'completed') return 'done';
  if (status !== 'in_progress') return 'unpaid';
  if (dueAt && now > Date.parse(dueAt)) return 'late';
  return planned ? 'working' : 'planning';
}

function toSteps(tasks: PortalRows['tasks'], stage: Stage): PortalStep[] {
  // Retries stay internal, so the first unfinished step is simply the one we are on.
  const current = tasks.findIndex((t) => t.status !== 'completed');
  return tasks.map((task, i) => {
    const step = task.input_artifact?.step;
    const words = isSiteStep(step) ? STEP_WORDS[step] : { title: task.title, who: '' };
    const done = task.status === 'completed';
    const mark: Mark = done ? 'done' : i !== current ? 'wait' : stage === 'stopped' ? 'stop' : 'now';
    return { id: task.id, ...words, mark, text: done && isSiteStep(step) ? readable(step, task.output_artifact) : '' };
  });
}

function httpsUrl(value: string | null) {
  return value && URL.canParse(value) && new URL(value).protocol === 'https:' ? value : null;
}

export function toPortalView({ project, tasks, messages, paidAt }: PortalRows, now = Date.now()): PortalView {
  const dueAt = paidAt && new Date(Date.parse(paidAt) + PROMISES.previewHours * 3_600_000).toISOString();
  const stage = stageOf(project.status, tasks.length > 0, dueAt, now);
  const ready = stage === 'review' || stage === 'done';
  const total = project.quoted_amount_cents ?? 0;
  const deposit = depositCents(total);

  return {
    stage,
    jobNumber: project.id.slice(0, 8).toUpperCase(),
    jobTitle: text(project.scope_json?.project_title) || 'Your landing page',
    deliverables: list(project.scope_json?.deliverables).map(text).filter(Boolean),
    depositCents: deposit,
    balanceCents: total - deposit,
    currency: CURRENCY,
    paidAt,
    dueAt,
    previewAt: ready ? project.updated_at : null,
    previewUrl: ready ? httpsUrl(project.preview_url) : null,
    steps: toSteps(tasks, stage),
    updates: messages.map((m) => ({ id: m.id, at: m.created_at, text: m.content })).reverse(),
    contactEmail: PROMISES.contactEmail,
  };
}
