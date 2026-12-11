-- Friend requests arrive live, for the notification bell.
alter publication supabase_realtime add table public.friendships;

-- Feedback and star ratings sent from the app, for the developer to read.
create table public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('rating', 'message')),
  rating smallint check (rating between 1 and 5),
  message text check (message is null or char_length(message) between 1 and 2000),
  app_version text,
  platform text,
  created_at timestamptz not null default now(),
  check ((kind = 'rating' and rating is not null) or (kind = 'message' and message is not null))
);
create index feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;
create policy "Players send feedback as themselves" on public.feedback
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create or replace function public.feedback_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.feedback where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too much feedback today';
  end if;
  new.created_at := now();
  return new;
end;
$$;
create trigger feedback_limit before insert on public.feedback
  for each row execute function public.feedback_limit();
revoke all on function public.feedback_limit() from public, anon, authenticated;
