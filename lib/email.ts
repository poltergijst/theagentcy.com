import { BRAND_TITLE, PROMISES } from '@/lib/offer';

type Email = {
  subject: string;
  text: string;
  /** The same key is sent only once within 24 hours, so a repeated step sends no second email. */
  key: string;
  /** Lets the owner find the job when the email can't be delivered. */
  projectId?: string;
};

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Never throws, because an email that fails must not undo or stop the work. */
async function send(to: string, { subject, text, key, projectId }: Email): Promise<boolean> {
  if (!emailConfigured()) return false;
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let canRetry = true;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM,
          to,
          // Titles come from the chat, and a subject is one line.
          subject: subject.replace(/\s+/g, ' ').slice(0, 150),
          text,
          ...(PROMISES.contactEmail ? { reply_to: PROMISES.contactEmail } : {}),
          ...(projectId ? { tags: [{ name: 'project_id', value: projectId }] } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
      problem = `status ${res.status}`;
      canRetry = res.status === 429 || res.status >= 500;
    } catch (error) {
      problem = error instanceof Error ? error.name : 'unknown error';
    }
    if (!canRetry || attempt === 2) {
      // Without the address, because logs hold no personal data.
      console.error(`Unable to send email ${key.split('/')[0]} for project ${projectId ?? 'none'}: ${problem}.`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** Tells the owner about something only a person can solve. Also logged, for when email itself is the problem. */
export async function alertOwner(key: string, subject: string, text: string, projectId?: string) {
  console.error(`OWNER ACTION: ${subject}${projectId ? ` (project ${projectId})` : ''}`);
  const to = process.env.OWNER_EMAIL;
  if (!to) return false;
  const link = projectId && new URL(`/owner?project=${projectId}`, process.env.NEXT_PUBLIC_SITE_URL).href;
  return send(to, { key: `owner-${key}`, subject, text: link ? `${text}\n\nOpen this job:\n${link}` : text, projectId });
}

const FOOTER = PROMISES.contactEmail
  ? `Questions? Reply to this email.`
  : `This is an automatic message, and replies to it aren't read.`;

export async function emailClient(to: string, email: Email) {
  const sent = await send(to, { ...email, text: `${email.text}\n\n${FOOTER}\n\n${BRAND_TITLE}` });
  if (!sent && emailConfigured()) {
    await alertOwner(
      `unsent-${email.key}`,
      'An email to a client could not be sent',
      `The email "${email.key.split('/')[0]}" could not be sent. The client can still see the news on their job page.`,
      email.projectId
    );
  }
}
