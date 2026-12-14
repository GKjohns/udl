-- 0002_app_errors.sql
-- Fingerprinted error capture, adapted from cosmo's 0009: in `public` (UDL has
-- no analytics schema or employee flag) and with an optional corpus_id so an
-- ingest failure shows on that corpus's screen. Owners read their corpus's
-- rows; rows with no corpus are service-role only.
--
-- Messages are sanitized in the app before fingerprinting
-- (server/utils/errorCapture.ts): quoted spans, emails, uuids and long digit
-- runs are redacted. Idempotent.

begin;

create table if not exists public.app_errors (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  corpus_id uuid references public.corpora (id) on delete cascade,
  source text not null check (source in ('server', 'client', 'inngest')),
  env text,
  route text,
  message text,
  stack_sample text,
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists app_errors_last_seen_idx on public.app_errors (last_seen desc);
create index if not exists app_errors_corpus_idx on public.app_errors (corpus_id, last_seen desc);

alter table public.app_errors enable row level security;
drop policy if exists app_errors_owner_select on public.app_errors;
create policy app_errors_owner_select on public.app_errors
  for select to authenticated
  using (corpus_id is not null and (select public.owns_corpus(corpus_id)));

revoke all on public.app_errors from anon, authenticated;
grant select on public.app_errors to authenticated;
grant all on public.app_errors to service_role;

create or replace function public.record_app_error(
  p_fingerprint text,
  p_source text default 'server',
  p_env text default null,
  p_route text default null,
  p_message text default null,
  p_stack text default null,
  p_corpus_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_fingerprint is null or btrim(p_fingerprint) = '' then
    raise exception 'record_app_error: p_fingerprint is required';
  end if;

  insert into public.app_errors (fingerprint, corpus_id, source, env, route, message, stack_sample)
  values (btrim(p_fingerprint), p_corpus_id, coalesce(p_source, 'server'), p_env, p_route, p_message, p_stack)
  on conflict (fingerprint) do update
    set count = app_errors.count + 1,
        last_seen = now(),
        env = coalesce(excluded.env, app_errors.env),
        route = coalesce(excluded.route, app_errors.route),
        message = coalesce(excluded.message, app_errors.message),
        stack_sample = coalesce(excluded.stack_sample, app_errors.stack_sample)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_app_error(text, text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.record_app_error(text, text, text, text, text, text, uuid) to service_role;

commit;
