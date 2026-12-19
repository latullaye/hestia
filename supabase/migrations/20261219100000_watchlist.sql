-- Hestia · Films and series to watch. The family adds its ideas; the server fills in what The Movie Database (TMDB) knows
-- (title in French, year, poster, length, genres, seasons) and where it can be watched in Canada, and checks again every
-- day. Something on one of the household's services (supabase/functions/_shared/watch.ts: Netflix, Crave) is ready to
-- watch; anything else is "to download", and the family says when it is. Seen together, once; a film seen opens its
-- Letterboxd page on the phone.

create table public.watch_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('movie', 'tv')),
  tmdb_id int,                                   -- null: an idea typed without finding it in TMDB
  title text not null check (length(trim(title)) > 0),
  year int,
  poster_path text,                              -- TMDB's image path (https://image.tmdb.org/t/p/w342 + path)
  -- What TMDB says, written by the server (src/lib/store.ts SERVER_COLUMNS)
  original_title text,
  overview text,
  runtime int,                                   -- minutes (a series: an episode)
  genres text[] not null default '{}',
  credits text,                                  -- "De Denis Villeneuve · Avec …"
  rating numeric(3, 1),                          -- TMDB's average out of 10
  tmdb_status text,                              -- a series: Returning Series, Ended…
  providers jsonb,                               -- in Canada: {flatrate: [...], rent: [...], buy: [...], link}; null: never checked
  services text[] not null default '{}',         -- which of the household's services have it (netflix, crave)
  checked_at timestamptz,
  -- What the family says
  status text not null default 'a_voir' check (status in ('a_voir', 'en_cours', 'vu', 'abandonne')),
  proposed_by uuid references public.members (id) on delete set null,
  note text,
  downloaded_at timestamptz,                     -- a film to download: when it was (a series: by season)
  watched_on date,                               -- set when it is seen
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index watch_items_once on public.watch_items (kind, tmdb_id) where deleted_at is null and tmdb_id is not null;
comment on table public.watch_items is 'Films and series to watch. TMDB columns are the server''s (functions/watch); status, note, downloaded_at and watched_on are the family''s.';

create table public.watch_seasons (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.watch_items (id),
  number int not null check (number >= 0),       -- 0: TMDB's "specials"
  name text,
  episode_count int,
  air_date date,
  seen_at timestamptz,
  downloaded_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index watch_seasons_once on public.watch_seasons (item_id, number);
comment on table public.watch_seasons is 'The seasons of a series (written by the server from TMDB); seen_at and downloaded_at are the family''s.';

select private.setup_synced_table('watch_items', 'title');
select private.setup_synced_table('watch_seasons', 'name');

-- Seen: on that day, unless another is given; seen no more: no day
create or replace function private.watch_item_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'vu' then
    new.watched_on := coalesce(new.watched_on, private.today());
  elsif tg_op = 'UPDATE' and old.status = 'vu' then
    new.watched_on := null;
  end if;
  new.title := trim(new.title);
  return new;
end $$;
create trigger v_watch_item before insert or update on public.watch_items
  for each row execute function private.watch_item_before();

-- An idea added in the app (or the kiosk) is filled in at once by the server; Claude's tools fill theirs themselves
create or replace function private.watch_item_enrich() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.call_function('watch', jsonb_build_object('enrich', new.id));
  return null;
end $$;
create trigger z_enrich after insert or update of tmdb_id on public.watch_items
  for each row when (new.tmdb_id is not null and new.deleted_at is null and new.updated_via in ('app', 'kiosk'))
  execute function private.watch_item_enrich();

-- Every morning: where each one can be watched now, and the new seasons
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then return; end if;
  perform cron.schedule('hestia-watch', '23 9 * * *', $c$select private.call_function('watch', '{"refresh": true}'::jsonb)$c$);
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.watch_items, public.watch_seasons;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.current_member_id(), private.random_token(), private.tz(), private.today(),
  private.gift_visible(uuid, uuid), private.adults_only_entity(text) to authenticated;
