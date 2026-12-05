-- Fighter multiplayer lobby: rooms table, RLS, heartbeat, cleanup.
-- Gameplay never goes through Supabase. This table only lets players find each other.
-- Requires: Authentication -> Providers -> "Allow anonymous sign-ins" enabled.

create table public.rooms (
  id           uuid primary key default gen_random_uuid(),
  code         text        not null,
  host_user    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  host_peer    text        not null,
  host_name    text        not null default 'Pilot',
  mode         text        not null check (mode in ('coop', 'pvp')),
  seed         integer     not null,
  max_players  smallint    not null default 4 check (max_players between 2 and 8),
  player_count smallint    not null default 1 check (player_count >= 0),
  status       text        not null default 'open' check (status in ('open', 'closed')),
  created_at   timestamptz not null default now(),
  heartbeat    timestamptz not null default now(),
  constraint rooms_code_format  check (code ~ '^[A-Z2-9]{4,8}$'),
  constraint rooms_peer_length  check (char_length(host_peer) between 3 and 80),
  constraint rooms_name_length  check (char_length(host_name) between 1 and 16)
);

-- A join code is unique among rooms that are still open.
create unique index rooms_code_open_uniq on public.rooms (code) where status = 'open';
create index rooms_open_heartbeat_idx on public.rooms (heartbeat desc) where status = 'open';
create index rooms_host_idx on public.rooms (host_user);

-- ───────────── Row level security ─────────────
alter table public.rooms enable row level security;

-- Everyone signed in (anonymous users included) sees rooms whose host is still alive
-- (heartbeat in the last 60 s). A host always sees their own row.
create policy rooms_select on public.rooms
  for select to authenticated
  using ((status = 'open' and heartbeat > now() - interval '60 seconds') or host_user = auth.uid());

create policy rooms_insert on public.rooms
  for insert to authenticated
  with check (host_user = auth.uid());

create policy rooms_update on public.rooms
  for update to authenticated
  using (host_user = auth.uid())
  with check (host_user = auth.uid());

create policy rooms_delete on public.rooms
  for delete to authenticated
  using (host_user = auth.uid());

-- Column level privileges: clients may only touch what they need.
revoke all on public.rooms from anon, authenticated;
grant select on public.rooms to authenticated;
grant insert (code, host_peer, host_name, mode, seed, max_players) on public.rooms to authenticated;
grant update (status, player_count, heartbeat) on public.rooms to authenticated;
grant delete on public.rooms to authenticated;

-- ───────────── One live room per host + stale cleanup (also acts as a rate limit) ─────────────
create or replace function public.rooms_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- A pilot hosts one room at a time: replace any older room of theirs (e.g. after a crash).
  delete from public.rooms where host_user = new.host_user;
  -- Opportunistically remove rooms whose host disappeared more than 2 minutes ago.
  delete from public.rooms where heartbeat < now() - interval '2 minutes';
  return new;
end;
$$;

create trigger rooms_before_insert
  before insert on public.rooms
  for each row execute function public.rooms_before_insert();

-- ───────────── Host heartbeat (server clock, no client clock skew) ─────────────
create or replace function public.room_heartbeat(p_room uuid, p_count integer)
returns void language sql security invoker as $$
  update public.rooms
     set heartbeat = now(),
         player_count = least(greatest(p_count, 0), max_players)::smallint
   where id = p_room and host_user = auth.uid() and status = 'open';
$$;

grant execute on function public.room_heartbeat(uuid, integer) to authenticated;

-- ───────────── Manual / scheduled cleanup ─────────────
create or replace function public.cleanup_stale_rooms() returns integer
language plpgsql security definer set search_path = public as $$
declare removed integer;
begin
  delete from public.rooms
   where heartbeat < now() - interval '5 minutes'
      or (status = 'closed' and created_at < now() - interval '1 hour');
  get diagnostics removed = row_count;
  return removed;
end;
$$;

grant execute on function public.cleanup_stale_rooms() to authenticated;

-- Optional, if the pg_cron extension is enabled in your project:
-- select cron.schedule('cleanup-stale-rooms', '*/5 * * * *', $$select public.cleanup_stale_rooms()$$);
