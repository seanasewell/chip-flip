-- Profile photos. Each player uploads a small square JPEG to the public
-- `avatars` bucket, in a folder named after their user id, and saves its
-- public URL on their profile so other players can see it.

alter table public.profiles add column photo_url text
  constraint profiles_photo_url_check check (
    photo_url is null or (
      char_length(photo_url) < 400
      and photo_url ~ ('^https://[^/]+/storage/v1/object/public/avatars/' || id::text || '/[A-Za-z0-9._-]+$')
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/jpeg'])
on conflict (id) do nothing;

create policy "Players can see their own photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players can upload their own photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players can replace their own photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players can remove their own photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
