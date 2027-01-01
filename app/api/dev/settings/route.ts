import { GoogleGenAI } from '@google/genai';
import type { NextRequest } from 'next/server';
import { BACKUP_MODEL } from '@/lib/agents/model';
import { listTeams } from '@/lib/site/deploy';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';

const LATER = [
  'STRIPE_WEBHOOK_SECRET',
  'CRON_SECRET',
  'OWNER_SECRET',
  'OWNER_EMAIL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'RESEND_WEBHOOK_SECRET',
];

/** Common copying mistakes. Says what is wrong, and never shows any part of the value. */
function mistake(name: string) {
  const value = process.env[name];
  if (!value) return 'is empty';
  if (/[•…*]|\.\.\./.test(value)) return 'is only the shortened key. Use the copy button';
  if (/\s/.test(value)) return 'has a space in it';
  if (name === 'SUPABASE_SERVICE_ROLE_KEY') {
    if (value.startsWith('sb_publishable_')) return 'is the publishable key. Use the secret key';
    if (!/^(sb_secret_|eyJ)/.test(value)) return 'does not look like a Supabase secret key';
  }
  return '';
}

async function check(name: string, call: () => Promise<unknown>) {
  const wrong = mistake(name);
  if (wrong) return `NOT OK  ${name} ${wrong}.`;
  try {
    await call();
    return `OK      ${name}`;
  } catch (error) {
    const { message } = error as { message?: string };
    const reason = message?.match(/"message":\s*"([^"]+)"/)?.[1] ?? message ?? 'no answer';
    // A service can repeat a part of the key in its answer.
    return `NOT OK  ${name}: ${reason.replaceAll(process.env[name]!, '[key]').replace(/\S*\*{3,}\S*/g, '[key]')}`;
  }
}

/** Shows on a developer's computer which settings work. It only reads, and never shows a key. */
export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== 'development') return new Response('Not found.', { status: 404 });

  const lines = await Promise.all([
    check('SUPABASE_SERVICE_ROLE_KEY', async () => {
      const { error } = await getSupabase().from('projects').select('id').limit(1);
      if (error) throw error;
    }),
    check('GEMINI_API_KEY', () =>
      new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 15_000 } }).models.generateContent({ model: BACKUP_MODEL, contents: 'Answer with the word ok.' })
    ),
    check('STRIPE_SECRET_KEY', () => getStripe().checkout.sessions.list({ limit: 1 })),
    check('STRIPE_SECRET_KEY', async () => {
      // No such payment exists, so this never refunds anything. Stripe can still ask a person to approve a real refund. A key without the permission gets another error.
      await getStripe().refunds.create({ payment_intent: 'pi_settings_check' }).catch((error) => {
        if (error.code !== 'resource_missing') throw error;
      });
    }).then((line) => line.replace('STRIPE_SECRET_KEY', 'STRIPE_SECRET_KEY for refunds')),
    check('NEXT_PUBLIC_SITE_URL', async () => {
      const port = request.nextUrl.port;
      if (new URL(process.env.NEXT_PUBLIC_SITE_URL!).origin !== `http://localhost:${port}`) {
        throw new Error(`should be http://localhost:${port} on this computer`);
      }
    }),
  ]);
  let teams: { name: string; slug: string }[] = [];
  const publishing = [
    await check('NETLIFY_SITES_TOKEN', async () => {
      teams = await listTeams();
    }),
  ];
  publishing.push(
    await check('PAGESPEED_API_KEY', async () => {
      // Without a page to test, Google only looks at the key. A good key gets a complaint about the missing page.
      const res = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed', {
        headers: { 'X-Goog-Api-Key': process.env.PAGESPEED_API_KEY! },
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
      });
      const message: string = (await res.json()).error?.message ?? '';
      if (res.status !== 400 || /key/i.test(message)) throw new Error(message.split('. ')[0] || `Google answered ${res.status}`);
    })
  );
  const team = process.env.NETLIFY_SITES_TEAM_SLUG;
  if (teams.length === 1 && !team) {
    publishing.push(`OK      NETLIFY_SITES_TEAM_SLUG is empty, so the app uses your only team: ${teams[0].slug}`);
  } else if (teams.some(({ slug }) => slug === team)) {
    publishing.push('OK      NETLIFY_SITES_TEAM_SLUG');
  } else if (teams.length) {
    publishing.push('NOT OK  NETLIFY_SITES_TEAM_SLUG should be one of these:');
    publishing.push(...teams.map(({ name, slug }) => `        ${slug}  (${name})`));
  }
  const later = LATER.map((name) => `${process.env[name] ? 'filled in' : 'empty    '}  ${name}`);
  // Public, and the only way to see that the app doesn't use the database of another project.
  const database = `Database: ${process.env.NEXT_PUBLIC_SUPABASE_URL || 'NEXT_PUBLIC_SUPABASE_URL is empty'}`;
  const text = ['Needed to start', ...lines, database, '', 'Needed to publish a page', ...publishing, '', 'Needed later, not tested here', ...later, ''].join('\n');
  return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
