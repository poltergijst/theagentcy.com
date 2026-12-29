import { accept, call, check, patch, session, sleep } from './support/client.mjs';

const a = await call('/api/chat', { message: 'hi' });
const i = a.body.projectId;
await call('/api/chat', { projectId: i, message: 'approve' });
await accept(call, i);
const g = () => call('/api/portal/' + i).then(r => r.body);
let v = await g();
check('unpaid before the deposit', v.stage === 'unpaid' && !v.paidAt && v.depositCents === 75000 && v.balanceCents === 75000, v);
await call('/api/dev/simulate-payment', { projectId: i });
const seen = new Set();
for (let n = 0; n < 160; n++) {
  v = await g();
  seen.add(v.stage + ':' + (v.steps || []).map(s => s.mark).join());
  if (!['planning', 'working'].includes(v.stage))
    break;
  await sleep(100);
}
check('ends in review with a preview', v.stage === 'review' && /^https:/.test(v.previewUrl) && v.previewAt, v);
check('never shows a failed or stuck step while working', [...seen].every(s => !s.includes('stop')), [...seen]);
check('plan and text are readable', v.steps[0].text && v.steps[1].text && !/[{}]|"/.test(v.steps[0].text + v.steps[1].text) && !v.steps[2].text, v.steps);
check('deposit time and target 48h later', v.paidAt && Date.parse(v.dueAt) - Date.parse(v.paidAt) === 48 * 36e5, v);
const raw = JSON.stringify(v);
check('nothing internal is sent', !/qa_|signoff|retry|access_token|stripe|output_artifact|input_artifact|feedback|sales_agent/i.test(raw), raw);
check('only our own updates', v.updates.length === 2 && v.updates[0].text === 'The first preview is ready.', v.updates);
await patch('projects', 'id=eq.' + i, { status: 'in_progress' });
await patch('payment_events', 'project_id=eq.' + i, { created_at: new Date(Date.now() - 49 * 36e5).toISOString() });
await patch('agency_tasks', 'project_id=eq.' + i + '&position=eq.3', { status: 'running', started_at: new Date().toISOString() });
v = await g();
check('late after 48 hours, no preview', v.stage === 'late' && !v.previewUrl && v.steps[3].mark === 'now', v);
await patch('projects', 'id=eq.' + i, { status: 'qa_review' });
await patch('agency_tasks', 'project_id=eq.' + i + '&position=eq.3', { status: 'failed' });
v = await g();
check('failed check: stopped, no preview', v.stage === 'stopped' && !v.previewUrl && v.steps[3].mark === 'stop', v);
await patch('projects', 'id=eq.' + i, { status: 'client_review', preview_url: 'javascript:alert(1)' });
v = await g();
check('unsafe preview address is dropped', v.stage === 'review' && v.previewUrl === null, v);
session.cookie = '';
check('no cookie: 404', (await call('/api/portal/' + i)).status === 404);
