import { CURRENCY, PROMISES, REFUNDED, depositCents, refundDueAt } from '@/lib/offer';
import { emailConfigured } from '@/lib/email';
import { liveUrl } from '@/lib/site/deploy';
import { addWorkingDays } from '@/lib/working-days';
import { isSiteStep, type ChangeItem, type SiteStep } from '@/lib/site/steps';

export type Stage = 'unpaid' | 'planning' | 'working' | 'late' | 'stopped' | 'review' | 'changes' | 'paused' | 'accepted' | 'done' | 'ended' | 'held' | 'refund';
export type Mark = 'done' | 'now' | 'stop' | 'wait';

export type PortalStep = { id: string; title: string; who: string; mark: Mark; text: string };

/** Everything the client may see. Check notes, retries and raw agent output stay on the server. */
export type PortalView = {
  stage: Stage;
  jobNumber: string;
  jobTitle: string;
  deliverables: string[];
  /** What every client gets, as it was when this client accepted the job sheet. */
  included: string[];
  excluded: string[];
  /** When the client accepted the job sheet. Null while it isn't paid. */
  orderedAt: string | null;
  depositCents: number;
  balanceCents: number;
  currency: string;
  paidAt: string | null;
  dueAt: string | null;
  previewAt: string | null;
  /** Why a payment doesn't count yet: the deposit, or the second half once the page is accepted. */
  payment: 'none' | 'processing' | 'mismatch';
  previewUrl: string | null;
  /** The paid page is at its fixed address. */
  live: boolean;
  /** The version in the preview. The client accepts exactly this one. */
  version: number;
  roundsLeft: number;
  /** A request with changes that don't fit the job sheet. It waits for the client's choice. */
  openRequest: { id: string; request: string; doable: string[]; outside: { text: string; reason: string }[] } | null;
  acceptedAt: string | null;
  /** The first preview took too long, so the client may ask for the deposit back. */
  canAskRefund: boolean;
  /** From this moment the client may ask for the deposit back, as long as there is no preview. */
  refundFrom: string | null;
  /** The deposit was paid back. */
  refunded: boolean;
  refundedAt: string | null;
  /** The date by which we send the refund that the client asked for. */
  refundDueAt: string | null;
  steps: PortalStep[];
  updates: { id: string; at: string; text: string }[];
  contactEmail: string | null;
  /** Whether the client gets an email when something changes. */
  emailed: boolean;
};

type Json = Record<string, unknown>;

