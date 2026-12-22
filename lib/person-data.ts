import Stripe from 'stripe';
import { OPEN_STATUSES, closeQuote } from '@/lib/quote';
import { deletePaid, openPayments } from '@/lib/retention';
import { getSupabase } from '@/lib/supabase';

// The parts of a project that hold what a client told us or received.
const TABLES = [
  'messages', 'agency_tasks', 'project_files', 'site_versions', 'change_requests',
  'scope_acceptances', 'site_acceptances', 'payment_events',
];

// Longer than one step of the worker can take.
const LAST_STEP_MS = 10 * 60_000;

/** Finds the jobs in which this text occurs, such as an email address or a business name. */
export async function findJobs(text: string): Promise<string[]> {
  const supabase = getSupabase();
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const places: [table: string, column: string, id: string][] = [
    ['messages', 'content', 'project_id'],
    ['change_requests', 'request', 'project_id'],
    ['scope_acceptances', 'buyer->>name', 'project_id'],
    ['scope_acceptances', 'buyer->>address', 'project_id'],
    ['scope_acceptances', 'buyer->>number', 'project_id'],
    ['scope_acceptances', 'buyer->>email', 'project_id'],
    ['projects', 'scope_json->>facts', 'id'],
    ['projects', 'client_email', 'id'],
    ['projects', 'client_name', 'id'],
  ];
  const results = await Promise.all(
    places.map(([table, column, id]) => supabase.from(table).select(id).ilike(column, pattern).limit(1000))
  );
  const ids = new Set<string>();
  results.forEach(({ data, error }, i) => {
    if (error) throw error;
    for (const row of data as unknown as Record<string, string>[]) ids.add(row[places[i][2]]);
  });
  return [...ids];
}

/** Everything we keep about one job, also after the job itself was deleted. Null when there is nothing. */
export async function exportJob(projectId: string) {
  const supabase = getSupabase();
  const { data: projects, error } = await supabase.from('projects').select('*').eq('id', projectId);
  if (error) throw error;
  // The access token opens the job, so it doesn't belong in a file that is sent around.
  const project = projects[0] ? { ...projects[0], access_token: undefined } : null;

  const parts = await Promise.all(
    TABLES.map(async (table) => {
      const { data, count, error } = await supabase.from(table).select('*', { count: 'exact' }).eq('project_id', projectId);
      if (error) throw error;
      // The database returns a limited number of rows. An incomplete export must not look complete.
      if ((count ?? 0) > data.length) throw new Error(`Too many rows in ${table} for one export.`);
      return [table, data] as const;
    })
  );
  if (!project && parts.every(([, rows]) => !rows.length)) return null;
  return { exported_at: new Date().toISOString(), project, ...Object.fromEntries(parts) };
}

export type DeleteResult = 'deleted' | 'not_found' | 'on_hold' | 'payment_open' | 'not_ended' | 'just_ended' | 'still_hosted' | 'changed';

/** Deletes one job on request. The proof of a paid order stays until its own date. */
export async function deleteJob(projectId: string): Promise<DeleteResult> {
  const supabase = getSupabase();
  const { data: found, error } = await supabase
    .from('projects')
    .select('status, on_hold, ended_at, hosting_ends_at, stripe_session_id')
    .eq('id', projectId);
  if (error) throw error;
  const project = found[0];
  if (!project) {
    // An earlier attempt may have broken off after the job itself. Proof of a paid order has a date, so it stays.
    const { data: left, error: leftError } = await supabase
      .from('scope_acceptances')
      .delete()
      .eq('project_id', projectId)
      .is('delete_after', null)
      .select('id');
    if (leftError) throw leftError;
    return left.length ? 'deleted' : 'not_found';
  }
  if (project.on_hold) return 'on_hold';

  if (!OPEN_STATUSES.includes(project.status)) {
    if (!project.ended_at) return 'not_ended';
    // A step that was still running could publish the page again after we removed it.
    if (Date.now() - Date.parse(project.ended_at) < LAST_STEP_MS) return 'just_ended';
    if (project.hosting_ends_at && Date.parse(project.hosting_ends_at) > Date.now()) return 'still_hosted';
    if (!(await deletePaid(projectId, project.ended_at, true))) return 'changed';
  } else {
    const session = project.stripe_session_id;
    // First, so that nobody can pay for a job that is about to disappear.
    if (session && !(await closeQuote(new Stripe(process.env.STRIPE_SECRET_KEY!), session))) return 'payment_open';
    const { data: payments, error: paymentError } = await openPayments(projectId);
    if (paymentError) throw paymentError;
    if (payments.length) return 'payment_open';

    // Only while the job is still as we read it, because a new payment link may exist by now.
    const remove = supabase.from('projects').delete().eq('id', projectId).eq('status', project.status).eq('on_hold', false);
    const { data: removed, error: removeError } = await (session
      ? remove.eq('stripe_session_id', session)
      : remove.is('stripe_session_id', null)
    ).select('id');
    if (removeError) throw removeError;
    if (!removed.length) return 'changed';
    // Nothing was sold, so there is nothing to prove.
    const { error: acceptanceError } = await supabase.from('scope_acceptances').delete().eq('project_id', projectId);
    if (acceptanceError) throw acceptanceError;
  }

  const { error: countError } = await supabase.from('usage_counters').delete().like('key', `%:${projectId}`);
  if (countError) throw countError;
  return 'deleted';
}
