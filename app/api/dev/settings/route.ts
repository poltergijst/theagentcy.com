import { GoogleGenAI } from '@google/genai';
import type { NextRequest } from 'next/server';
import { AGENT_MODEL } from '@/lib/agents/model';
import { getStripe } from '@/lib/stripe';
import { getSupabase } from '@/lib/supabase';

const LATER = [
  'STRIPE_WEBHOOK_SECRET',
  'NETLIFY_SITES_TOKEN',
  'NETLIFY_SITES_TEAM_SLUG',
  'PAGESPEED_API_KEY',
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
      new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 15_000 } }).models.get({ model: AGENT_MODEL })
    ),
    check('STRIPE_SECRET_KEY', () => getStripe().checkout.sessions.list({ limit: 1 })),
    check('NEXT_PUBLIC_SITE_URL', async () => {
      const port = request.nextUrl.port;
      if (new URL(process.env.NEXT_PUBLIC_SITE_URL!).origin !== `http://localhost:${port}`) {
        throw new Error(`should be http://localhost:${port} on this computer`);
      }
    }),
  ]);
  const later = LATER.map((name) => `${process.env[name] ? 'filled in' : 'empty    '}  ${name}`);
  // Public, and the only way to see that the app doesn't use the database of another project.
  const database = `Database: ${process.env.NEXT_PUBLIC_SUPABASE_URL || 'NEXT_PUBLIC_SUPABASE_URL is empty'}`;
  const text = ['Needed to start', ...lines, database, '', 'Needed later, not tested here', ...later, ''].join('\n');
  return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
