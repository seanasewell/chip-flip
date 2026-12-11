-- Push notifications. The app saves the phone's Expo push token once the
-- player allows notifications; the database sends a push (through Expo's
-- push service) when someone sends a friend request, accepts yours, or
-- invites you to play.
create extension if not exists pg_net;

create table public.push_tokens (
  token text primary key check (token ~ '^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]+\]$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text,
  updated_at timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
create policy "Players see their own push tokens" on public.push_tokens
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Players remove their own push tokens" on public.push_tokens
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Saves this phone's token for the signed-in player. A phone belongs to one
-- player at a time, so the token moves if someone else signs in on it.
create or replace function public.save_push_token(p_token text, p_platform text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.push_tokens (token, user_id, platform, updated_at)
  values (p_token, auth.uid(), left(p_platform, 20), now())
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end;
$$;

-- Sends one push to every phone of a player.
create or replace function private.push_to(p_user uuid, p_title text, p_body text, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  msgs jsonb;
begin
  select jsonb_agg(jsonb_build_object('to', token, 'title', p_title, 'body', p_body, 'data', p_data, 'sound', 'default'))
    into msgs from public.push_tokens where user_id = p_user;
  if msgs is null then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := msgs,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
  );
exception when others then
  -- A push is a nice-to-have; never let it break the action itself.
  null;
end;
$$;

create or replace function private.push_friendship()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  who text;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    select name into who from public.profiles where id = new.requester;
    perform private.push_to(new.addressee, 'New friend request', coalesce(who, 'Someone') || ' wants to be friends on Chip Flip.', jsonb_build_object('kind', 'friend_request'));
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    select name into who from public.profiles where id = new.addressee;
    perform private.push_to(new.requester, 'Friend request accepted', coalesce(who, 'Someone') || ' accepted your friend request.', jsonb_build_object('kind', 'friend_accepted'));
  end if;
  return null;
end;
$$;
create trigger friendships_push after insert or update on public.friendships
  for each row execute function private.push_friendship();

create or replace function private.push_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then
    perform private.push_to(new.to_user, 'Game invite', new.from_name || ' invited you to play Chip Flip. Tap to answer.', jsonb_build_object('kind', 'invite', 'inviteId', new.id));
  end if;
  return null;
end;
$$;
create trigger online_invites_push after insert on public.online_invites
  for each row execute function private.push_invite();

revoke all on function public.save_push_token(text, text) from public, anon;
grant execute on function public.save_push_token(text, text) to authenticated;
revoke all on function private.push_to(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function private.push_friendship() from public, anon, authenticated;
revoke all on function private.push_invite() from public, anon, authenticated;
