-- Level, XP, achievements and daily streak live on the phone; keep a copy on the
-- server so a reinstall or a new phone picks up where you left off.
create table if not exists public.player_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  xp integer not null default 0 check (xp >= 0),
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.player_progress enable row level security;
-- Only through the functions below.
revoke all on public.player_progress from anon, authenticated;

-- XP every ranked match earned (finish 25, each chip flip 15, win 100; forfeits 0).
-- A floor for progress lost before it was kept on the server.
create or replace function public.ranked_xp_floor(p_user uuid)
returns integer language sql stable security definer set search_path to ''
as $$
  select coalesce(sum(case when r.forfeit then 0 else 25 + r.sequences * 15 + case when r.won then 100 else 0 end end), 0)::int
  from public.ranked_matches r where r.user_id = p_user;
$$;
revoke all on function public.ranked_xp_floor(uuid) from public, anon, authenticated;

create or replace function public.get_progress()
returns jsonb language sql stable security definer set search_path to ''
as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'data', (select p.data from public.player_progress p where p.user_id = auth.uid()),
    'floor', public.ranked_xp_floor(auth.uid())
  ) end;
$$;
revoke all on function public.get_progress() from public, anon;
grant execute on function public.get_progress() to authenticated;

-- Saves your progress; never lowers the XP already saved.
create or replace function public.save_progress(p_data jsonb)
returns boolean language plpgsql security definer set search_path to ''
as $$
declare
  new_xp integer := greatest(0, coalesce((p_data->>'xp')::integer, 0));
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if octet_length(p_data::text) > 200000 then raise exception 'Too large'; end if;
  insert into public.player_progress (user_id, xp, data, updated_at)
  values (auth.uid(), new_xp, p_data, now())
  on conflict (user_id) do update set xp = excluded.xp, data = excluded.data, updated_at = now()
    where public.player_progress.xp <= excluded.xp;
  return found;
end;
$$;
revoke all on function public.save_progress(jsonb) from public, anon;
grant execute on function public.save_progress(jsonb) to authenticated;
