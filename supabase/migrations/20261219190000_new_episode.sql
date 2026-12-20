-- Hestia · A series followed (to watch, under way, or waiting for a season marked to watch): when TMDB says a new episode
-- is out, everyone in the family gets a notification (kind 'new_episode'; each person can turn it off in Réglages).
-- The last episode out is kept to see what is new at the morning refresh (supabase/functions/_shared/watch-sync.ts).

alter table public.watch_items add column last_episode jsonb;
comment on column public.watch_items.last_episode is 'A series: the last episode out, as TMDB says {season, episode, name, air_date} (the server''s).';
