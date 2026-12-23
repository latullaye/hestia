-- Small fixes found in review (Codex, pull requests 1 to 78). No data is changed.

-- 1. A code named by a rule, a supplier, a bill or a works project is kept too, before any entry uses the account: they
--    hold the code as text, so changing it (or giving it to another account later) would silently change what they mean.
create or replace function private.v_ledger_account_kept() returns trigger
language plpgsql security definer set search_path = '' as $$
declare what text;
begin
  if not ((new.deleted_at is not null and old.deleted_at is null) or new.code <> old.code) then return new; end if;
  if exists (select 1 from public.journal_entries e, jsonb_array_elements(e.lines) l
             where e.deleted_at is null and (l ->> 'account_id')::uuid = old.id) then
    perform private.books_refuse(format('Le compte %s a des écritures : il garde son code et ne se retire pas. Le rendre inactif suffit pour ne plus le proposer.', old.code));
  end if;
  if new.deleted_at is not null and exists (select 1 from public.bank_accounts b where b.deleted_at is null and b.ledger_account_id = old.id) then
    perform private.books_refuse(format('Le compte %s est celui d''un compte bancaire : il ne se retire pas.', old.code));
  end if;
  what := case
    when exists (select 1 from public.bank_rules r where r.deleted_at is null
                 and old.code in (r.template ->> 'account', r.template ->> 'prepaid', r.template ->> 'interest', r.template ->> 'capital')) then 'une règle de banque'
    when exists (select 1 from public.suppliers s where s.deleted_at is null and s.default_account = old.code) then 'un fournisseur'
    when exists (select 1 from public.bills b, jsonb_array_elements(b.lines) l where b.deleted_at is null and l ->> 'account' = old.code) then 'une facture'
    when exists (select 1 from public.capital_projects p where p.deleted_at is null and p.account = old.code) then 'un projet de travaux'
  end;
  if what is not null then
    perform private.books_refuse(format('Le compte %s sert à %s : il garde son code et ne se retire pas. Le rendre inactif suffit pour ne plus le proposer.', old.code, what));
  end if;
  return new;
end $$;

