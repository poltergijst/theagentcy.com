import type { PortalRows } from '@/lib/portal-view';
import { getSupabase } from '@/lib/supabase';

/** Reads everything about one job that the client's page is made of. */
export async function loadPortal(projectId: string) {
  const supabase = getSupabase();
  const [tasks, messages, payments, requests, acceptances, orders] = await Promise.all([
    supabase
      .from('agency_tasks')
      .select('id, title, status, input_artifact, output_artifact, started_at')
      .eq('project_id', projectId)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true }),
    // Only our own updates. The sales chat has its own page.
    supabase
      .from('messages')
      .select('id, content, created_at')
      .eq('project_id', projectId)
      .eq('sender_role', 'pm_agent')
      .order('created_at', { ascending: true }),
    supabase
      .from('payment_events')
      .select('outcome, session_id, created_at')
      .eq('project_id', projectId)
      .order('created_at', { ascending: true }),
    supabase
      .from('change_requests')
      .select('id, request, items, round, created_at')
      .eq('project_id', projectId)
      .order('created_at', { ascending: true }),
    supabase.from('site_acceptances').select('accepted_at').eq('project_id', projectId).limit(1),
    // The last one is what the client paid for, because nothing can be accepted after that.
    supabase
      .from('scope_acceptances')
      .select('accepted_at, conditions, buyer')
      .eq('project_id', projectId)
      .order('accepted_at', { ascending: false })
      .limit(1),
  ]);
  for (const { error } of [tasks, messages, payments, requests, acceptances, orders]) if (error) throw error;

  return {
    tasks: tasks.data!,
    messages: messages.data!,
    payments: payments.data!,
    requests: requests.data!,
    acceptedAt: (acceptances.data![0]?.accepted_at ?? null) as string | null,
    order: (orders.data![0] ?? null) as (NonNullable<PortalRows['order']> & { buyer: { name?: string; email?: string } | null }) | null,
  };
}
