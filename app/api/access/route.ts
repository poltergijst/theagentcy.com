import { NextResponse, after, type NextRequest } from 'next/server';
import { sendAccessLinks, redeemAccessLink } from '@/lib/access-links';
import { addressBlocked, linksBlockedUntil } from '@/lib/chat-limits';
import { emailConfigured } from '@/lib/email';
import { grantProjectAccess } from '@/lib/project-access';
import { readBody } from '@/lib/read-body';
import { readEmail } from '@/lib/quote';

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

/** { email } asks for a link by email. { token } uses such a link in this browser. */
export async function POST(req: NextRequest) {
  try {
    const body = await readBody(req);
    if (await linksBlockedUntil(req)) return refuse(429, 'You tried this too often. Please try again in an hour.');

    if (body.token !== undefined) {
      const project = await redeemAccessLink(body.token);
      if (!project) return refuse(410, 'This link was already used or is older than 30 minutes. Ask for a new one.');
      const res = NextResponse.json({ projectId: project.id });
      grantProjectAccess(res, project);
      return res;
    }

    const email = readEmail(body.email);
    if (!email) return refuse(400, 'Fill in a valid email address.');
    if (!emailConfigured()) return refuse(503, "We can't send emails right now. Open your job in the browser you started it in.");

    // After the answer, so that neither the text nor the waiting time shows whether we know the address.
    after(async () => {
      try {
        if (!(await addressBlocked(req, email))) await sendAccessLinks(email);
      } catch (error) {
        console.error('Unable to send an access link.', error);
      }
    });
    return NextResponse.json({ status: 'sent' });
  } catch (error) {
    console.error('Unable to handle the access link.', error);
    return refuse(500, "That didn't work. Please try again.");
  }
}
