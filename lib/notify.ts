import { money } from '@/components/format';
import { emailClient, emailConfigured } from '@/lib/email';
import { CURRENCY, PROMISES, depositCents } from '@/lib/offer';
import { texts } from '@/lib/quote';
import { getSupabase } from '@/lib/supabase';

type Project = {
  id: string;
  client_email: string | null;
  scope_json: Record<string, unknown> | null;
  quoted_amount_cents: number | null;
  change_rounds: number;
  preview_url: string | null;
};
type News = { subject: string; lines: (string | false)[]; key: string };

export const portalUrl = (projectId: string) => new URL(`/portal/${projectId}`, process.env.NEXT_PUBLIC_SITE_URL).href;

const NEWS = {
  deposit: (p: Project): News => {
    const total = p.quoted_amount_cents ?? 0;
    return {
      key: `deposit/${p.id}`,
      subject: 'We received your deposit and started work',
      lines: [
        `We received your deposit of ${money(depositCents(total), CURRENCY)} and started on your page. We aim to show you a first preview within ${PROMISES.previewHours} hours.`,
        `What you ordered, for ${money(total, CURRENCY)} in total excluding VAT:\n${texts(p.scope_json?.deliverables).map((d) => `- ${d}`).join('\n')}`,
      ],
    };
  },
  held: (p: Project): News => ({
    key: `held/${p.id}`,
    subject: 'We received your deposit',
    lines: [
      `We received your deposit of ${money(depositCents(p.quoted_amount_cents ?? 0), CURRENCY)}. Your job is on hold, so work hasn't started yet.`,
      "You don't need to do anything. Your job page shows what happens next.",
    ],
  }),
  preview: (p: Project): News => ({
    key: `preview/${p.id}/${p.change_rounds + 1}`,
    subject: p.change_rounds ? 'Your new preview is ready' : 'Your first preview is ready',
    lines: [
      p.change_rounds ? 'We made your changes, and the new preview is ready.' : 'The first preview of your page is ready.',
      'Read the dates, prices and claims carefully, because AI can get facts wrong. Then accept the page or ask for changes.',
      `If we don't hear from you for ${PROMISES.pauseAfterDays} days, your job is paused.`,
    ],
  }),
  live: (p: Project): News => ({
    key: `live/${p.id}`,
    subject: 'Your page is online',
    lines: [
      `We received the second half of ${money((p.quoted_amount_cents ?? 0) - depositCents(p.quoted_amount_cents ?? 0), CURRENCY)}. Everything is paid, and you can use your page however you like.`,
      `Your page is at:\n${p.preview_url}`,
    ],
  }),
};

/** Emails the client about their job. Never throws, because the job page shows the same news. */
export async function notifyClient(projectId: string, news: keyof typeof NEWS) {
  if (!emailConfigured()) return;
  try {
    const { data, error } = await getSupabase()
      .from('projects')
      .select('id, client_email, scope_json, quoted_amount_cents, change_rounds, preview_url')
      .eq('id', projectId)
      .limit(1);
    if (error) throw error;
    const project = data[0] as Project | undefined;
    if (!project?.client_email) return;
    const { subject, lines, key } = NEWS[news](project);
    await emailClient(project.client_email, {
      key,
      subject,
      projectId,
      text: [...lines, `Your job page:\n${portalUrl(projectId)}`].join('\n\n'),
    });
  } catch (error) {
    console.error(`Unable to email the client of project ${projectId}.`, error);
  }
}
