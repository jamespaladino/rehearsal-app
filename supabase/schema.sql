-- Rehearsal: cloud sync schema for Supabase.
-- Run once in the Supabase dashboard: SQL Editor → New query → paste this file → Run.
-- Safe to run again (everything is "if not exists" / "or replace").
--
-- What it sets up
--   public.scripts      one row per script per user. `data` is the script JSON with each
--                       recording replaced by a reference ({hash, type}) to a file in Storage.
--   upsert_script()     writes a script only if it is newer than the copy already stored
--                       (newest edit wins, so an older device can't overwrite a newer one).
--   storage "recordings" private bucket; each user can only touch files under "<their id>/".
--
-- Row-level security means the public anon key in js/supabase-config.js can only ever reach
-- the signed-in user's own rows and files.

-- ---- Scripts ---------------------------------------------------------------

create table if not exists public.scripts (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  data jsonb,                                   -- null once deleted
  updated_at bigint not null,                   -- client time (ms) of the last content edit
  deleted boolean not null default false,       -- tombstone, so deletes reach other devices
  server_updated_at timestamptz not null default now(),  -- for "what changed since" pulls
  primary key (user_id, id)
);

create index if not exists scripts_user_changes on public.scripts (user_id, server_updated_at);

alter table public.scripts enable row level security;

drop policy if exists "Own scripts: read" on public.scripts;
create policy "Own scripts: read" on public.scripts
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "Own scripts: insert" on public.scripts;
create policy "Own scripts: insert" on public.scripts
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "Own scripts: update" on public.scripts;
create policy "Own scripts: update" on public.scripts
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Newest edit wins. Returns true if the row was written, false if the stored copy is newer.
create or replace function public.upsert_script(p_id text, p_data jsonb, p_updated_at bigint, p_deleted boolean default false)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  written boolean;
begin
  insert into public.scripts as s (user_id, id, data, updated_at, deleted, server_updated_at)
  values (auth.uid(), p_id, case when p_deleted then null else p_data end, p_updated_at, p_deleted, now())
  on conflict (user_id, id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at,
        deleted = excluded.deleted,
        server_updated_at = now()
    where s.updated_at < excluded.updated_at
  returning true into written;
  return coalesce(written, false);
end;
$$;

grant execute on function public.upsert_script(text, jsonb, bigint, boolean) to authenticated;

-- ---- Recordings (Storage) ----------------------------------------------------

insert into storage.buckets (id, name, public)
values ('recordings', 'recordings', false)
on conflict (id) do nothing;

-- Files are stored as "<user id>/<sha-256 of the audio>", so the first folder is the owner.
drop policy if exists "Own recordings: read" on storage.objects;
create policy "Own recordings: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Own recordings: upload" on storage.objects;
create policy "Own recordings: upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
