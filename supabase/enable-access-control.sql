-- Run once on a database whose tables already exist. Keeps all data.
alter table projects add column if not exists access_token uuid not null default gen_random_uuid();

-- No policies on purpose: the public key can read and write nothing.
-- The server uses the service role key, which bypasses RLS.
alter table projects enable row level security;
alter table messages enable row level security;
alter table agency_tasks enable row level security;
