-- Your record against each person you've played online (finished games, not the bot).
create or replace function public.head_to_head(p_others uuid[] default null)
returns table(other uuid, wins int, losses int)
language sql stable security definer set search_path to ''
as $$
  select o.other,
         count(*) filter (where m.winner = auth.uid())::int,
         count(*) filter (where m.winner = o.other)::int
  from public.online_matches m
  cross join lateral unnest(m.players) as o(other)
  where auth.uid() is not null
    and m.status = 'finished'
    and m.winner is not null
    and auth.uid() = any(m.players)
    and o.other <> auth.uid()
    and o.other <> '00000000-0000-4000-8000-0000000b0700'
    and (p_others is null or o.other = any(p_others))
  group by o.other;
$$;
revoke all on function public.head_to_head(uuid[]) from public, anon;
grant execute on function public.head_to_head(uuid[]) to authenticated;
