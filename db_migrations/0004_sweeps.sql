-- 0004_sweeps.sql
-- Sprint 2: what sweeps, chunks and the sample need beyond 0001. Idempotent.
--
-- - sweeps: the op that meters it, who started it, chunk size, the targets
--   file, the error that ended it, and a cancel/close timestamp.
-- - sweep_chunks: the staging file a chunk wrote, units it could not answer.
-- - calibration_labels: which sample draw a unit came from (resamples add
--   draws), so a readout can be limited to the latest draw.
-- - Realtime on `sweeps` too, so the running screen sees status changes.

begin;

alter table public.sweeps add column if not exists op_id uuid references public.ops (id) on delete set null;
alter table public.sweeps add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.sweeps add column if not exists chunk_size integer not null default 2000 check (chunk_size between 1 and 10000);
alter table public.sweeps add column if not exists chunks_total integer not null default 0;
alter table public.sweeps add column if not exists targets_path text;
alter table public.sweeps add column if not exists mean_tokens numeric(12, 2);
alter table public.sweeps add column if not exists error text;
create index if not exists sweeps_op_idx on public.sweeps (op_id);
create index if not exists sweeps_created_by_idx on public.sweeps (created_by);

alter table public.sweep_chunks add column if not exists staging_path text;
alter table public.sweep_chunks add column if not exists failed_units integer not null default 0;

alter table public.calibration_labels add column if not exists draw integer not null default 1;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sweeps') then
    alter publication supabase_realtime add table public.sweeps;
  end if;
end;
$$;

commit;
