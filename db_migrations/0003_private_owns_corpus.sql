-- 0003_private_owns_corpus.sql
-- Advisor fix after 0001/0002: `public.owns_corpus` was a SECURITY DEFINER
-- function callable over PostgREST (/rest/v1/rpc/owns_corpus). Move it to a
-- `private` schema that PostgREST does not expose, repoint every policy, drop
-- the public one. Idempotent.

begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.owns_corpus(p_corpus uuid)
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
revoke all on function private.owns_corpus(uuid) from public, anon;
grant execute on function private.owns_corpus(uuid) to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array['sources', 'columns', 'lake_files', 'sets', 'sweeps', 'sweep_chunks',
    'calibration_labels', 'chats', 'ops', 'findings', 'finding_citations']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.owns_corpus(corpus_id)))',
      t || '_owner_select', t);
  end loop;
end;
$$;

drop policy if exists app_errors_owner_select on public.app_errors;
create policy app_errors_owner_select on public.app_errors
  for select to authenticated
  using (corpus_id is not null and (select private.owns_corpus(corpus_id)));

drop function if exists public.owns_corpus(uuid);

commit;
