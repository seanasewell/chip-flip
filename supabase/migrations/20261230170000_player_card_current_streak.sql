-- Player profiles show the current win streak as well as the best.
create or replace function public.player_card(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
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
    'streak', coalesce(s.streak, 0),
    'bestStreak', coalesce(s.best_streak, 0)
  ) into out
  from public.profiles p left join public.player_stats s on s.user_id = p.id
  where p.id = p_user;
  return out;
end;
$function$;
