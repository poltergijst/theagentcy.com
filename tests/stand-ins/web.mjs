import { createHash } from 'node:crypto';
import { controls, once, state } from './state.mjs';

/** Netlify: one site per job, and a new address for each deploy. */
function netlify(req, path, body, send) {
  const { host, published } = state;
  if (req.headers.authorization !== 'Bearer test-netlify') return send(401, {});
  host.calls.push(`${req.method} ${path}`);
  if (controls.failNext === 'netlify') {
    once('failNext');
    return send(503, {});
  }

  if (path === '/accounts') return send(200, controls.teams.map((slug) => ({ slug, name: `Team ${slug}` })));
  let match = path.match(/^\/sites\/([^/]+)\.netlify\.app$/);
  if (match) {
    const id = host.sites[match[1]];
    if (req.method !== 'DELETE') return id ? send(200, { id }) : send(404, {});
    delete host.sites[match[1]];
    return send(id ? 204 : 404);
  }
  if (path === '/test-team/sites') {
    const { name } = JSON.parse(body);
    if (host.sites[name] || name.length > 37) return send(422, {});
    host.sites[name] = `id_${name}`;
    return send(201, { id: host.sites[name] });
  }
  match = path.match(/^\/sites\/id_([^/]+)\/deploys$/);
  if (match) {
    const name = match[1];
    const deploy = JSON.parse(body);
    const number = published.filter((p) => p.name === name).length + 1;
    published.push({ name, ...deploy });
    const required = [...new Set(Object.values(deploy.files))].filter((hash) => !host.files[hash]);
    const id = `d${number}x${name}`;
    host.deploys[id] = { number, name, required, polls: 0 };
    return send(200, {
      id,
      state: required.length ? 'uploading' : 'ready',
      required,
      deploy_ssl_url: `https://p${number}--${name}.netlify.app`,
    });
  }
  match = path.match(/^\/deploys\/([^/]+)\/files\/(.+)$/);
  if (match) {
    const hash = createHash('sha1').update(body).digest('hex');
    if (req.headers['content-type'] !== 'application/octet-stream' || !host.deploys[match[1]].required.includes(hash)) return send(400, {});
    host.files[hash] = body;
    state.lastFiles[match[2]] = body;
    return send(200, {});
  }
  match = path.match(/^\/sites\/[^/]+\/deploys\/(.+)$/);
  if (match) {
    const deploy = host.deploys[match[1]];
    const ready = deploy.required.every((hash) => host.files[hash]) && deploy.polls++ > 0;
    return send(200, {
      id: match[1],
      state: ready ? 'ready' : 'processing',
      deploy_ssl_url: `https://p${deploy.number}--${deploy.name}.netlify.app`,
    });
  }
  return send(404, {});
}

/** The first deploy of a site is slow and hard to read. */
function pageSpeed(url, send) {
  if (!url.searchParams.get('url')) return send(400, { error: { message: 'Required parameter: url' } });
  const first = new URL(url.searchParams.get('url')).hostname.startsWith('p1-');
  const wait = once('slowSpeedCheck');
  const good = wait > 0 || !first;
  const result = {
    categories: {
      performance: { score: wait || (good && !controls.speedFails) ? 0.95 : 0.6 },
      accessibility: { score: good ? 1 : 0.7, auditRefs: [{ id: 'contrast' }] },
    },
    audits: { contrast: { score: good ? 1 : 0, title: 'Contrast too low' } },
  };
  setTimeout(() => send(200, { lighthouseResult: result }), wait);
}

function resend(req, body, send) {
  const key = req.headers['idempotency-key'];
  if (controls.mailStatus && !key.startsWith('owner')) return send(controls.mailStatus, {});
  if (req.headers.authorization !== 'Bearer re_test') return send(401, {});
  if (!state.mails.some((mail) => mail.key === key)) state.mails.push({ key, ...JSON.parse(body) });
  return send(200, { id: 'm' });
}

const FIRST_PAGE =
  '<h1 id="top">x</h1><a class="b" href="#nope">a</a><a href="https://gone.site/x">g</a><a href="http://169.254.169.254/x">i</a>';
const LATER_PAGE =
  '<h1 id="top">x</h1><a href="#top">a</a><a href="mailto:a@b.c">m</a><a href="https://good.site/">g</a><a href="https://client.site/boeken">b</a>';

function preview(host, send) {
  if (controls.hostsGone.includes(host)) return send(404, {});
  if (controls.hostDown === host) return send(503, {});
  return send(200, host.startsWith('p1-') ? FIRST_PAGE : LATER_PAGE, { 'content-type': 'text/html' });
}

/** Every web address outside this computer, as /web/<host>/<path>. */
export function web(req, url, body, send) {
  const [host, ...rest] = url.pathname.slice('/web/'.length).split('/');
  const path = `/${rest.join('/')}`;
  if (host === 'api.netlify.com') return netlify(req, path.replace('/api/v1', ''), body, send);
  if (host === 'api.resend.com') return resend(req, body, send);
  if (host === 'www.googleapis.com') return pageSpeed(url, send);
  if (host.endsWith('.netlify.app')) return preview(host, send);

  state.visited.push(host);
  if (host === 'menu.site') return send(['/menu_(en)', '/menu', '/a_b_'].includes(path) ? 200 : 404, {});
  const dead = host === 'gone.site' || (host.endsWith('client.site') && controls.clientLinkDead);
  return send(dead ? 404 : 200, {});
}
