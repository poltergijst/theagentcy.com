import { NextResponse, type NextRequest } from 'next/server';
import { alertOwner } from '@/lib/email';
import { PROMISES } from '@/lib/offer';
import { triggerWorker } from '@/lib/project-access';
import { hasSecret } from '@/lib/server-secret';
import { getSupabase } from '@/lib/supabase';

export const maxDuration = 300;

/**
 * Tells the owner once about each first preview that is late, and continues work that stopped midway.
 * Meant to run every 5 minutes. No schedule is set up yet.
 */
export async function GET(req: NextRequest) {
  if (!hasSecret(req, 'CRON_SECRET')) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  const supabase = getSupabase();
  try {
    const { data: busy, error } = await supabase
      .from('projects')
      .select('id, access_token, deposit_received_at, late_alerted_at, change_rounds')
      .eq('status', 'in_progress')
      .eq('on_hold', false)
      .order('updated_at', { ascending: true })
      .limit(100);
    if (error) throw error;

    const lateBefore = Date.now() - PROMISES.previewHours * 3_600_000;
    let alerted = 0;
    for (const project of busy) {
      const started = Date.parse(project.deposit_received_at ?? '');
      if (project.change_rounds || project.late_alerted_at || !(started < lateBefore)) continue;
      const sent = await alertOwner(
        `late/${project.id}`,
        'A first preview is late',
        `The client paid more than ${PROMISES.previewHours} hours ago and has no preview yet. The agents are still working on it.`,
        project.id
      );
      if (!sent) continue; // The next run tries again.
      const { error: markError } = await supabase
        .from('projects')
        .update({ late_alerted_at: new Date().toISOString() })
        .eq('id', project.id);
      if (markError) throw markError;
      alerted += 1;
    }

    // Safe for work that is still running: a task can be claimed only once.
    await Promise.all(busy.map(triggerWorker));
    return NextResponse.json({ busy: busy.length, alerted });
  } catch (error) {
    console.error('The watch job failed.', error);
    return NextResponse.json({ error: 'The watch job failed.' }, { status: 500 });
  }
}
