-- Other players' profiles, opened from the leaderboard: name, photo, level,
-- daily streak and ranked record. Level and daily streak are worked out on
-- the phone (like XP), so the app publishes them here.
alter table public.profiles add column if not exists level smallint not null default 1 check (level between 1 and 100);
alter table public.profiles add column if not exists day_streak integer not null default 0 check (day_streak between 0 and 100000);
-- The streak counts until this moment (the end of the day after the last day played).
alter table public.profiles add column if not exists day_streak_until timestamptz;

create or replace function public.player_card(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  out jsonb;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if public.is_blocked(auth.uid(), p_user) then return null; end if;
  select jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'photo', p.photo_url,
    'level', p.level,
    'dayStreak', case when p.day_streak_until > now() then p.day_streak else 0 end,
    'played', coalesce(s.played, 0),
    'wins', coalesce(s.wins, 0),
    'bestStreak', coalesce(s.best_streak, 0)
  ) into out
  from public.profiles p left join public.player_stats s on s.user_id = p.id
  where p.id = p_user;
  return out;
end;
$$;
revoke all on function public.player_card(uuid) from public, anon;
grant execute on function public.player_card(uuid) to authenticated;
