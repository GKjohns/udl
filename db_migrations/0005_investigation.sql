-- 0005_investigation.sql
-- Sprint 3: what the investigation loop needs beyond 0001-0004. Idempotent.
--
-- - ops: `tool_call_id` links an operation to the agent's tool call (approval
--   rows are created before the call runs and claimed when it is approved);
--   two more operation kinds: `read` (full unit text) and `finding`
--   (save_finding). `message_id` holds the id of the human message a turn
--   answers, so a cell's cost is the sum of its rows.
-- - chats: updated_at.
-- - findings: the sub-agent's confidence, who made it, updated_at.
-- - sets: a name that is also the query view's name (set_<hex>), unique per corpus.

begin;

alter table public.ops add column if not exists tool_call_id text;
create index if not exists ops_chat_message_idx on public.ops (chat_id, message_id);
create index if not exists ops_tool_call_idx on public.ops (tool_call_id);
alter table public.ops drop constraint if exists ops_op_check;
alter table public.ops add constraint ops_op_check
  check (op in ('ingest', 'sql', 'sample', 'sweep', 'audit', 'investigate', 'agent_turn', 'read', 'finding'));

alter table public.chats add column if not exists updated_at timestamptz not null default now();

alter table public.findings add column if not exists confidence numeric(4, 3) check (confidence between 0 and 1);
alter table public.findings add column if not exists origin text not null default 'agent' check (origin in ('agent', 'subagent', 'user'));
alter table public.findings add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sets_corpus_name_key') then
    alter table public.sets add constraint sets_corpus_name_key unique (corpus_id, name);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sets_name_check') then
    alter table public.sets add constraint sets_name_check check (name is null or name ~ '^set_[a-z0-9_]{1,59}$');
  end if;
end;
$$;

commit;
