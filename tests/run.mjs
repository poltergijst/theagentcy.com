// Runs the tests against copies of the app, with stand-ins for every outside service. See README.md.
import { spawn } from 'node:child_process';
import { constants, existsSync, openSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = join(import.meta.dirname, '..');
const TESTS = import.meta.dirname;
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/**
 * Each lane has its own copy of the app and runs at the same time as the others.
 * Each group in a lane starts with empty stand-ins, and the tests in one group follow each other.
 */
const LANES = [
  { port: 3460, groups: [['retention'], ['payment', 'portal', 'accept-and-pay'], ['owner'], ['refund-status']], dryRun: true },
  { port: 3470, groups: [['links-and-limits'], ['changes', 'job-sheet'], ['restore-preview'], ['stopped-job'], ['balance']] },
  { port: 3480, groups: [['recovery'], ['email'], ['build'], ['page-rules', 'stripe-key', 'settings']] },
  { port: 3490, groups: [['screens-order'], ['screens-refund']], needsChrome: true },
  { port: 3500, groups: [['screens-preview']], needsChrome: true },
];

const ROUTES = [
  'chat', 'accept', 'review', 'owner', 'access', 'balance', 'webhooks/stripe', 'webhooks/resend', 'worker/execute', 'dev/simulate-payment',
];

const running = new Set();
function start(args, { cwd, env, log }) {
  const output = openSync(log, 'a');
  // Its own process group, because the development server starts more processes.
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', output, output], detached: true });
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
}
async function stop(child) {
  if (!running.has(child)) return;
  const ended = new Promise((resolve) => child.on('exit', resolve));
  process.kill(-child.pid, 'SIGTERM');
  await ended;
}
const stopAll = () => {
  for (const child of running) process.kill(-child.pid, 'SIGTERM');
};
process.on('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

const answers = (url) => fetch(url).then(() => true, () => false);
async function ready(url, log) {
  for (let n = 0; n < 240; n++) {
    if (await answers(url)) return;
    await sleep(250);
  }
  throw new Error(`${url} did not start. See ${log}.`);
}

/** Without the .env files, so that no real key can reach a test. */
async function copyApp(to) {
  const skip = ['node_modules', '.git', '.next', 'tests'];
  await cp(ROOT, to, {
    recursive: true,
    filter: (path) => {
      const top = relative(ROOT, path).split('/')[0];
      return !skip.includes(top) && !basename(path).startsWith('.env');
    },
  });
  await cp(join(ROOT, 'node_modules'), join(to, 'node_modules'), {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });
}

/** Only invented values. Nothing from the terminal is passed on, apart from where programs are. */
function settings(app, standIn) {
  const { PATH, HOME, TMPDIR } = process.env;
  return {
    PATH,
    HOME,
    ...(TMPDIR ? { TMPDIR } : {}),
    NEXT_TELEMETRY_DISABLED: '1',
    APP_URL: app,
    STAND_IN_URL: standIn,
    CHROME_PATH: CHROME,
    SHOTS_DIR: process.env.SHOTS_DIR ?? '',
    NEXT_PUBLIC_SITE_URL: app,
    NEXT_PUBLIC_SUPABASE_URL: standIn,
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    GOOGLE_GEMINI_BASE_URL: standIn,
    GEMINI_API_KEY: 'test',
    STRIPE_SECRET_KEY: 'sk_test_dummy',
    STRIPE_WEBHOOK_SECRET: 'whsec_dummy',
    NETLIFY_SITES_TOKEN: 'test-netlify',
    PAGESPEED_API_KEY: 'test',
    CRON_SECRET: 'test-cron',
    OWNER_SECRET: 'test-owner',
    OWNER_EMAIL: 'owner@example.com',
    RESEND_API_KEY: 're_test',
    EMAIL_FROM: 'Test <jobs@example.com>',
    // "test-hook" in base64.
    RESEND_WEBHOOK_SECRET: 'whsec_dGVzdC1ob29r',
  };
}

function runTest(name, env) {
  const start = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-warnings', join(TESTS, `${name}.test.mjs`)], { cwd: ROOT, env, detached: true });
    running.add(child);
    child.on('exit', () => running.delete(child));
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.on('exit', (code) => {
      const lines = output.split('\n');
      const passed = lines.filter((line) => line.startsWith('PASS')).length;
      const ok = code === 0 && passed > 0;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${passed} checks passed in ${Math.round((Date.now() - start) / 1000)} s`);
      if (!ok) console.log(lines.filter((line) => line && !line.startsWith('PASS')).join('\n'));
      resolve({ passed, ok });
    });
  });
}

async function runLane({ port, groups, dryRun }, work) {
  const appUrl = `http://localhost:${port}`;
  const standInUrl = `http://127.0.0.1:${port + 1}`;
  const dryUrl = `http://localhost:${port + 2}`;
  for (const url of [appUrl, standInUrl, dryUrl]) if (await answers(url)) throw new Error(`${url} is already in use.`);

  const env = { ...settings(appUrl, standInUrl), DRY_RUN_URL: dryUrl };
  const log = join(work, `${port}.log`);
  const next = ['node_modules/next/dist/bin/next', 'dev', '-H', 'localhost', '-p'];
  const appEnv = { ...env, NODE_OPTIONS: `--require "${join(TESTS, 'stand-ins/network.cjs')}"` };
  const openApp = async (dir, url, more) => {
    await copyApp(join(work, dir));
    const app = start([...next, new URL(url).port], { cwd: join(work, dir), env: { ...appEnv, ...more }, log });
    await ready(url, log);
    return app;
  };
  let standIn = start([join(TESTS, 'stand-ins/server.mjs')], { cwd: ROOT, env, log });
  await ready(standInUrl, log);

  const apps = await Promise.all([
    openApp(String(port), appUrl, { RETENTION_DELETE: 'true' }),
    // The same app with the daily deletion switched off.
    ...(dryRun ? [openApp(`${port}-dry`, dryUrl, {})] : []),
  ]);
  // The development server builds a route on its first request, which would disturb the timing.
  await Promise.all(ROUTES.map((route) => fetch(`${appUrl}/api/${route}`, { method: 'POST', body: '{}' }).catch(() => {})));
  await fetch(`${appUrl}/api/portal/x`);

  const results = [];
  for (const [n, group] of groups.entries()) {
    if (n) {
      await stop(standIn);
      standIn = start([join(TESTS, 'stand-ins/server.mjs')], { cwd: ROOT, env, log });
      await ready(standInUrl, log);
    }
    for (const test of group) results.push(await runTest(test, env));
  }
  await Promise.all([...apps, standIn].map(stop));
  return results;
}

const wanted = process.argv.slice(2);
const all = LANES.flatMap((lane) => lane.groups.flat());
const unknown = wanted.filter((name) => !all.includes(name));
if (unknown.length) {
  console.error(`No test named ${unknown.join(', ')}. Choose from: ${all.join(', ')}`);
  process.exit(1);
}

const lanes = LANES.map((lane) => ({
  ...lane,
  groups: lane.groups.map((group) => group.filter((name) => !wanted.length || wanted.includes(name))).filter((group) => group.length),
}))
  .filter((lane) => lane.groups.length)
  .filter((lane) => {
    if (!lane.needsChrome || existsSync(CHROME)) return true;
    console.log(`SKIPPED ${lane.groups.flat()}: Chrome was not found. Set CHROME_PATH to run it.`);
    return false;
  });

const work = await mkdtemp(join(tmpdir(), 'app-tests-'));
let failed = true;
try {
  const outcomes = await Promise.allSettled(lanes.map((lane) => runLane(lane, work)));
  const results = outcomes.flatMap((outcome) => outcome.value ?? []);
  for (const { reason } of outcomes) if (reason) console.error(reason);
  failed = outcomes.some((outcome) => outcome.reason) || results.some((result) => !result.ok);
  console.log(`${results.reduce((sum, result) => sum + result.passed, 0)} checks passed${failed ? ', and some failed' : ''}.`);
} finally {
  stopAll();
  if (failed) console.log(`The logs are in ${work}.`);
  else await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
