const MIN_PERFORMANCE = 80;
const MIN_ACCESSIBILITY = 90;

export type CheckReport = {
  problems: string[];
  performance: number;
  accessibility: number;
  links: number;
};

/** The addresses in a page, without the ones a browser doesn't request. */
export function findLinks(html: string) {
  const hrefs = [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  return [...new Set(hrefs)].filter((href) => !/^(mailto|tel):/i.test(href));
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

async function linkProblem(href: string, page: URL, html: string): Promise<string | null> {
  let url: URL;
  let id: string;
  try {
    url = new URL(href, page);
    id = decodeURIComponent(url.hash.slice(1));
  } catch {
    return `The link "${href}" is not a valid address.`;
  }

  if (url.origin === page.origin && url.pathname === page.pathname) {
    return !id || html.includes(`id="${id}"`) ? null : `The link "${href}" points to a section that doesn't exist.`;
  }
  if (url.origin !== page.origin && !isPublicSite(url)) return `The link "${href}" is not a public web address.`;

  try {
    // A redirect counts as working. Following it could lead our server anywhere.
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    // Many sites refuse robots with 401, 403 or 429. Only a missing page is a broken link.
    return res.status === 404 || res.status === 410 ? `The link "${href}" is broken (${res.status}).` : null;
  } catch (error) {
    // A slow site or one that blocks our server can work fine for visitors. An unknown domain can't.
    const code = ((error as Error).cause as { code?: string } | undefined)?.code;
    return code === 'ENOTFOUND' ? `The link "${href}" leads to a website that doesn't exist.` : null;
  }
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

/** Opens the built site and checks it. Throws when a check itself can't run. */
export async function checkSite(address: string): Promise<CheckReport> {
  const page = new URL(address);
  const res = await fetch(page, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`The preview answered ${res.status}.`);
  const html = await res.text();

  const links = findLinks(html);
  const [linkProblems, scores] = await Promise.all([
    Promise.all(links.map((href) => linkProblem(href, page, html))),
    lighthouse(page),
  ]);

  const problems = linkProblems.filter((p) => p !== null);
  if (scores.performance < MIN_PERFORMANCE) {
    problems.push(`Mobile performance scores ${scores.performance}. It must be at least ${MIN_PERFORMANCE}.`);
  }
  if (scores.accessibility < MIN_ACCESSIBILITY) {
    problems.push(
      `Accessibility scores ${scores.accessibility}. It must be at least ${MIN_ACCESSIBILITY}. Failed: ${scores.failed.join('; ')}`
    );
  }
  return { problems, performance: scores.performance, accessibility: scores.accessibility, links: links.length };
}
