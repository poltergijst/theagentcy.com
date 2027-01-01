import { APP, answer, call, check, control, daysAgo, insert, make, patch, readState, session, siteName, until } from './support/client.mjs';

/** The daily job, in the app that deletes or in the one that only counts. */
const run = async (app = APP, key = 'Bearer test-cron') => {
  const response = await fetch(`${app}/api/cron/retention`, { headers: key ? { authorization: key } : {} });
  return { status: response.status, body: await response.json() };
};
/** An unpaid chat from this many days ago. */
const chat = async (days) => {
  session.cookie = '';
  const { projectId } = (await call('/api/chat', { message: 'hi' })).body;
  await patch('projects', `id=eq.${projectId}`, { created_at: daysAgo(days) });
  await patch('messages', `project_id=eq.${projectId}`, { created_at: daysAgo(days) });
  return projectId;
};

check('no secret: refused', (await run(APP, '')).status === 404);
check('wrong secret: refused', (await run(APP, 'Bearer test-crom')).status === 404);
const old = await chat(31);
await chat(29);
const talking = await chat(60);
const held = await chat(60);
const paying = await chat(60);
const mism = await chat(60);
await insert('messages', { project_id: talking, role: 'user', content: 'x' });
await patch('projects', 'id=eq.' + held, { on_hold: true });
await insert('scope_acceptances', { project_id: paying, accepted_at: daysAgo(1) });
await insert('payment_events', { project_id: mism, outcome: 'mismatch' });
await insert('scope_acceptances', { project_id: old, accepted_at: daysAgo(31) });
const done = [];
for (let k = 0; k < 4; k++) {
  const i = await make();
  const v = await until(i, ['review', 'stopped']);
  if (v.stage !== 'review')
    check('setup', 0, v);
  await answer(i, 'accept', { version: 1 });
  done.push(i);
}
const [gone, hosted, recent, dispute] = done;
const E = daysAgo(400);
await patch('projects', 'id=eq.' + gone, { ended_at: E });
await patch('projects', 'id=eq.' + hosted, { ended_at: E, hosting_ends_at: daysAgo(-20) });
await patch('projects', 'id=eq.' + recent, { ended_at: daysAgo(300) });
await patch('projects', 'id=eq.' + dispute, { ended_at: E, on_hold: true });
await insert('access_links', { token_hash: 'o', project_id: recent, expires_at: daysAgo(2) });
await insert('access_links', { token_hash: 'n', project_id: recent, expires_at: daysAgo(.5) });
await insert('usage_counters', { key: 'a', window_start: daysAgo(3) });
await insert('usage_counters', { key: 'b', window_start: daysAgo(1) });
await insert('payment_events', { id: 'evold', outcome: 'started', created_at: daysAgo(365 * 9) });
await insert('scope_acceptances', { project_id: 'long-gone', delete_after: daysAgo(1), accepted_at: daysAgo(3000) });
const ids = d => d.db.projects.map(p => p.id);
const before = await readState();
const snap = d => JSON.stringify({ ...d.db, retention_runs: 0 });
let r = await run(process.env.DRY_RUN_URL);
let d = await readState();
const want = { unpaidProjects: 1, paidProjects: 1, acceptances: 1, payments: 1, chatCounts: 1, accessLinks: 1, failed: 0 };
check('switched off: only counts', r.body.deleted === false && JSON.stringify(r.body.counts) === JSON.stringify(want), r);
check('switched off: nothing changed', snap(d) === snap(before) && d.host.calls.every(x => !x.startsWith('DELETE')));
await control({ failNext: 'netlify' });
r = await run();
d = await readState();
check('host trouble: project stays, rest goes on', r.body.counts.failed === 1 && r.body.counts.paidProjects === 0 && r.body.counts.unpaidProjects === 1 && ids(d).includes(gone), r);
r = await run();
d = await readState();
check('next run removes it', r.body.deleted === true && r.body.counts.paidProjects === 1 && r.body.counts.failed === 0, r);
check('only the two old projects are gone', ids(before).filter(x => !ids(d).includes(x)).sort().join() === [old, gone].sort().join(), ids(d).length);
check('their chat, tasks, files and versions are gone', ['messages', 'agency_tasks', 'project_files', 'site_versions', 'change_requests'].every(t => !d.db[t].some(x => [old, gone].includes(x.project_id))));
check('their client site is gone, others stay', !d.host.sites[siteName(gone)] && [hosted, recent, dispute].every(x => d.host.sites[siteName(x)]));
const y = new Date(E).getUTCFullYear() + 8 + '-01-01T00:00:00.000Z';
check('proof of the order stays 7 years after that year', ['scope_acceptances', 'site_acceptances'].every(t => { const a = d.db[t].filter(x => x.project_id === gone); return a.length === 1 && a[0].delete_after === y; }), d.db.site_acceptances);
check('unpaid acceptance is gone', !d.db.scope_acceptances.some(x => x.project_id === old));
check('expired proof, payment and count are gone', !d.db.scope_acceptances.some(x => x.project_id === 'long-gone') && !d.db.payment_events.some(x => x.id === 'evold') && d.db.usage_counters.map(x => x.key).join() === 'b');
check('old link is gone, new one stays', d.db.access_links.map(x => x.token_hash).join() === 'n', d.db.access_links);
check('log holds numbers only', d.db.retention_runs.length === 3 && d.db.retention_runs.every(x => Object.values(x.counts).every(Number.isInteger)));
r = await run();
check('running again deletes nothing', Object.values(r.body.counts).every(x => x === 0), r);
const age = async (p, b, k = '') => +/Max-Age=(\d+)/i.exec((await fetch(APP + p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: k, 'x-forwarded-for': '8.8.8.8' }, body: b && JSON.stringify(b) })).headers.get('set-cookie') || '')?.[1] / 86400;
check('chat access lasts 30 days', await age('/api/chat', { message: 'hi' }) === 30);
const i = await make();
check('order access lasts 90 days', await age('/api/portal/' + i, null, session.cookie) === 90);
const n = (await readState()).db.projects.length;
await control({ failNext: 'POST messages' });
session.cookie = '';
r = await call('/api/chat', { message: 'hi' });
check('unsaved first message leaves no empty project', r.status === 500 && (await readState()).db.projects.length === n, r);
