-- When no real player is found within 30 seconds, the player can be paired
-- with a bot the online function plays. Still a ranked match for them.
alter table public.online_matches drop constraint online_matches_source_check;
alter table public.online_matches add constraint online_matches_source_check check (source in ('queue', 'invite', 'bot'));
