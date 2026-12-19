-- Hestia · Films and series, a step further: a season not out yet can be marked "to watch" (the series waits in "Coming
-- soon"), and a Letterboxd account can be linked. Letterboxd has no public API: the server reads, for each adult who gave
-- their user name, the public diary feed (films logged there are seen here) and the public watchlist (films added there
-- come here as ideas). supabase/functions/_shared/letterboxd.ts, watch-sync.ts.

alter table public.watch_seasons add column wanted_at timestamptz;
comment on column public.watch_seasons.wanted_at is 'A season not out yet that the family means to watch (the family''s).';

alter table public.watch_items add column letterboxd_slug text;
comment on column public.watch_items.letterboxd_slug is 'The film''s name on Letterboxd, when it came from a watchlist there (the server''s): a film taken out of the list here is not brought back.';

alter table public.members add column letterboxd_user text
    constraint members_letterboxd_user check (letterboxd_user ~ '^[A-Za-z0-9_]{1,40}$'),
  add column letterboxd_synced_at timestamptz,
  add column letterboxd_error text;
comment on column public.members.letterboxd_user is 'This person''s Letterboxd user name (public profile), read by the server; null: not linked.';
comment on column public.members.letterboxd_synced_at is 'The last time the server read it (the server''s).';

-- Letterboxd is read every two hours in the day (a film logged at night is seen here by morning), and when the screen opens
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then return; end if;
  perform cron.schedule('hestia-letterboxd', '41 */2 * * *', $c$select private.call_function('watch', '{"letterboxd": true}'::jsonb)$c$);
end $$;
