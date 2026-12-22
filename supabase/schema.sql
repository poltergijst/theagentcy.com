
-- 2. Enable UUIDs
create extension if not exists "uuid-ossp";

-- 3. Projects / Deals Table
create table projects (
  id uuid primary key default uuid_generate_v4(),
  client_email text,
  client_name text,
  service_track text check (service_track in ('landing_page', 'saas_mvp', 'marketing_campaign')),
  status text default 'discovery' check (status in (
    'discovery', 'quoted', 'awaiting_payment', 'in_progress', 'qa_review', 'client_review', 'completed'
  )),
  scope_json jsonb default '{}'::jsonb,
  quoted_amount_cents integer default 0,
  stripe_session_id text,
  github_repo_url text,
  preview_url text,
  access_token uuid not null default gen_random_uuid(),
  planning_started_at timestamp with time zone,
  planning_attempts integer not null default 0,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- 4. Chat Messages
create table messages (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references projects(id) on delete cascade,
  sender_role text not null,
  content text not null,
  metadata jsonb default '{}'::jsonb,
  created_at timestamp with time zone default now()
);

-- 5. Agency Tasks (Autonomous Kanban Board)
create table agency_tasks (
  id uuid primary key default uuid_generate_v4(),
  project_id uuid references projects(id) on delete cascade,
  assigned_agent text not null,
  title text not null,
  position integer not null default 0,
  input_artifact jsonb,
  output_artifact jsonb,
  status text default 'pending' check (status in ('pending', 'running', 'failed', 'completed')),
  retry_count integer default 0,
  started_at timestamp with time zone,
  created_at timestamp with time zone default now()
);

-- 6. Row Level Security. No policies on purpose: the public key can read and write nothing.
-- The server uses the service role key, which bypasses RLS.
alter table projects enable row level security;
alter table messages enable row level security;
alter table agency_tasks enable row level security;

-- Counts requests per key and time window. Used to limit the public chat.
create table if not exists usage_counters (
  key text not null,
  window_start timestamp with time zone not null,
  count integer not null default 0,
  primary key (key, window_start)
);
alter table usage_counters enable row level security;

create or replace function count_usage(usage_key text, window_seconds integer)
returns integer
language plpgsql
set search_path = public
as $$
declare
  current_window timestamp with time zone :=
    to_timestamp(floor(extract(epoch from now()) / window_seconds) * window_seconds);
  total integer;
begin
  delete from usage_counters where window_start < now() - interval '2 days';

  insert into usage_counters as u (key, window_start, count)
  values (usage_key, current_window, 1)
  on conflict (key, window_start) do update set count = u.count + 1
  returning u.count into total;

  return total;
end;
$$;

-- Only the server may call it.
revoke execute on function count_usage(text, integer) from public, anon, authenticated;
grant execute on function count_usage(text, integer) to service_role;

-- New Supabase projects may not grant this by default.
grant all on projects, messages, agency_tasks, usage_counters to service_role;

-- Every payment Stripe reported. Refund the rows with outcome 'mismatch'.
create table if not exists payment_events (
  id text primary key,
  session_id text not null,
  project_id uuid,
  amount_cents integer,
  currency text,
  outcome text not null default 'received'
    check (outcome in ('received', 'started', 'already_started', 'mismatch')),
  created_at timestamp with time zone not null default now()
);
alter table payment_events enable row level security;
grant all on payment_events to service_role;

-- The website of each project. Every agent reads and changes the same files.
create table if not exists project_files (
  project_id uuid not null references projects(id) on delete cascade,
  path text not null,
  content text not null,
  updated_at timestamp with time zone not null default now(),
  primary key (project_id, path)
);
alter table project_files enable row level security;
grant all on project_files to service_role;

-- What each client agreed to, and when. Rows are only added, never changed.
create table if not exists scope_acceptances (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  quote_id uuid not null,
  scope_json jsonb not null,
  price_cents integer not null,
  currency text not null,
  terms_version text,
  buyer_condition text,
  buyer jsonb not null,
  conditions jsonb not null,
  accepted_at timestamp with time zone not null default now()
);
alter table scope_acceptances enable row level security;
revoke all on scope_acceptances from service_role;
grant select, insert on scope_acceptances to service_role;

-- Change rounds and acceptance of the finished page.
alter table projects add column if not exists change_rounds integer not null default 0;
alter table projects add column if not exists review_started_at timestamp with time zone;
alter table projects drop constraint if exists projects_status_check;
alter table projects add constraint projects_status_check check (status in (
  'discovery', 'quoted', 'awaiting_payment', 'in_progress', 'qa_review', 'client_review', 'accepted', 'completed'
));

-- Every version of a site that passed the checks.
create table if not exists site_versions (
  project_id uuid not null references projects(id) on delete cascade,
  version integer not null,
  files jsonb not null,
  preview_url text not null,
  created_at timestamp with time zone not null default now(),
  primary key (project_id, version)
);
alter table site_versions enable row level security;
grant all on site_versions to service_role;

-- What a client asked to change. The round is empty until the work starts, and each round can start once.
create table if not exists change_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  request text not null,
  items jsonb not null,
  round integer,
  created_at timestamp with time zone not null default now(),
  unique (project_id, round)
);
alter table change_requests enable row level security;
grant all on change_requests to service_role;

