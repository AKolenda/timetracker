-- For a contractor's own site only (NEXT_PUBLIC_MANAGED_SITE), run after supabase/migrations
-- on its self-hosted Postgres. Your own database needs none of this.

-- The site's own access, behind its sign-in.
grant usage on schema public to anon;
grant select, insert, update, delete on all tables in schema public to anon;
grant execute on all functions in schema public to anon;

-- What was last copied into your invoicer, so later edits and deletions can be told apart.
create table if not exists public.merged_entries (
  entry_id text primary key,
  fields jsonb not null,
  merged_at timestamptz not null default now()
);

-- Your invoicer's access: it reads hours and keeps its own notes, and the contractor's site can't touch those.
grant usage on schema public to merger;
grant select on public.time_entries to merger;
grant select, insert, update, delete on public.merged_entries to merger;
alter table public.merged_entries enable row level security;
drop policy if exists "Merger only" on public.merged_entries;
create policy "Merger only" on public.merged_entries for all to merger using (true) with check (true);
