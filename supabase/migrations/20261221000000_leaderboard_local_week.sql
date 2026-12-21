-- Week and month boards follow the player's own time zone. They were cut at UTC
-- midnight, so in the US the week "reset" Sunday evening.
-- The app sends its time zone; older versions get US Eastern.
drop function if exists public.leaderboard(text, text, integer);
create or replace function public.leaderboard(p_metric text default 'wins', p_period text default 'week', p_limit integer default 50, p_tz text default 'America/New_York')
returns table(rank bigint, user_id uuid, name text, score bigint, is_me boolean)
language plpgsql stable security definer set search_path to ''
as $function$
declare
  tz text := case when exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_tz) then p_tz else 'America/New_York' end;
  since timestamptz;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  since := case p_period
    when 'week' then date_trunc('week', now() at time zone tz) at time zone tz
    when 'month' then date_trunc('month', now() at time zone tz) at time zone tz
    else '-infinity'::timestamptz end;
  if p_metric = 'streak' then
    return query
      with ranked as (
        select rank() over (order by s.best_streak desc) as r, s.user_id as uid, p.name as n, s.best_streak::bigint as sc
        from public.player_stats s join public.profiles p on p.id = s.user_id
        where s.best_streak > 0
      )
      select r, uid, n, sc, uid = auth.uid() from ranked
      where r <= greatest(1, least(p_limit, 100)) or uid = auth.uid()
      order by r, n;
  else
    return query
      with totals as (
        select m.user_id as uid, count(*)::bigint as sc
        from public.ranked_matches m
        where m.won and m.played_at >= since
        group by m.user_id
      ), ranked as (
        select rank() over (order by t.sc desc) as r, t.uid, p.name as n, t.sc
        from totals t join public.profiles p on p.id = t.uid
      )
      select r, uid, n, sc, uid = auth.uid() from ranked
      where r <= greatest(1, least(p_limit, 100)) or uid = auth.uid()
      order by r, n;
  end if;
end;
$function$;
revoke all on function public.leaderboard(text, text, integer, text) from public, anon;
grant execute on function public.leaderboard(text, text, integer, text) to authenticated;
