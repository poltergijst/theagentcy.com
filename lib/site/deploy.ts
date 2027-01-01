import { createHash } from 'node:crypto';
import type { SiteFile } from '@/lib/site/rules';

// Client sites live in a Netlify team of their own. To move to another host, replace only this file.
const API = 'https://api.netlify.com/api/v1/';
const DEPLOY_LIMIT_MS = 90_000;
const POLL_MS = 2_000;

type Deploy = { id: string; state: string; required?: string[]; deploy_ssl_url?: string; error_message?: string };

async function netlify(method: string, path: string, body?: string | object): Promise<Response> {
  const token = process.env.NETLIFY_SITES_TOKEN;
  if (!token) throw new Error('NETLIFY_SITES_TOKEN is missing.');
  const isFile = typeof body === 'string';
  return fetch(new URL(path, API), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': isFile ? 'application/octet-stream' : 'application/json',
    },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
    cache: 'no-store',
  });
}

async function read<T>(res: Response, action: string): Promise<T> {
  if (!res.ok) throw new Error(`Netlify answered ${res.status} to: ${action}.`);
  return res.json();
}

// Without dashes, because Netlify puts a deploy number in front and a domain label has at most 63 characters.
const siteName = (projectId: string) => `s-${projectId.replaceAll('-', '')}`;

/** The fixed address of a paid page. Each preview has another one. */
export const liveUrl = (projectId: string) => `https://${siteName(projectId)}.netlify.app`;

/** The teams that the token can use. */
export async function listTeams(): Promise<{ name: string; slug: string }[]> {
  return read(await netlify('GET', 'accounts'), 'list teams');
}

/** The team for client sites. Without the setting it is the only team of the token, and never a guess between several. */
async function teamSlug(): Promise<string> {
  const chosen = process.env.NETLIFY_SITES_TEAM_SLUG;
  if (chosen) return chosen;
  const teams = await listTeams();
  if (teams.length !== 1) throw new Error(`NETLIFY_SITES_TEAM_SLUG is missing, and the token has ${teams.length} teams.`);
  return teams[0].slug;
}

/** Finds the site of this project, or creates it in the team for client sites. */
async function siteId(projectId: string): Promise<string> {
  const name = siteName(projectId);
  const found = await netlify('GET', `sites/${name}.netlify.app`);
  const site =
    found.status === 404
      ? await read<{ id: string }>(await netlify('POST', `${encodeURIComponent(await teamSlug())}/sites`, { name }), 'create site')
      : await read<{ id: string }>(found, 'find site');
  return site.id;
}

/** Publishes the files as a draft at an address of its own, and returns that address. */
export async function deployPreview(projectId: string, files: SiteFile[]): Promise<string> {
  const { deploy_ssl_url: url } = await publish(projectId, files, true);
  if (!url) throw new Error('Netlify returned no address for the draft.');
  return url;
}

/** Publishes the files at the fixed address of this project, and returns that address. */
export async function deployLive(projectId: string, files: SiteFile[]): Promise<string> {
  await publish(projectId, files, false);
  return liveUrl(projectId);
}

/** Throws when Netlify fails, which says nothing about the site. */
async function publish(projectId: string, files: SiteFile[], draft: boolean): Promise<Deploy> {
  const site = await siteId(projectId);
  const hashed = files.map((f) => ({ ...f, sha1: createHash('sha1').update(f.content).digest('hex') }));
  let deploy = await read<Deploy>(
    await netlify('POST', `sites/${site}/deploys`, {
      draft,
      files: Object.fromEntries(hashed.map((f) => [`/${f.path}`, f.sha1])),
    }),
    'create deploy'
  );

  // Netlify asks only for the files it doesn't have yet.
  for (const file of hashed.filter((f) => deploy.required?.includes(f.sha1))) {
    await read(await netlify('PUT', `deploys/${deploy.id}/files/${file.path}`, file.content), `upload ${file.path}`);
  }

  const deadline = Date.now() + DEPLOY_LIMIT_MS;
  while (deploy.state !== 'ready') {
    if (deploy.state === 'error') throw new Error(`Netlify could not publish the page: ${deploy.error_message}`);
    if (Date.now() > deadline) throw new Error('Publishing took too long.');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    deploy = await read<Deploy>(await netlify('GET', `sites/${site}/deploys/${deploy.id}`), 'read deploy');
  }
  return deploy;
}

/** Removes the site of a project with all its previews. A site that is already gone is fine. */
export async function deleteSite(projectId: string): Promise<void> {
  const res = await netlify('DELETE', `sites/${siteName(projectId)}.netlify.app`);
  if (!res.ok && res.status !== 404) throw new Error(`Netlify answered ${res.status} to: delete site.`);
}
