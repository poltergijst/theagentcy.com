import type { SiteFile } from '@/lib/site/rules';

// Client sites are built in a Vercel team of their own, which holds no agency keys or client data.
const API = 'https://api.vercel.com';
const BUILD_LIMIT_MS = 150_000;
const POLL_MS = 3_000;

export type BuildResult = { ok: true; url: string } | { ok: false; error: string };

async function vercel(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = process.env.VERCEL_SITES_TOKEN;
  const teamId = process.env.VERCEL_SITES_TEAM_ID;
  if (!token || !teamId) throw new Error('VERCEL_SITES_TOKEN or VERCEL_SITES_TEAM_ID is missing.');

  const url = new URL(path, API);
  url.searchParams.set('teamId', teamId);
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Vercel answered ${res.status} to ${init.method ?? 'GET'} ${path.split('?')[0]}.`);
  return res.json();
}

async function buildLog(id: string) {
  const events: { type: string; text?: string; payload?: { text?: string } }[] = await vercel(
    `/v3/deployments/${id}/events?builds=1&limit=-1`
  );
  return events
    .filter((e) => ['stdout', 'stderr', 'fatal'].includes(e.type))
    .map((e) => e.payload?.text ?? e.text ?? '')
    .join('\n')
    .slice(-4000);
}

/**
 * Builds the site as a preview at its own address. Vercel tells search engines not to
 * index previews. Throws when Vercel itself fails, which says nothing about the site.
 */
export async function buildSite(projectId: string, files: SiteFile[]): Promise<BuildResult> {
  const name = `site-${projectId}`;
  const deployment = await vercel('/v13/deployments?skipAutoDetectionConfirmation=1&forceNew=1', {
    method: 'POST',
    body: {
      name,
      files: files.map((f) => ({ file: f.path, data: f.content, encoding: 'utf-8' })),
      projectSettings: { framework: 'nextjs' },
    },
  });
  // New projects ask visitors for a Vercel login by default. The client has none.
  await vercel(`/v9/projects/${name}`, { method: 'PATCH', body: { ssoProtection: null } });

  const deadline = Date.now() + BUILD_LIMIT_MS;
  while (Date.now() < deadline) {
    const { readyState, url } = await vercel(`/v13/deployments/${deployment.id}`);
    if (readyState === 'READY') return { ok: true, url: `https://${url}` };
    if (readyState === 'ERROR') return { ok: false, error: await buildLog(deployment.id) };
    if (readyState === 'CANCELED') throw new Error('The build was cancelled.');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('The build took too long.');
}
