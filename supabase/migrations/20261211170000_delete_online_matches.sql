-- Deleting an account also removes the online matches that player was in
-- (an unfinished one ends for the opponent; they can find a new match).
create or replace function public.delete_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from public.online_matches where auth.uid() = any (players);
  delete from auth.users where id = auth.uid();
end;
$$;
