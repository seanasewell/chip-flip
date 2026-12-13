-- Rematch after an online match: each player asks; when both have asked
-- within the window, the server starts a new match between them.
alter table public.online_matches add column if not exists rematch uuid[] not null default '{}';
alter table public.online_matches add column if not exists rematch_id uuid;

alter table public.online_matches drop constraint online_matches_source_check;
alter table public.online_matches add constraint online_matches_source_check check (source in ('queue', 'invite', 'bot', 'rematch'));

-- Adds or removes one player's rematch request. Rows are locked by the
-- update, so two players asking at once both see each other.
create or replace function public.online_rematch_ask(p_match uuid, p_user uuid, p_on boolean)
returns table (asked uuid[], next_id uuid)
language sql security definer set search_path = '' as $$
  update public.online_matches m
     set rematch = case when p_on then array(select distinct x from unnest(m.rematch || p_user) x)
                        else array_remove(m.rematch, p_user) end
   where m.id = p_match and m.status = 'finished' and m.rematch_id is null and p_user = any (m.players)
  returning m.rematch, m.rematch_id;
$$;
revoke all on function public.online_rematch_ask(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.online_rematch_ask(uuid, uuid, boolean) to service_role;
