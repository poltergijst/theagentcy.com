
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
  input_artifact jsonb,
  output_artifact jsonb,
  status text default 'pending' check (status in ('pending', 'running', 'failed', 'completed')),
  retry_count integer default 0,
  created_at timestamp with time zone default now()
);

-- 6. Row Level Security. No policies on purpose: the public key can read and write nothing.
-- The server uses the service role key, which bypasses RLS.
alter table projects enable row level security;
alter table messages enable row level security;
alter table agency_tasks enable row level security;
