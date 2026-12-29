import { randomUUID } from 'node:crypto';
import { controls, once, state } from './state.mjs';

const DEFAULTS = {
  projects: () => ({
    access_token: randomUUID(),
    deposit_received_at: null,
    late_alerted_at: null,
    refund_requested_at: null,
    on_hold: false,
    ended_at: null,
    hosting_ends_at: null,
    planning_started_at: null,
    planning_attempts: 0,
    change_rounds: 0,
    review_started_at: null,
    stripe_session_id: null,
  }),
  change_requests: () => ({ round: null }),
};
/** Tables that lose their rows together with a project. */
const CHILDREN = ['access_links', 'messages', 'agency_tasks', 'project_files', 'site_versions', 'change_requests'];

let created = 0;
const now = () => new Date().toISOString();
const newRow = (table, row) => ({
  id: randomUUID(),
  // Each row is a little later than the one before, as in a real database.
  created_at: new Date(Date.now() + ++created).toISOString(),
  retry_count: 0,
  accepted_at: now(),
  started_at: null,
  scope_json: {},
  ...DEFAULTS[table]?.(),
  ...row,
});

const list = (text) => text.slice(1, -1).split(',').map((item) => item.replace(/"/g, ''));

/** A LIKE pattern as a regular expression: % is anything, and a backslash makes the next character plain. */
const like = (pattern) => {
  const source = pattern.replace(/\\(.)|%|[.*+?^${}()|[\]]/g, (found, plain) => (plain ? `\\${plain}` : found === '%' ? '[^]*' : `\\${found}`));
  return new RegExp(`^${source}$`, 'i');
};

const asText = (value) => (typeof value === 'object' ? JSON.stringify(value ?? '') : String(value ?? ''));

const OPERATORS = {
  eq: (value, wanted) => String(value) === wanted,
  neq: (value, wanted) => String(value) !== wanted,
  in: (value, wanted) => list(wanted).includes(String(value)),
  is: (value) => value == null,
  gt: (value, wanted) => value != null && value > wanted,
  gte: (value, wanted) => value != null && value >= wanted,
  lt: (value, wanted) => value != null && value < wanted,
  like: (value, wanted) => like(wanted).test(asText(value)),
  ilike: (value, wanted) => like(wanted).test(asText(value)),
};
/** Parameters that choose columns or order, not rows. */
const NOT_A_FILTER = ['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'];

function matches(row, key, filter) {
  if (NOT_A_FILTER.includes(key)) return true;
  if (key === 'or') {
    // The only "or" in the app: hosting that has ended or never started.
    const before = filter.match(/hosting_ends_at\.lt\.([^)]+)/)?.[1];
    if (!before) throw new Error(`No stand-in for or=${filter}`);
    return row.hosting_ends_at == null || row.hosting_ends_at < before;
  }
  const [column, field] = key.split('->>');
  const value = field ? row[column]?.[field] : row[column];
  const [, not, operator, wanted] = filter.match(/^(not\.)?([a-z]+)\.([^]*)$/) ?? [];
  if (!OPERATORS[operator]) throw new Error(`No stand-in for ${key}=${filter}`);
  return OPERATORS[operator](value, wanted) !== Boolean(not);
}

function insert(table, body, prefer) {
  const { db } = state;
  const rows = db[table];
  const ignore = prefer.includes('ignore-duplicates');
  if (table === 'project_files') {
    for (const file of JSON.parse(body)) {
      const known = rows.find((row) => row.project_id === file.project_id && row.path === file.path);
      if (known) Object.assign(known, file);
      else rows.push(file);
    }
    return [];
  }
  if (table === 'site_versions' || table === 'site_acceptances') {
    const row = JSON.parse(body);
    const known = rows.find((r) => r.project_id === row.project_id && (table === 'site_acceptances' || r.version === row.version));
    if (!known) rows.push({ accepted_at: now(), ...row });
    else if (!ignore) Object.assign(known, row);
    return [];
  }
  const input = [JSON.parse(body)].flat();
  if (ignore && rows.some((row) => row.id === input[0].id)) return [];
  const added = input.map((row) => newRow(table, row));
  rows.push(...added);
  return added;
}

/** Answers the part of Supabase's REST API that the app uses. */
export function database(req, url, body, send) {
  const { db, counters } = state;
  if (url.pathname.endsWith('/rpc/count_usage')) {
    const key = JSON.parse(body).usage_key;
    counters[key] = (counters[key] ?? 0) + 1;
    return send(200, counters[key]);
  }

  const table = url.pathname.split('/').pop();
  if (!db[table]) return send(404, { message: `No stand-in for ${table}` });
  const broken = () => send(400, { message: 'broken on purpose' });
  if (controls.failNext === `${req.method} ${table}`) {
    once('failNext');
    return broken();
  }
  if (req.method === 'POST' && table === 'messages' && controls.failMessage && body.includes(controls.failMessage)) {
    once('failMessage');
    state.failedMessages++;
    return broken();
  }

  const single = (req.headers.accept ?? '').includes('vnd.pgrst.object');
  if (req.method === 'POST') {
    const added = insert(table, body, req.headers.prefer ?? '');
    return send(201, single ? added[0] : added);
  }

  let rows = db[table].filter((row) => [...url.searchParams].every(([key, filter]) => matches(row, key, filter)));
  const order = url.searchParams.get('order');
  if (order) {
    const [column, direction] = order.split('.');
    const sign = direction === 'desc' ? -1 : 1;
    rows = rows.toSorted((a, b) => (a[column] > b[column] ? sign : a[column] < b[column] ? -sign : 0));
  }

  if (req.method === 'PATCH') {
    const change = JSON.parse(body);
    const [first] = rows;
    const taken = (row) => row !== first && row.project_id === first.project_id && row.round === change.round;
    if (table === 'change_requests' && first && change.round != null && db[table].some(taken)) {
      return send(409, { code: '23505', message: 'duplicate' });
    }
    rows.forEach((row) => Object.assign(row, change));
  }
  if (req.method === 'DELETE') {
    db[table] = db[table].filter((row) => !rows.includes(row));
    if (table === 'projects') {
      const gone = rows.map((row) => row.id);
      for (const child of CHILDREN) db[child] = db[child].filter((row) => !gone.includes(row.project_id));
    }
  }

  const range = { 'content-range': `*/${rows.length}` };
  if (req.method === 'DELETE') return send(200, rows, range);
  if (req.method === 'HEAD') return send(200, undefined, range);
  const limit = url.searchParams.get('limit');
  if (limit) rows = rows.slice(0, Number(limit));
  if (single) return rows.length === 1 ? send(200, rows[0]) : send(406, { code: 'PGRST116', message: `rows ${rows.length}` });
  setTimeout(() => send(200, rows, range), table === 'project_files' ? once('slowFiles') : 0);
}
