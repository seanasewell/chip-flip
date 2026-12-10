-- Chip Flip: online head to head. The online game function (service role)
-- is the only writer: it deals, checks every move with the game engine and
-- keeps the deck and both hands hidden. Players can read the public side of
-- their own matches (and get it live through Realtime).

-- ── Matches ─────────────────────────────────────────────────────────────────
create table public.online_matches (
  id uuid primary key default gen_random_uuid(),
  mode text not null default 'h2h' check (mode in ('h2h')),
  status text not null default 'active' check (status in ('active', 'finished')),
  players uuid[] not null check (cardinality(players) = 2),
  names text[] not null,
  -- The match as both players may see it: board, chip flips, turn, last
  -- moves, hand sizes and cards left. No card identities from hands or deck.
  state jsonb not null,
  turn_user uuid,
  deadline timestamptz,
  winner uuid,
  version integer not null default 0,
  source text not null default 'queue' check (source in ('queue', 'invite')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index online_matches_players_idx on public.online_matches using gin (players);
create index online_matches_active_idx on public.online_matches (status) where status = 'active';
alter table public.online_matches enable row level security;
create policy "Players see their own online matches" on public.online_matches
  for select to authenticated using ((select auth.uid()) = any (players));

-- The full match (deck, hands, shuffle state). Never readable by players.
create table private.online_secrets (
  match_id uuid primary key references public.online_matches (id) on delete cascade,
  state jsonb not null,
  timeouts integer[] not null default '{0,0}'
);

-- ── Matchmaking queue ───────────────────────────────────────────────────────
create table public.online_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  rating real not null default 1000,
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
alter table public.online_queue enable row level security;
create policy "Players see their own queue entry" on public.online_queue
  for select to authenticated using ((select auth.uid()) = user_id);

-- ── Friend invites ──────────────────────────────────────────────────────────
create table public.online_invites (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  from_name text not null,
  to_name text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  match_id uuid references public.online_matches (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 minutes',
  check (from_user <> to_user)
);
create index online_invites_to_idx on public.online_invites (to_user, status);
create index online_invites_from_idx on public.online_invites (from_user, status);
alter table public.online_invites enable row level security;
create policy "Players see invites they sent or received" on public.online_invites
  for select to authenticated using ((select auth.uid()) in (from_user, to_user));

-- Live updates for the app.
alter publication supabase_realtime add table public.online_matches;
alter publication supabase_realtime add table public.online_invites;

-- ── Pairing (called by the online function only) ────────────────────────────
-- Takes the closest-rated player who has been waiting and is still active,
-- or puts this player in the queue. Serialized so two players looking at the
-- same moment can't both end up waiting.
create or replace function public.online_pair(p_user uuid, p_name text, p_rating real)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  other uuid;
begin
  perform pg_advisory_xact_lock(hashtext('chipflip.online_pair'));
  delete from public.online_queue where seen_at < now() - interval '45 seconds';
  select q.user_id into other from public.online_queue q
  where q.user_id <> p_user
  order by abs(q.rating - p_rating) + extract(epoch from (now() - q.joined_at)) * -2, q.joined_at
  limit 1;
  if other is not null then
    delete from public.online_queue where user_id in (other, p_user);
    return other;
  end if;
  insert into public.online_queue (user_id, name, rating) values (p_user, p_name, p_rating)
  on conflict (user_id) do update set seen_at = now(), name = excluded.name, rating = excluded.rating;
  return null;
end;
$$;

-- The hidden rating, for pairing and results.
create or replace function public.online_rating(p_user uuid)
returns real language sql security definer set search_path = '' as $$
  select coalesce((select rating from private.ratings where user_id = p_user), 1000);
$$;

-- Records one player's side of a finished online match: record, streak,
-- ranked history and Elo against the real opponent's rating.
create or replace function public.online_record(p_user uuid, p_match text, p_won boolean, p_forfeit boolean, p_sequences integer, p_opp real)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me real;
  expected real;
  won boolean := p_won and not p_forfeit;
begin
  insert into public.ranked_matches (user_id, match_id, mode, won, forfeit, sequences)
  values (p_user, p_match, 'h2h', won, p_forfeit, greatest(0, least(4, p_sequences)))
  on conflict (user_id, match_id) do nothing;
  if not found then return; end if;

  insert into public.player_stats (user_id) values (p_user) on conflict (user_id) do nothing;
  update public.player_stats s set
    played = s.played + 1,
    wins = s.wins + (case when won then 1 else 0 end),
    losses = s.losses + (case when won then 0 else 1 end),
    sequences = s.sequences + greatest(0, least(4, p_sequences)),
    streak = case when won then s.streak + 1 else 0 end,
    best_streak = greatest(s.best_streak, case when won then s.streak + 1 else 0 end),
    updated_at = now()
  where s.user_id = p_user;

  insert into private.ratings (user_id) values (p_user) on conflict (user_id) do nothing;
  select rating into me from private.ratings where user_id = p_user;
  expected := 1 / (1 + power(10, (coalesce(p_opp, me) - me) / 400));
  update private.ratings set
    rating = greatest(600, me + 32 * ((case when won then 1 else 0 end) - expected)),
    updated_at = now()
  where user_id = p_user;
end;
$$;

-- Reads and writes of the hidden match state for the online function.
create or replace function public.online_secret_get(p_match uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('state', state, 'timeouts', to_jsonb(timeouts)) from private.online_secrets where match_id = p_match;
$$;

create or replace function public.online_secret_put(p_match uuid, p_state jsonb, p_timeouts integer[])
returns void language sql security definer set search_path = '' as $$
  insert into private.online_secrets (match_id, state, timeouts) values (p_match, p_state, p_timeouts)
  on conflict (match_id) do update set state = excluded.state, timeouts = excluded.timeouts;
$$;

revoke all on function public.online_pair(uuid, text, real) from public, anon, authenticated;
revoke all on function public.online_rating(uuid) from public, anon, authenticated;
revoke all on function public.online_record(uuid, text, boolean, boolean, integer, real) from public, anon, authenticated;
revoke all on function public.online_secret_get(uuid) from public, anon, authenticated;
revoke all on function public.online_secret_put(uuid, jsonb, integer[]) from public, anon, authenticated;
grant execute on function public.online_pair(uuid, text, real) to service_role;
grant execute on function public.online_rating(uuid) to service_role;
grant execute on function public.online_record(uuid, text, boolean, boolean, integer, real) to service_role;
grant execute on function public.online_secret_get(uuid) to service_role;
grant execute on function public.online_secret_put(uuid, jsonb, integer[]) to service_role;
