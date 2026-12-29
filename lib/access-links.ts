import { createHash, randomBytes } from 'node:crypto';
import { emailClient } from '@/lib/email';
import { BRAND } from '@/lib/offer';
import { OPEN_STATUSES } from '@/lib/quote';
import { getSupabase } from '@/lib/supabase';

const MINUTES = 30;
const MAX_JOBS = 5;

// Only the hash is stored, so nobody can use the links by reading the database.
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Emails a link for each paid job of this address. Does nothing for an unknown address. */
export async function sendAccessLinks(email: string) {
  const supabase = getSupabase();
  const { data: projects, error } = await supabase
    .from('projects')
    .select('id, scope_json, status')
    .eq('client_email', email)
    .not('status', 'in', `(${OPEN_STATUSES.join(',')})`)
    .order('created_at', { ascending: false })
    .limit(MAX_JOBS);
  if (error) throw error;
  if (!projects.length) return;

  const links = projects.map((project) => ({ project, token: randomBytes(32).toString('base64url') }));
  const { error: saveError } = await supabase.from('access_links').insert(
    links.map(({ project, token }) => ({
      token_hash: hash(token),
      project_id: project.id,
      expires_at: new Date(Date.now() + MINUTES * 60_000).toISOString(),
    }))
  );
  if (saveError) throw saveError;

  const list = links.map(({ project, token }) => {
    // After the #, so that the token never reaches a server log.
    const url = new URL(`/open#${token}`, process.env.NEXT_PUBLIC_SITE_URL).href;
    return `${String(project.scope_json?.project_title || 'Your landing page')}:\n${url}`;
  });
  await emailClient(email, {
    key: `access/${hash(links[0].token)}`,
    subject: `Open your job at ${BRAND}`,
    projectId: projects[0].id,
    text: [
      `You asked for a link to your job. Each link works once, for ${MINUTES} minutes.`,
      ...list,
      "Didn't ask for this? Then you don't need to do anything.",
    ].join('\n\n'),
  });
}

/** Uses up a link. Returns its project, or null when it is wrong, used or too old. */
export async function redeemAccessLink(token: unknown) {
  if (typeof token !== 'string' || token.length !== 43) return null;
  const supabase = getSupabase();
  const now = new Date().toISOString();
  // The filter means that only one request can use it.
  const { data: used, error } = await supabase
    .from('access_links')
    .update({ used_at: now })
    .eq('token_hash', hash(token))
    .is('used_at', null)
    .gt('expires_at', now)
    .select('project_id');
  if (error) throw error;
  if (!used.length) return null;

  const { data, error: projectError } = await supabase
    .from('projects')
    .select('id, status, access_token')
    .eq('id', used[0].project_id)
    .limit(1);
  if (projectError) throw projectError;
  return data[0] ?? null;
}
