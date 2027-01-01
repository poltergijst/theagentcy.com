import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isPublicAddress } from '@/lib/network';

const MIN_PERFORMANCE = 80;
const MIN_ACCESSIBILITY = 90;

export type CheckReport = {
  problems: string[];
  /** Links from the client that lead nowhere yet. A rebuild can't fix those. */
  clientLinks: string[];
  performance: number;
  accessibility: number;
  links: number;
};

/** The addresses in a page, without the ones a browser doesn't request. */
export function findLinks(html: string) {
  const hrefs = [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  return [...new Set(hrefs)].filter((href) => !/^(mailto|tel):/i.test(href));
}

/** Whether the client gave this link, whatever way they wrote it. */
function isFromClient(href: string, clientText: string) {
  const bare = href.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  return clientText.toLowerCase().includes(bare);
}

// Our server requests these addresses, so only ordinary public websites are allowed.
function isPublicSite(url: URL) {
  return (
    /^https?:$/.test(url.protocol) &&
    !url.port &&
    !url.username &&
    /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) &&
    !/\.(local|localhost|internal|test|example|invalid)$/i.test(url.hostname)
  );
}

// Checked while connecting, because a public name can point to an internal address.
const publicLookup: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, []);
    if (!found.length || !found.every((f) => isPublicAddress(f.address))) {
      return done(Object.assign(new Error('Not a public address.'), { code: 'NOT_PUBLIC' }), []);
    }
    if (options.all) done(null, found);
    else done(null, found[0].address, found[0].family);
  });

/** Requests an address and returns the status. A redirect isn't followed, because it could lead our server anywhere. */
function statusOf(url: URL): Promise<number> {
  return new Promise((resolve, reject) => {
    const { get } = url.protocol === 'https:' ? https : http;
    get(url, { lookup: publicLookup, signal: AbortSignal.timeout(8_000) }, (res) => {
      res.destroy();
      resolve(res.statusCode ?? 0);
    }).on('error', reject);
  });
}

type LinkProblem = { text: string; /** The address is fine, but nothing is there. */ dead: boolean };

/** What is wrong with a link to another website. Null when it works, or when we can't tell. */
export async function siteProblem(url: URL): Promise<LinkProblem | null> {
  const notPublic = { text: 'is not a public web address', dead: false };
  if (!isPublicSite(url)) return notPublic;
  try {
    const status = await statusOf(url);
    // Many sites refuse robots with 401, 403 or 429. Only a missing page is a broken link.
    return status === 404 || status === 410 ? { text: `is broken (${status})`, dead: true } : null;
  } catch (error) {
    const { code } = error as { code?: string };
    if (code === 'NOT_PUBLIC') return notPublic;
    // A slow site or one that blocks our server can work fine for visitors. An unknown domain can't.
    return code === 'ENOTFOUND' ? { text: "leads to a website that doesn't exist", dead: true } : null;
  }
}

async function linkProblem(href: string, page: URL, html: string): Promise<LinkProblem | null> {
  let url: URL;
  let id: string;
  try {
    url = new URL(href, page);
    id = decodeURIComponent(url.hash.slice(1));
  } catch {
    return { text: 'is not a valid address', dead: false };
  }
  if (url.origin === page.origin && url.pathname === page.pathname) {
    return !id || html.includes(`id="${id}"`) ? null : { text: "points to a section that doesn't exist", dead: false };
  }
  return siteProblem(url);
}

async function lighthouse(page: URL) {
  const key = process.env.PAGESPEED_API_KEY;
  if (!key) throw new Error('PAGESPEED_API_KEY is missing.');

  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.searchParams.set('url', page.href);
  api.searchParams.set('strategy', 'mobile');
  api.searchParams.append('category', 'performance');
  api.searchParams.append('category', 'accessibility');
  const res = await fetch(api, {
    headers: { 'X-Goog-Api-Key': key },
    signal: AbortSignal.timeout(90_000),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`PageSpeed answered ${res.status}.`);

  const { lighthouseResult: result } = await res.json();
  const score = (name: string) => {
    const value = result?.categories?.[name]?.score;
    if (typeof value !== 'number') throw new Error(`PageSpeed returned no ${name} score.`);
    return Math.round(value * 100);
  };
  const failed = (result?.categories?.accessibility?.auditRefs ?? [])
    .map((ref: { id: string }) => result.audits?.[ref.id])
    .filter((audit: { score: number | null } | undefined) => audit?.score === 0)
    .map((audit: { title: string }) => audit.title);
  return { performance: score('performance'), accessibility: score('accessibility'), failed };
}

/** Opens the built site and checks it, with the text in which the client gave their links. Throws when a check itself can't run. */
export async function checkSite(address: string, clientText: string): Promise<CheckReport> {
  const page = new URL(address);
  const res = await fetch(page, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`The preview answered ${res.status}.`);
  const html = await res.text();

  const links = findLinks(html);
  const [linkProblems, scores] = await Promise.all([
    Promise.all(links.map((href) => linkProblem(href, page, html))),
    lighthouse(page),
  ]);

  const problems: string[] = [];
  const clientLinks: string[] = [];
  linkProblems.forEach((problem, i) => {
    if (!problem) return;
    if (problem.dead && isFromClient(links[i], clientText)) clientLinks.push(links[i]);
    else problems.push(`The link "${links[i]}" ${problem.text}.`);
  });
  if (scores.performance < MIN_PERFORMANCE) {
    problems.push(`Mobile performance scores ${scores.performance}. It must be at least ${MIN_PERFORMANCE}.`);
  }
  if (scores.accessibility < MIN_ACCESSIBILITY) {
    problems.push(
      `Accessibility scores ${scores.accessibility}. It must be at least ${MIN_ACCESSIBILITY}. Failed: ${scores.failed.join('; ')}`
    );
  }
  return { problems, clientLinks, performance: scores.performance, accessibility: scores.accessibility, links: links.length };
}
