-- 0001_control_plane.sql
-- UDL control plane: the small, relational, transactional tables. Corpus data
-- itself lives as Parquet in the private `lake` bucket (see
-- internal_docs/architecture.md, "Lake contract").
--
-- Applied through the Supabase MCP (`apply_migration`). Idempotent: every
-- statement is guarded, so re-running is a no-op.
--
-- Access model (cosmo's explicit grant-and-revoke pattern):
-- - Every table carries corpus_id. `authenticated` may SELECT rows whose corpus
--   it owns, and nothing else. There are no INSERT/UPDATE/DELETE policies:
--   every write goes through a server route or an Inngest function using the
--   service role, after `requireUserId` (which also enforces ALLOWED_EMAILS).
-- - `anon` gets nothing.

begin;

------------------------------------------------------------
-- corpora
------------------------------------------------------------
create table if not exists public.corpora (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  budget_usd numeric(12, 2) not null default 25 check (budget_usd >= 0),
  auto_run_usd numeric(12, 4) not null default 0.25 check (auto_run_usd >= 0),
  status text not null default 'active' check (status in ('active', 'deleting')),
  -- Dense unit ids per corpus: ingest reserves a range with allocate_unit_ids().
  next_unit_id bigint not null default 0,
  profile jsonb,
  profile_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists corpora_owner_idx on public.corpora (owner_id);

-- Ownership test used by every policy. SECURITY DEFINER so policies on child
-- tables do not recurse through corpora's own RLS.
create or replace function public.owns_corpus(p_corpus uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.corpora c
    where c.id = p_corpus and c.owner_id = (select auth.uid())
  );
$$;
revoke all on function public.owns_corpus(uuid) from public, anon;
grant execute on function public.owns_corpus(uuid) to authenticated, service_role;

------------------------------------------------------------
-- sources: one uploaded file each
------------------------------------------------------------
create table if not exists public.sources (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('csv', 'jsonl', 'json', 'xlsx', 'eml', 'mbox', 'pdf', 'text', 'zip')),
  raw_path text not null unique,
  bytes bigint not null default 0,
  status text not null default 'uploading'
    check (status in ('uploading', 'uploaded', 'queued', 'ingesting', 'ready', 'error')),
  progress integer not null default 0 check (progress between 0 and 100),
  mapping jsonb,
  documents integer not null default 0,
  units bigint not null default 0,
  needs_ocr integer not null default 0,
  -- Reserved unit id range [unit_id_start, unit_id_end); a retry reuses it.
  unit_id_start bigint,
  unit_id_end bigint,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sources_corpus_idx on public.sources (corpus_id);

------------------------------------------------------------
-- columns: answers that stay (Jev sweeps, and free flags at ingest)
------------------------------------------------------------
create table if not exists public.columns (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  name text not null check (name ~ '^[a-z_][a-z0-9_]{0,62}$'),
  question text not null,
  answer_type text not null default 'boolean' check (answer_type in ('boolean', 'choice', 'score')),
  options jsonb,
  unit_kind text not null check (unit_kind in ('message', 'thread', 'page', 'document', 'row')),
  origin text not null default 'sweep' check (origin in ('ingest', 'sweep')),
  model text,
  model_version text,
  question_hash text,
  threshold numeric(5, 4),
  precision numeric(5, 4),
  recall numeric(5, 4),
  calibration_n integer,
  coverage_units bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  status text not null default 'sampling' check (status in ('sampling', 'building', 'built', 'failed')),
  built_at timestamptz,
  created_at timestamptz not null default now(),
  unique (corpus_id, name)
);
create index if not exists columns_corpus_idx on public.columns (corpus_id);

------------------------------------------------------------
-- lake_files: the manifest. A Parquet file is queryable only once it has a row.
------------------------------------------------------------
create table if not exists public.lake_files (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  source_id uuid references public.sources (id) on delete set null,
  dataset text not null check (dataset ~ '^(units:(message|thread|page|document|row)|column|table:[a-z_][a-z0-9_]{0,62})$'),
  column_id uuid references public.columns (id) on delete cascade,
  path text not null unique,
  rows bigint not null default 0,
  bytes bigint not null default 0,
  min_unit bigint,
  max_unit bigint,
  created_at timestamptz not null default now(),
  check ((dataset = 'column') = (column_id is not null))
);
create index if not exists lake_files_corpus_idx on public.lake_files (corpus_id, dataset);
create index if not exists lake_files_source_idx on public.lake_files (source_id);
create index if not exists lake_files_column_idx on public.lake_files (column_id);

------------------------------------------------------------
-- sets: saved unit-id lists (sets/<id>.parquet), not in lake_files
------------------------------------------------------------
create table if not exists public.sets (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  name text,
  unit_kind text not null check (unit_kind in ('message', 'thread', 'page', 'document', 'row')),
  units bigint not null default 0,
  defining_op_id uuid,
  path text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists sets_corpus_idx on public.sets (corpus_id);

------------------------------------------------------------
-- sweeps and their chunks
------------------------------------------------------------
create table if not exists public.sweeps (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  column_ids uuid[] not null default '{}',
  target_set_id uuid references public.sets (id) on delete set null,
  unit_kind text not null check (unit_kind in ('message', 'thread', 'page', 'document', 'row')),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'finalizing', 'done', 'failed', 'cancelled', 'budget_exceeded')),
  units_total bigint not null default 0,
  est_cost_usd numeric(12, 6) not null default 0,
  observed_rps numeric(8, 2),
  throttle_count integer not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists sweeps_corpus_idx on public.sweeps (corpus_id);
-- One running sweep per corpus.
create unique index if not exists sweeps_one_running_per_corpus
  on public.sweeps (corpus_id) where status in ('queued', 'running', 'finalizing');

create table if not exists public.sweep_chunks (
  sweep_id uuid not null references public.sweeps (id) on delete cascade,
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  chunk_no integer not null,
  first_row bigint not null,
  last_row bigint not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  attempts integer not null default 0,
  units integer not null default 0,
  input_tokens bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  throttle_count integer not null default 0,
  last_error text,
  started_at timestamptz,
  finished_at timestamptz,
  primary key (sweep_id, chunk_no)
);
create index if not exists sweep_chunks_corpus_idx on public.sweep_chunks (corpus_id, status);

------------------------------------------------------------
-- calibration labels
------------------------------------------------------------
create table if not exists public.calibration_labels (
  column_id uuid not null references public.columns (id) on delete cascade,
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  unit_id bigint not null,
  p numeric(6, 5),
  label boolean,
  weight numeric(10, 4) not null default 1,
  created_at timestamptz not null default now(),
  primary key (column_id, unit_id)
);
create index if not exists calibration_labels_corpus_idx on public.calibration_labels (corpus_id);

------------------------------------------------------------
-- chats (an investigation is a chat)
------------------------------------------------------------
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text,
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists chats_corpus_idx on public.chats (corpus_id);
create index if not exists chats_owner_idx on public.chats (owner_id);

------------------------------------------------------------
-- ops: plan steps and the ledger, one row per operation
------------------------------------------------------------
create table if not exists public.ops (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  chat_id uuid references public.chats (id) on delete set null,
  message_id text,
  seq integer,
  parent_op_id uuid references public.ops (id) on delete set null,
  actor_kind text not null check (actor_kind in ('user', 'agent', 'subagent', 'system')),
  actor text,
  op text not null check (op in ('ingest', 'sql', 'sample', 'sweep', 'audit', 'investigate', 'agent_turn')),
  args jsonb not null default '{}'::jsonb,
  rung smallint check (rung between 0 and 4),
  unit_kind text,
  model text,
  model_version text,
  units_in bigint,
  units_out bigint,
  est_units_out bigint,
  est_cost_usd numeric(12, 6) not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  saved_usd numeric(12, 6) not null default 0,
  input_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  bytes_scanned bigint not null default 0,
  cache_hit boolean not null default false,
  needs_approval boolean not null default false,
  approved_at timestamptz,
  status text not null default 'running'
    check (status in ('awaiting_approval', 'running', 'done', 'error', 'declined', 'cancelled')),
  error text,
  audit jsonb,
  result_set_id uuid references public.sets (id) on delete set null,
  sweep_id uuid references public.sweeps (id) on delete set null,
  duration_ms integer,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ops_corpus_idx on public.ops (corpus_id, created_at desc);
create index if not exists ops_chat_idx on public.ops (chat_id);
create index if not exists ops_parent_idx on public.ops (parent_op_id);
create index if not exists ops_set_idx on public.ops (result_set_id);
create index if not exists ops_sweep_idx on public.ops (sweep_id);
create index if not exists sweeps_target_set_idx on public.sweeps (target_set_id);

------------------------------------------------------------
-- findings
------------------------------------------------------------
create table if not exists public.findings (
  id uuid primary key default gen_random_uuid(),
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  chat_id uuid references public.chats (id) on delete set null,
  title text not null,
  body text,
  status text not null default 'lead' check (status in ('lead', 'corroborated', 'refuted')),
  owner_id uuid references auth.users (id) on delete set null,
  op_ids uuid[] not null default '{}',
  promoted_at timestamptz,
  promoted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists findings_corpus_idx on public.findings (corpus_id);
create index if not exists findings_chat_idx on public.findings (chat_id);
create index if not exists findings_owner_idx on public.findings (owner_id);
create index if not exists findings_promoted_by_idx on public.findings (promoted_by);

create table if not exists public.finding_citations (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references public.findings (id) on delete cascade,
  corpus_id uuid not null references public.corpora (id) on delete cascade,
  unit_id bigint not null,
  quote text,
  note text
);
create index if not exists finding_citations_finding_idx on public.finding_citations (finding_id);
create index if not exists finding_citations_corpus_idx on public.finding_citations (corpus_id);

------------------------------------------------------------
-- Cost per corroborated finding (Ledger screen)
------------------------------------------------------------
create or replace view public.findings_cost
with (security_invoker = true) as
select
  c.id as corpus_id,
  coalesce((select sum(o.cost_usd) from public.ops o where o.corpus_id = c.id), 0) as spend_usd,
  (select count(*) from public.findings f where f.corpus_id = c.id and f.status = 'corroborated') as corroborated,
  case
    when (select count(*) from public.findings f where f.corpus_id = c.id and f.status = 'corroborated') = 0 then null
    else coalesce((select sum(o.cost_usd) from public.ops o where o.corpus_id = c.id), 0)
      / (select count(*) from public.findings f where f.corpus_id = c.id and f.status = 'corroborated')
  end as usd_per_finding
from public.corpora c;

------------------------------------------------------------
-- Unit id allocation (service role only)
------------------------------------------------------------
create or replace function public.allocate_unit_ids(p_corpus uuid, p_n bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start bigint;
begin
  if p_n is null or p_n < 0 then
    raise exception 'allocate_unit_ids: p_n must be >= 0';
  end if;
  update public.corpora
    set next_unit_id = next_unit_id + p_n
    where id = p_corpus
    returning next_unit_id - p_n into v_start;
  if v_start is null then
    raise exception 'allocate_unit_ids: corpus not found';
  end if;
  return v_start;
end;
$$;
revoke all on function public.allocate_unit_ids(uuid, bigint) from public, anon, authenticated;
grant execute on function public.allocate_unit_ids(uuid, bigint) to service_role;

------------------------------------------------------------
-- RLS and grants
------------------------------------------------------------
alter table public.corpora enable row level security;
drop policy if exists corpora_owner_select on public.corpora;
create policy corpora_owner_select on public.corpora
  for select to authenticated using (owner_id = (select auth.uid()));

do $$
declare
  t text;
begin
  foreach t in array array['sources', 'columns', 'lake_files', 'sets', 'sweeps', 'sweep_chunks',
    'calibration_labels', 'chats', 'ops', 'findings', 'finding_citations']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select public.owns_corpus(corpus_id)))',
      t || '_owner_select', t);
  end loop;
end;
$$;

revoke all on public.corpora, public.sources, public.columns, public.lake_files, public.sets,
  public.sweeps, public.sweep_chunks, public.calibration_labels, public.chats, public.ops,
  public.findings, public.finding_citations, public.findings_cost from anon, authenticated;
grant select on public.corpora, public.sources, public.columns, public.lake_files, public.sets,
  public.sweeps, public.sweep_chunks, public.calibration_labels, public.chats, public.ops,
  public.findings, public.finding_citations, public.findings_cost to authenticated;
grant all on public.corpora, public.sources, public.columns, public.lake_files, public.sets,
  public.sweeps, public.sweep_chunks, public.calibration_labels, public.chats, public.ops,
  public.findings, public.finding_citations, public.findings_cost to service_role;

------------------------------------------------------------
-- Realtime: ingest progress and sweep chunks (RLS applies to subscribers)
------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sources') then
    alter publication supabase_realtime add table public.sources;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sweep_chunks') then
    alter publication supabase_realtime add table public.sweep_chunks;
  end if;
end;
$$;

------------------------------------------------------------
-- Storage: the private `lake` bucket
------------------------------------------------------------
-- The bucket already exists (Sprint 0); this makes its limits explicit. The
-- project-wide upload limit still caps single files below this.
insert into storage.buckets (id, name, public)
values ('lake', 'lake', false)
on conflict (id) do nothing;

update storage.buckets
set public = false,
    file_size_limit = 10737418240, -- 10 GB
    allowed_mime_types = array[
      'text/csv', 'text/plain', 'text/markdown', 'application/json', 'application/x-ndjson',
      'application/jsonl', 'message/rfc822', 'application/mbox', 'application/pdf',
      'application/zip', 'application/x-zip-compressed',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.apache.parquet', 'application/octet-stream'
    ]
where id = 'lake';

-- A user may write only to a server-issued raw path of a corpus they own: the
-- object name must equal a `sources.raw_path` that is still `uploading`.
-- Everything else in the bucket (units, columns, tables, sets, staging) is
-- written by the server with the S3 keys or the service role.
drop policy if exists lake_raw_owner_insert on storage.objects;
create policy lake_raw_owner_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'lake'
    and (storage.foldername(objects.name))[1] = 'corpora'
    and (storage.foldername(objects.name))[3] = 'raw'
    and exists (
      select 1
      from public.sources s
      join public.corpora c on c.id = s.corpus_id
      where s.raw_path = objects.name
        and s.status = 'uploading'
        and c.owner_id = (select auth.uid())
        and c.id::text = (storage.foldername(objects.name))[2]
    )
  );

-- Read back only your own raw uploads (the resumable protocol checks the
-- object); lake data is never served to browsers directly.
drop policy if exists lake_raw_owner_select on storage.objects;
create policy lake_raw_owner_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'lake'
    and (storage.foldername(objects.name))[1] = 'corpora'
    and (storage.foldername(objects.name))[3] = 'raw'
    and exists (
      select 1 from public.corpora c
      where c.id::text = (storage.foldername(objects.name))[2]
        and c.owner_id = (select auth.uid())
    )
  );

commit;
