import { OPEN_STATUSES } from '@/lib/quote';
import { RETENTION } from '@/lib/retention-settings';
import { deleteSite } from '@/lib/site/deploy';
import { getSupabase } from '@/lib/supabase';

const DAY_MS = 86_400_000;
const PER_RUN = 200;

const monthsBefore = (date: Date, months: number) => {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() - months);
  return result;
};

/** Seven years after the end of the calendar year of this date. */
const proofEnds = (from: string) =>
  new Date(Date.UTC(new Date(from).getUTCFullYear() + 1 + RETENTION.proofYears, 0, 1)).toISOString();

/**
 * Deletes everything that is past its date. With `remove` false, it only counts.
 * Returns and logs numbers only, so that the log holds no personal data.
 */
export async function runRetention(remove: boolean, now = new Date()) {
  const supabase = getSupabase();
  const counts = { unpaidProjects: 0, paidProjects: 0, acceptances: 0, payments: 0, chatCounts: 0, accessLinks: 0, failed: 0 };

  // One project that fails must not stop the others. It stays, and the next run tries again.
  const attempt = async (id: string, key: 'unpaidProjects' | 'paidProjects', work: () => Promise<boolean>) => {
    try {
      if (await work()) counts[key] += 1;
    } catch (error) {
      counts.failed += 1;
      console.error(`Unable to delete old project ${id}.`, error);
    }
  };

  const unpaidBefore = new Date(now.getTime() - RETENTION.unpaidDays * DAY_MS).toISOString();
  const unpaid = await supabase
    .from('projects')
    .select('id')
    .in('status', OPEN_STATUSES)
    .eq('on_hold', false)
    .lt('created_at', unpaidBefore)
    .order('created_at', { ascending: true })
    .limit(PER_RUN);
  if (unpaid.error) throw unpaid.error;
  for (const { id } of unpaid.data) {
    await attempt(id, 'unpaidProjects', () => deleteUnpaid(id, unpaidBefore, now, remove));
  }

  const paid = await supabase
    .from('projects')
    .select('id, ended_at, hosting_ends_at')
    .eq('on_hold', false)
    .lt('ended_at', monthsBefore(now, RETENTION.paidMonths).toISOString())
    .or(`hosting_ends_at.is.null,hosting_ends_at.lt.${now.toISOString()}`)
    .order('ended_at', { ascending: true })
    .limit(PER_RUN);
  if (paid.error) throw paid.error;
  for (const { id, ended_at } of paid.data) {
    await attempt(id, 'paidProjects', () => deletePaid(id, ended_at, remove));
  }

  const removeOld = async (table: string, column: string, before: string) => {
    const query = remove
      ? supabase.from(table).delete({ count: 'exact' })
      : supabase.from(table).select('*', { count: 'exact', head: true });
    const { count, error } = await query.lt(column, before);
    if (error) throw error;
    return count ?? 0;
  };
  for (const table of ['scope_acceptances', 'site_acceptances']) {
    counts.acceptances += await removeOld(table, 'delete_after', now.toISOString());
  }
  const proofYear = new Date(Date.UTC(now.getUTCFullYear() - RETENTION.proofYears, 0, 1)).toISOString();
  counts.payments = await removeOld('payment_events', 'created_at', proofYear);
  const countsBefore = new Date(now.getTime() - RETENTION.countDays * DAY_MS).toISOString();
  counts.chatCounts = await removeOld('usage_counters', 'window_start', countsBefore);

  const linksBefore = new Date(now.getTime() - RETENTION.linkDays * DAY_MS).toISOString();
  counts.accessLinks = await removeOld('access_links', 'expires_at', linksBefore);

  const { error } = await supabase.from('retention_runs').insert({ deleted: remove, counts });
  if (error) throw error;
  return counts;
}

/** A payment that is on its way, counts or doesn't match still needs the project. */
export const openPayments = (projectId: string) =>
  getSupabase()
    .from('payment_events')
    .select('id')
    .eq('project_id', projectId)
    .in('outcome', ['received', 'processing', 'mismatch', 'started', 'already_started'])
    .limit(1);

async function deleteUnpaid(id: string, before: string, now: Date, remove: boolean): Promise<boolean> {
  const supabase = getSupabase();
  const twoDaysAgo = new Date(now.getTime() - 2 * DAY_MS).toISOString();
  const checks = await Promise.all([
    supabase.from('messages').select('id').eq('project_id', id).gte('created_at', before).limit(1),
    openPayments(id),
    // Someone can be on the payment page right now. Its link works for one day.
    supabase.from('scope_acceptances').select('id').eq('project_id', id).gte('accepted_at', twoDaysAgo).limit(1),
  ]);
  for (const { data, error } of checks) {
    if (error) throw error;
    if (data.length) return false;
  }
  if (!remove) return true;

  // Nothing was sold, so there is nothing to prove.
  const { error: acceptanceError } = await supabase.from('scope_acceptances').delete().eq('project_id', id);
  if (acceptanceError) throw acceptanceError;
  const { data, error } = await supabase
    .from('projects')
    .delete()
    .eq('id', id)
    .in('status', OPEN_STATUSES)
    .eq('on_hold', false)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

export async function deletePaid(id: string, endedAt: string, remove: boolean): Promise<boolean> {
  if (!remove) return true;
  const supabase = getSupabase();
  // First, because after the project is gone nothing shows when it ended.
  for (const table of ['scope_acceptances', 'site_acceptances']) {
    const { error } = await supabase.from(table).update({ delete_after: proofEnds(endedAt) }).eq('project_id', id);
    if (error) throw error;
  }
  await deleteSite(id);
  // Chat, tasks, files, versions and change requests go with the project.
  const { data, error } = await supabase.from('projects').delete().eq('id', id).eq('on_hold', false).select('id');
  if (error) throw error;
  return data.length > 0;
}