export type PortalRows = {
  project: {
    id: string;
    status: string;
    scope_json: Json | null;
    quoted_amount_cents: number | null;
    preview_url: string | null;
    change_rounds: number;
    review_started_at: string | null;
    stripe_session_id: string | null;
    client_email: string | null;
    on_hold: boolean;
    deposit_received_at: string | null;
    refund_requested_at: string | null;
  };
  tasks: {
    id: string;
    title: string;
    status: string;
    input_artifact: Json | null;
    output_artifact: Json | null;
  }[];
  messages: { id: string; content: string; created_at: string }[];
  payments: { outcome: string; session_id: string; created_at: string }[];
  requests: { id: string; request: string; items: ChangeItem[]; round: number | null; created_at: string }[];
  acceptedAt: string | null;
  /** The job sheet that the client accepted last. */
  order: { accepted_at: string; conditions: { included?: unknown; excluded?: unknown } | null } | null;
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

/** Only while the client has never had a preview. */
export function canAskRefund(
  project: Pick<PortalRows['project'], 'status' | 'deposit_received_at' | 'review_started_at' | 'refund_requested_at' | 'on_hold'>,
  now = Date.now()
) {
  const days = PROMISES.refundAfterWorkingDays;
  return (
    days !== null &&
    ['in_progress', 'qa_review'].includes(project.status) &&
    !project.on_hold &&
    !project.review_started_at &&
    !project.refund_requested_at &&
    project.deposit_received_at !== null &&
    now > addWorkingDays(project.deposit_received_at, days).getTime()
  );
}

/**
 * The version the client can see and accept. After a change round that couldn't be finished,
 * that is still the one before it. Null when there is none.
 */
export function shownVersion({ status, change_rounds, refund_requested_at }: Pick<PortalRows['project'], 'status' | 'change_rounds' | 'refund_requested_at'>) {
  if (['client_review', 'accepted', 'completed'].includes(status)) return change_rounds + 1;
  return status === 'qa_review' && change_rounds > 0 && !refund_requested_at ? change_rounds : null;
}

function stageOf(project: PortalRows['project'], planned: boolean, dueAt: string | null, now: number): Stage {
  const over = ['discovery', 'quoted', 'awaiting_payment', 'completed', 'ended'].includes(project.status);
  if (project.on_hold && !over) return 'held';
  if (project.refund_requested_at && !over) return 'refund';
  switch (project.status) {
    case 'qa_review':
      return 'stopped';
    case 'client_review': {
      const since = project.review_started_at;
      return since && now - Date.parse(since) > PROMISES.pauseAfterDays * 86_400_000 ? 'paused' : 'review';
    }
    case 'accepted':
      return 'accepted';
    case 'completed':
      return 'done';
    case 'ended':
      return 'ended';
    case 'in_progress':
      if (project.change_rounds > 0) return 'changes';
      if (dueAt && now > Date.parse(dueAt)) return 'late';
      return planned ? 'working' : 'planning';
    default:
      return 'unpaid';
  }
}

function paymentState(payments: PortalRows['payments'], sessionId: string | null): PortalView['payment'] {
  if (payments.some((p) => p.outcome === 'mismatch')) return 'mismatch';
  return payments.some((p) => p.outcome === 'processing' && p.session_id === sessionId) ? 'processing' : 'none';
}

/** The second half has its own links, and a failed one can be followed by a new one. So the last report counts. */
function balanceState(payments: PortalRows['payments'], depositSession: string | null): PortalView['payment'] {
  if (payments.some((p) => p.outcome === 'mismatch')) return 'mismatch';
  return payments.findLast((p) => p.session_id !== depositSession)?.outcome === 'processing' ? 'processing' : 'none';
}

/** The newest request since this preview, when it still needs a choice from the client. */
function toOpenRequest(requests: PortalRows['requests'], rounds: number, since: string | null): PortalView['openRequest'] {
  const last = requests.at(-1);
  // A round above the project's own means that starting it broke off, so the client can try again.
  const open = last && (last.round === null || last.round > rounds) && last.items.some((i) => !i.fits);
  if (!open || (since && Date.parse(last.created_at) < Date.parse(since))) return null;
  return {
    id: last.id,
    request: last.request,
    doable: last.items.filter((i) => i.fits).map((i) => i.text),
    outside: last.items.filter((i) => !i.fits).map(({ text, reason }) => ({ text, reason })),
  };
}

function toSteps(tasks: PortalRows['tasks'], stage: Stage): PortalStep[] {
  // Retries stay internal, so the first unfinished step is simply the one we are on.
  const current = tasks.findIndex((t) => t.status !== 'completed');
  // Nothing follows after the end, so only what was finished is still worth showing.
  const shown = stage === 'ended' ? tasks.filter((t) => t.status === 'completed') : tasks;
  return shown.map((task, i) => {
    const step = task.input_artifact?.step;
    const words = isSiteStep(step) ? STEP_WORDS[step] : { title: task.title, who: '' };
    // An accepted page passed every check, also when a later change round failed.
    const done = task.status === 'completed' || stage === 'accepted' || stage === 'done';
    const mark: Mark = done ? 'done' : i !== current ? 'wait' : ['stopped', 'held', 'refund'].includes(stage) ? 'stop' : 'now';
    return { id: task.id, ...words, mark, text: done && isSiteStep(step) ? readable(step, task.output_artifact) : '' };
  });
}

function httpsUrl(value: string | null) {
  return value && URL.canParse(value) && new URL(value).protocol === 'https:' ? value : null;
}

export function toPortalView({ project, tasks, messages, payments, requests, acceptedAt, order }: PortalRows, now = Date.now()): PortalView {
  const paidAt = payments.find((p) => ['started', 'already_started'].includes(p.outcome))?.created_at ?? null;
  const dueAt = paidAt && new Date(Date.parse(paidAt) + PROMISES.previewHours * 3_600_000).toISOString();
  const stage = stageOf(project, tasks.length > 0, dueAt, now);
  // Only the payment for this job sheet. Another payment can be refunded while the job goes on.
  const refunded = payments.some((p) => p.outcome === 'refunded' && p.session_id === project.stripe_session_id);
  const version = shownVersion(project);
  const ready = version !== null && stage !== 'held';
  const total = project.quoted_amount_cents ?? 0;
  const deposit = depositCents(total);
  const agreed = (key: 'included' | 'excluded') => {
    const items = list(order?.conditions?.[key]).map(text).filter(Boolean);
    return items.length ? items : PROMISES[key];
  };

  return {
    stage,
    jobNumber: project.id.slice(0, 8).toUpperCase(),
    jobTitle: text(project.scope_json?.project_title) || 'Your landing page',
    deliverables: list(project.scope_json?.deliverables).map(text).filter(Boolean),
    included: agreed('included'),
    excluded: agreed('excluded'),
    orderedAt: stage === 'unpaid' ? null : (order?.accepted_at ?? null),
    depositCents: deposit,
    balanceCents: total - deposit,
    currency: CURRENCY,
    paidAt,
    dueAt,
    previewAt: ready ? project.review_started_at : null,
    previewUrl: ready ? httpsUrl(project.preview_url) : null,
    live: stage === 'done' && project.preview_url === liveUrl(project.id),
    payment:
      stage === 'unpaid'
        ? paymentState(payments, project.stripe_session_id)
        : stage === 'accepted'
          ? balanceState(payments, project.stripe_session_id)
          : 'none',
    version: version ?? project.change_rounds + 1,
    roundsLeft: Math.max(0, PROMISES.changeRounds - project.change_rounds),
    openRequest: stage === 'review' ? toOpenRequest(requests, project.change_rounds, project.review_started_at) : null,
    acceptedAt,
    canAskRefund: canAskRefund(project, now),
    refundFrom:
      ['planning', 'working', 'late', 'stopped'].includes(stage) &&
      !project.review_started_at &&
      project.deposit_received_at &&
      PROMISES.refundAfterWorkingDays !== null
        ? addWorkingDays(project.deposit_received_at, PROMISES.refundAfterWorkingDays).toISOString()
        : null,
    refunded,
    refundedAt: (refunded && messages.findLast((m) => m.content === REFUNDED)?.created_at) || null,
    refundDueAt: stage === 'refund' && project.refund_requested_at ? refundDueAt(project.refund_requested_at) : null,
    steps: toSteps(tasks, stage),
    updates: messages.map((m) => ({ id: m.id, at: m.created_at, text: m.content })).reverse(),
    contactEmail: PROMISES.contactEmail,
    emailed: Boolean(project.client_email) && emailConfigured(),
  };
}
