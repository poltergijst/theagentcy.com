import { access, answer, call, check, control, mails, owner, patch, pay, portal, quote, readState, send, session, sleep, until } from './support/client.mjs';

let r;
let v;
let i;
const fact = async (f) => { session.cookie = ''; i = (await call('/api/chat', { message: 'FACT{' + f + '}FACT' })).body.projectId; return call('/api/chat', { projectId: i, message: 'approve' }); };
for (const f of ['See http://menu.site/menu_(en)', '**http://menu.site/menu**', '`http://menu.site/menu`', '[Menu](http://menu.site/menu)', '[http://menu.site/menu](http://menu.site/menu).', '(see http://menu.site/menu).', 'Read http://menu.site/a_b_', '_http://menu.site/menu_', 'http://menu.site/menu(card)', 'Book: http://menu.site/menu, or call']) {
  r = await fact(f);
  check('works: ' + f, !!r.body.sheet?.quoteId, r.body.reply);
}
for (const f of ['http://menu.site/gone', '**http://menu.site/gone_(en)**', '_http://menu.site/gone_']) {
  r = await fact(f);
  check('still broken: ' + f, r.body.sheet?.quoteId === null && /http:\/\/menu\.site\/gone(_\(en\))? is broken \(404\)/.test(r.body.reply), r.body);
}

// The owner delivers while the client accepts.
const files = async (i, n) => JSON.stringify((await readState()).db.site_versions.find(x => x.project_id === i && x.version === n));
const a = await pay('d1');
await until(a.id, ['review']);
await control({ speedFails: 1 });
await answer(a.id, 'changes', { request: 'Bigger' });
await until(a.id, ['stopped']);
await control({ speedFails: 0 });
let before = await files(a.id, 1);
await control({ slowFiles: 1000 });
let p = owner({ action: 'deliver', projectId: a.id });
await sleep(400);
r = await answer(a.id, 'accept', { version: 1 });
const o = await p;
v = await portal(a.id);
check('accepting wins from delivering', r.status === 200 && o.status === 409 && v.stage === 'accepted' && v.version === 1, [r, o, v.stage]);
check('and version 1 stays as accepted', await files(a.id, 1) === before && before.includes(v.previewUrl));

// A check that ends after the client accepted.
const b = await pay('d2');
await until(b.id, ['review']);
before = await files(b.id, 1);
await control({ slowSpeedCheck: 2500 });
await answer(b.id, 'changes', { request: 'Bigger' });
for (let n = 0; n < 100; n++) {
  if ((await readState()).db.agency_tasks.some(t => t.project_id === b.id && t.input_artifact.step === 'check' && t.status === 'running'))
    break;
  await sleep(100);
}
await sleep(900);
await patch('projects', 'id=eq.' + b.id, { status: 'qa_review' });
r = await answer(b.id, 'accept', { version: 1 });
await sleep(3000);
v = await portal(b.id);
check('a late check keeps the accepted version', r.status === 200 && v.version === 1 && v.stage === 'accepted' && await files(b.id, 1) === before && before.includes(v.previewUrl), [r, v.stage]);
const e = await pay('d3');
await until(e.id, ['review']);
await control({ speedFails: 1 });
await answer(e.id, 'changes', { request: 'Bigger' });
await until(e.id, ['stopped']);
await control({ speedFails: 0 });
r = await owner({ action: 'deliver', projectId: e.id });
v = await portal(e.id);
check('delivering alone shows version 2', r.status === 200 && v.stage === 'review' && v.version === 2 && (await files(e.id, 2)).includes(v.previewUrl), [r, v.stage, v.version]);

// Access links for one address.
const pid = (await quote('mail'));
await patch('projects', 'id=eq.' + pid, { status: 'in_progress', client_email: 'client@example.com' });
const sent = async () => (await mails()).filter(m => [m.to].flat().includes('client@example.com')).length;
session.realIp = true;
for (let n = 0; n < 20; n++)
  await access({ email: 'client@example.com' }, '2001:db8:9:' + (n % 4) + '::1');
await sleep(800);
const s1 = await sent();
check('one connection sends at most 5 links', s1 === 5, s1);
await access({ email: 'client@example.com' }, '8.8.4.4');
await sleep(500);
check('the client still gets a link', await sent() === s1 + 1, await sent());

// Messages in chats that already run.
const chats = [];
const ipOf = (n) => `2001:db8:aa:${(n % 30).toString(16)}::1`;
for (let n = 0; n < 40; n++) {
  const chat = await send('/api/chat', { message: 'hi' }, { ip: ipOf(n) });
  if (chat.status === 200) chats.push({ id: chat.body.projectId, cookie: chat.cookie });
}
const say = (projectId, cookie, ip) => send('/api/chat', { projectId, message: 'hi' }, { ip, cookie });
const replies = [];
for (let round = 0; round < 12; round++) {
  const batch = Array.from({ length: 20 }, (_, m) => {
    const n = round * 20 + m;
    const chat = chats[n % chats.length];
    return say(chat.id, chat.cookie, ipOf(n));
  });
  replies.push(...(await Promise.all(batch)));
}
const good = replies.filter((x) => x.status === 200).length;
const fair = replies.every((x) => x.status === 200 || (x.status === 429 && x.body.everyone === false));
check('one connection has a limit for running chats', good === 160 && fair, [chats.length, good]);
r = await say(chats[1].id, chats[0].cookie, '8.8.8.8');
check('another cookie gets nothing', r.status === 404, r);
r = await say(chats[0].id, chats[0].cookie, '8.8.8.8');
check('a client elsewhere can still chat', r.status === 200, r);
