-- Chip Flip: reporting and blocking players (App Store guideline 1.2).
--   • Any player can report another player's name, photo or behavior. Reports
--     are kept for the developer to review in the dashboard.
--   • Any player can block another. Blocking ends their friendship, cancels
--     invites between them, and they are never paired online again.
--   • A photo or name reported by three different players in 30 days is taken
--     down automatically until the developer reviews it.
--   • Names with common slurs or profanity are refused.

-- ── Blocks ──────────────────────────────────────────────────────────────────
create table public.blocks (
  blocker uuid not null references auth.users (id) on delete cascade,
  blocked uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index blocks_blocked_idx on public.blocks (blocked);
alter table public.blocks enable row level security;
create policy "Players see who they blocked" on public.blocks
  for select to authenticated using ((select auth.uid()) = blocker);
create policy "Players unblock" on public.blocks
  for delete to authenticated using ((select auth.uid()) = blocker);

-- True when either player has blocked the other.
create or replace function public.is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a));
$$;

create or replace function public.block_player(p_target uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if p_target is null or p_target = me then raise exception 'Can''t block that player'; end if;
  insert into public.blocks (blocker, blocked) values (me, p_target) on conflict do nothing;
  delete from public.friendships
    where least(requester, addressee) = least(me, p_target) and greatest(requester, addressee) = greatest(me, p_target);
  update public.online_invites set status = 'cancelled'
    where status = 'pending' and ((from_user = me and to_user = p_target) or (from_user = p_target and to_user = me));
end;
$$;

-- No friend requests between blocked players.
create or replace function public.friendship_block_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_blocked(new.requester, new.addressee) then
    raise exception 'blocked';
  end if;
  return new;
end;
$$;
create trigger friendships_block_guard before insert on public.friendships
  for each row execute function public.friendship_block_guard();

-- Matchmaking skips anyone either player has blocked.
create or replace function public.online_pair(p_user uuid, p_name text, p_rating real)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  other uuid;
begin
  perform pg_advisory_xact_lock(hashtext('chipflip.online_pair'));
  delete from public.online_queue where seen_at < now() - interval '45 seconds';
  select q.user_id into other from public.online_queue q
  where q.user_id <> p_user and not public.is_blocked(q.user_id, p_user)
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

-- ── Reports ─────────────────────────────────────────────────────────────────
create table public.reports (
  id bigint generated always as identity primary key,
  reporter uuid references auth.users (id) on delete set null,
  reported uuid references auth.users (id) on delete set null,
  reason text not null check (reason in ('photo', 'name', 'cheating', 'other')),
  details text check (details is null or char_length(details) <= 500),
  -- What the reported player had at the time, so it can be reviewed later.
  reported_name text,
  reported_photo text,
  match_id uuid,
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at timestamptz not null default now()
);
create index reports_reported_idx on public.reports (reported, reason, created_at);
create index reports_open_idx on public.reports (status, created_at) where status = 'open';
alter table public.reports enable row level security;
-- Players can only file reports; nobody reads them from the app.
create policy "Players file reports as themselves" on public.reports
  for insert to authenticated
  with check ((select auth.uid()) = reporter and reported is not null and reported <> reporter and status = 'open');

create or replace function public.report_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p record;
  recent int;
begin
  if (select count(*) from public.reports where reporter = new.reporter and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many reports today';
  end if;
  select name, photo_url into p from public.profiles where id = new.reported;
  new.reported_name := p.name;
  new.reported_photo := p.photo_url;
  new.status := 'open';
  new.created_at := now();
  return new;
end;
$$;
create trigger reports_snapshot before insert on public.reports
  for each row execute function public.report_snapshot();

-- Three different players reporting the same photo or name takes it down.
create or replace function public.report_takedown()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  if new.reason not in ('photo', 'name') then return null; end if;
  select count(distinct reporter) into n from public.reports
    where reported = new.reported and reason = new.reason and status = 'open' and created_at > now() - interval '30 days';
  if n >= 3 then
    if new.reason = 'photo' then
      update public.profiles set photo_url = null where id = new.reported;
    else
      update public.profiles set name = 'Player' where id = new.reported;
    end if;
  end if;
  return null;
end;
$$;
create trigger reports_takedown after insert on public.reports
  for each row execute function public.report_takedown();

-- ── Names ───────────────────────────────────────────────────────────────────
-- Refuses names with common slurs or profanity, including spaced-out and
-- number-for-letter spellings. Kept short on purpose to avoid false matches.
create or replace function public.name_is_clean(p text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  s text := translate(lower(coalesce(p, '')), '013457@$!', 'oieastasi');
begin
  s := regexp_replace(s, '[^a-z]', '', 'g');
  return s !~ '(fuck|shit|cunt|bitch|nigg|fagg|retard|whore|slut|pussy|penis|vagina|porn|hitler|kkk|twat|wank|asshole|motherf|jizz|dildo|kike|tranny|cumslut)';
end;
$$;

create or replace function public.profile_name_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.name is distinct from old.name then
    if not public.name_is_clean(new.name) then
      raise exception 'name_not_allowed' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
create trigger profiles_name_guard before insert or update on public.profiles
  for each row execute function public.profile_name_guard();

revoke all on function public.is_blocked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.block_player(uuid) from public, anon;
grant execute on function public.block_player(uuid) to authenticated;
revoke all on function public.friendship_block_guard() from public, anon, authenticated;
revoke all on function public.report_snapshot() from public, anon, authenticated;
revoke all on function public.report_takedown() from public, anon, authenticated;
revoke all on function public.profile_name_guard() from public, anon, authenticated;
grant execute on function public.online_pair(uuid, text, real) to service_role;