-- The version the client accepted. One row per project, only added, never changed.
create table if not exists site_acceptances (
  project_id uuid primary key references projects(id) on delete cascade,
  version integer not null,
  accepted_at timestamp with time zone not null default now()
);
alter table site_acceptances enable row level security;
revoke all on site_acceptances from service_role;
grant select, insert on site_acceptances to service_role;

-- A delayed payment can still be on its way or fail. Set a mismatch to 'refunded' once it is handled.
alter table payment_events drop constraint if exists payment_events_outcome_check;
alter table payment_events add constraint payment_events_outcome_check check (outcome in (
  'received', 'started', 'already_started', 'mismatch', 'processing', 'failed', 'refunded'
));

-- Deleting old data. The proof of what was agreed stays when a project is deleted.
alter table projects add column if not exists ended_at timestamp with time zone;
alter table projects add column if not exists hosting_ends_at timestamp with time zone;
-- Set to true during a dispute, so that nothing of this project is deleted.
alter table projects add column if not exists on_hold boolean not null default false;

alter table scope_acceptances drop constraint if exists scope_acceptances_project_id_fkey;
alter table site_acceptances drop constraint if exists site_acceptances_project_id_fkey;
alter table scope_acceptances add column if not exists delete_after timestamp with time zone;
alter table site_acceptances add column if not exists delete_after timestamp with time zone;
grant delete, update (delete_after) on scope_acceptances to service_role;
grant delete, update (delete_after) on site_acceptances to service_role;

-- One row per run, with numbers only.
create table if not exists retention_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamp with time zone not null default now(),
  deleted boolean not null,
  counts jsonb not null
);
alter table retention_runs enable row level security;
grant select, insert on retention_runs to service_role;

-- A paid job that ended early, for example after a full refund. All work on it stops.
alter table projects drop constraint if exists projects_status_check;
alter table projects add constraint projects_status_check check (status in (
  'discovery', 'quoted', 'awaiting_payment', 'in_progress', 'qa_review', 'client_review', 'accepted', 'completed', 'ended'
));

-- Links that open a job on another device. Only a hash of each link is stored.
create table if not exists access_links (
  token_hash text primary key,
  project_id uuid not null references projects(id) on delete cascade,
  expires_at timestamp with time zone not null,
  used_at timestamp with time zone
);
alter table access_links enable row level security;
grant all on access_links to service_role;
create index if not exists projects_client_email on projects (client_email);

-- When the client paid the deposit, whether the owner knows that it is late, and whether the client wants the deposit back.
alter table projects add column if not exists deposit_received_at timestamp with time zone;
alter table projects add column if not exists late_alerted_at timestamp with time zone;
alter table projects add column if not exists refund_requested_at timestamp with time zone;
