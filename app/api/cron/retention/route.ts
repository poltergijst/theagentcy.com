import { NextResponse, type NextRequest } from 'next/server';
import { runRetention } from '@/lib/retention';
import { hasSecret } from '@/lib/server-secret';

export const maxDuration = 300;

/**
 * Deletes data that is past its date. Meant for a daily schedule, which isn't set up yet.
 * It only counts until RETENTION_DELETE is "true".
 */
export async function GET(req: NextRequest) {
  if (!hasSecret(req, 'CRON_SECRET')) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const remove = process.env.RETENTION_DELETE === 'true';
  try {
    const counts = await runRetention(remove);
    if (counts.failed) console.error(`OWNER ACTION: ${counts.failed} old projects could not be deleted.`);
    return NextResponse.json({ deleted: remove, counts });
  } catch (error) {
    console.error('The retention job failed.', error);
    return NextResponse.json({ error: 'The retention job failed.' }, { status: 500 });
  }
}