-- 2. A screen without a name is refused by the access log ("null not in (…)" is null, which let it through)
create or replace function public.log_access(p_area text, p_what text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me record;
begin
  if p_area is null or p_area not in ('risques', 'cadeaux', 'trajets', 'immeuble', 'acces', 'journal', 'sauvegarde') then
    raise exception 'unknown area %', p_area using errcode = '22023';
  end if;
  select m.id, m.role into me from public.members m where m.id = private.current_member_id();
  if me.id is null then return; end if;
  if p_area <> 'sauvegarde' and exists (select 1 from private.access_log l where l.member_id = me.id and l.kind = 'view' and l.area = p_area
             and l.what is not distinct from left(p_what, 120) and l.at > now() - interval '15 minutes') then return; end if;
  insert into private.access_log (member_id, kind, via, area, what, device, ip)
  values (me.id, 'view', case when me.role = 'device' then 'kiosk' else 'app' end, p_area, left(p_what, 120),
          left(private.request_header('user-agent'), 300), split_part(private.request_header('x-forwarded-for'), ',', 1));
end $$;

-- 3. A point of a trip and the sharing switch, at the same moment: one waits for the other, so nothing stays kept
create or replace function private.record_location(p_member uuid, p_lat double precision, p_lng double precision, p_accuracy real,
  p_at timestamptz, p_via text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  trip public.arrivals;
  loc public.arrival_locations;
  home jsonb := (select value -> 'home' from public.settings where id = 'household');
  at_ timestamptz := least(p_at, now());
  to_home double precision;
begin
  if p_member is null or p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 then return 'no_trip'; end if;
  select * into trip from public.arrivals
  where member_id = p_member and deleted_at is null and arrived_at is null and eta > now() - interval '1 hour'
  order by created_at desc limit 1
  for update; -- the switch turned off at the same moment waits for this point, then wipes it; or this waits, and reads it off
  if not found then return 'no_trip'; end if;
  if p_at < now() - interval '15 minutes' then return 'old'; end if;
  if home ? 'lat' and home ? 'lng' then
    to_home := private.distance_m(p_lat, p_lng, (home ->> 'lat')::double precision, (home ->> 'lng')::double precision);
  end if;
  if trip.share_location then
    select * into loc from public.arrival_locations where id = trip.id;
    insert into public.arrival_locations as l (id, lat, lng, accuracy, located_at, via, start_home_m)
    values (trip.id, p_lat, p_lng, p_accuracy, at_, p_via, to_home)
    on conflict (id) do update set lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy,
      located_at = excluded.located_at, via = excluded.via, deleted_at = null,
      start_home_m = coalesce(l.start_home_m, excluded.start_home_m)
    where l.located_at is null or excluded.located_at >= l.located_at;
    -- The real departure: 200 m nearer home than where the trip started (a newer point only)
    if trip.departed_at is null and to_home is not null and loc.start_home_m is not null
       and (loc.located_at is null or at_ >= loc.located_at) and loc.start_home_m - to_home >= 200 then
      update public.arrivals set departed_at = at_, updated_via = 'system' where id = trip.id;
    end if;
  end if;
  -- Home: the trip ends by itself (not in the first two minutes: one may say "je rentre" while still at the door)
  if to_home < 150 and trip.left_at < now() - interval '2 minutes' then
    update public.arrivals set arrived_at = at_, updated_via = 'system' where id = trip.id;
    return 'home';
  end if;
  return case when trip.share_location then 'ok' else 'off' end;
end $$;

-- 4. A film's details are asked of TMDB when it is added or becomes another film, not at each note (the app sends whole rows)
drop trigger z_enrich on public.watch_items;
create trigger z_enrich after insert on public.watch_items
  for each row when (new.tmdb_id is not null and new.deleted_at is null and new.updated_via in ('app', 'kiosk'))
  execute function private.watch_item_enrich();
create trigger z_enrich_changed after update of tmdb_id on public.watch_items
  for each row when (new.tmdb_id is distinct from old.tmdb_id and new.tmdb_id is not null and new.deleted_at is null and new.updated_via in ('app', 'kiosk'))
  execute function private.watch_item_enrich();

-- 5. Another Letterboxd account: its diary is read from the start, not from where the former one was
create or replace function private.v_member_letterboxd() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.letterboxd_synced_at := null;
  new.letterboxd_error := null;
  return new;
end $$;
create trigger v_member_letterboxd before update of letterboxd_user on public.members
  for each row when (new.letterboxd_user is distinct from old.letterboxd_user) execute function private.v_member_letterboxd();

-- 6. The journal says which measure, which risks, a link taken away was between
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n jsonb;
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  diff jsonb;
  act text;
  quiet constant text[] := array['updated_at', 'updated_by', 'updated_via', 'created_at',
    'gcal_etag', 'gcal_synced_at', 'gcal_dirty', 'name_key', 'purchase_count', 'needed_at', 'notify_prefs'];
begin
  if tg_op = 'DELETE' then
    insert into public.activity_log (actor_id, via, action, entity_type, entity_id, label, data)
    values ((select m.id from public.members m where m.auth_user_id = (select auth.uid()) limit 1),
      case when (select auth.uid()) is not null then 'app' when private.direct_sql() then 'sql' else 'system' end,
      'purge', tg_table_name, o ->> 'id', o ->> tg_argv[0], o - quiet);
    return null;
  end if;
  n := to_jsonb(new);
  if new.updated_via = 'system' then return null; end if; -- generated rows (chore occurrences) are not somebody's act
  if tg_op = 'INSERT' then
    act := 'create';
    diff := n - quiet;
  else
    select jsonb_object_agg(a.key, jsonb_build_array(b.value, a.value)) into diff
    from jsonb_each(n) a join jsonb_each(o) b using (key)
    where a.value is distinct from b.value and not (a.key = any (quiet));
    if diff is null then return null; end if; -- nothing really changed (a sync replay)
    act := case
      when n ->> 'deleted_at' is not null and o ->> 'deleted_at' is null then 'delete'
      when n ->> 'deleted_at' is null and o ->> 'deleted_at' is not null then 'restore'
      else 'update' end;
    if act = 'update' then
      if tg_table_name = 'shopping_items' and diff ? 'needed' then
        act := case when (n ->> 'needed')::boolean then 'needed'
                    when diff ? 'purchased_at' then 'purchased' else 'unneeded' end;
      elsif tg_table_name = 'chore_occurrences' and diff ? 'status' then
        act := case n ->> 'status' when 'done' then 'done' when 'skipped' then 'skipped' else 'reopened' end;
      elsif tg_table_name = 'events' and diff ? 'status' then
        act := case n ->> 'status'
          when 'pending' then 'approval_requested'
          when 'confirmed' then case when o ->> 'status' = 'pending' then 'approved' else 'update' end
          when 'declined' then 'declined'
          when 'cancelled' then 'cancelled'
          else 'update' end;
      end if;
    end if;
  end if;
  -- Taken away or put back, a link has no name of its own: say which rows it joined, which no device may still hold
  if act in ('delete', 'restore') and tg_table_name in ('risk_mitigation_effects', 'risk_links') then
    select diff || coalesce(jsonb_object_agg(k, jsonb_build_array(n -> k, n -> k)), '{}') into diff
    from unnest(array['mitigation_id', 'risk_id', 'risk_a_id', 'risk_b_id']) k where n ? k and not diff ? k;
  end if;
  insert into public.activity_log (actor_id, via, action, entity_type, entity_id, label, data)
  -- (the author is looked up: a member removed for good, which sets these columns to null row by row, must not block)
  values ((select m.id from public.members m where m.id = new.updated_by), new.updated_via, act, tg_table_name, n ->> 'id', n ->> tg_argv[0], diff);
  return null;
end $$;

revoke execute on function public.log_access(text, text) from public, anon;
grant execute on function public.log_access(text, text) to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
