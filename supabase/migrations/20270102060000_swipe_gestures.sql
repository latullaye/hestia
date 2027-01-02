-- Lists are ticked by swiping (docs/FEATURES.md, « Les gestes des listes »): two things the screens need to remember.

-- 1. A recurring chore put off to another day. Its due_date stays: it says which turn of the rule it is, and the nightly
--    run would write the original day again if it moved. It shows from postponed_to on, and stays open at least that day.
--    (A one-off task simply has its due_date moved.)
alter table public.chore_occurrences add column postponed_to date;

create or replace function public.generate_chore_occurrences(p_chore uuid default null, p_horizon int default 60)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  c record;
  today date := private.today();
  d date;
  until_d date;
  first_d date;
  n int;
  who uuid[];
  made int := 0;
  touched int;
begin
  for c in
    select * from public.chores
    where active and deleted_at is null and (p_chore is null or id = p_chore)
  loop
    -- Look back far enough to catch a window that is still open (a weekend started yesterday, a month started on the 1st)
    first_d := today - case when c.schedule ->> 'type' = 'yearly' and not c.schedule ? 'day' then 31
                            else coalesce((c.schedule ->> 'grace_days')::int, 0) end;
    select count(*) into n from public.chore_occurrences o
      where o.chore_id = c.id and o.due_date < first_d and o.deleted_at is null;
    for d in select generate_series(first_d, today + p_horizon, interval '1 day')::date loop
      continue when not private.chore_matches(c.schedule, c.start_date, d);
      until_d := private.chore_until(c.schedule, d);
      continue when until_d < greatest(today, c.start_date);
      continue when c.end_date is not null and d > c.end_date;
      who := case when c.assignment = 'rotate' and cardinality(c.assignee_ids) > 0
                  then array[c.assignee_ids[mod(n, cardinality(c.assignee_ids)) + 1]]
                  else c.assignee_ids end;
      n := n + 1;
      insert into public.chore_occurrences as o (chore_id, title, emoji, due_date, due_until, time_of_day, assignee_ids, updated_via)
      values (c.id, c.title, c.emoji, d, until_d, c.time_of_day, who, 'system')
      on conflict (chore_id, due_date) where chore_id is not null do update
        set title = excluded.title, emoji = excluded.emoji, due_until = greatest(excluded.due_until, o.postponed_to),
            time_of_day = excluded.time_of_day, assignee_ids = excluded.assignee_ids,
            deleted_at = null, updated_via = 'system'
        where o.status = 'todo' and (o.deleted_at is not null
          or (o.title, o.emoji, o.due_until, o.time_of_day, o.assignee_ids)
             is distinct from (excluded.title, excluded.emoji, greatest(excluded.due_until, o.postponed_to), excluded.time_of_day, excluded.assignee_ids));
      get diagnostics touched = row_count;
      made := made + touched;
    end loop;
  end loop;
  return made;
end $$;

create or replace function private.chore_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.title, new.emoji, new.assignee_ids, new.assignment, new.schedule, new.time_of_day,
        new.start_date, new.end_date, new.active, new.deleted_at)
      is not distinct from (old.title, old.emoji, old.assignee_ids, old.assignment, old.schedule, old.time_of_day,
        old.start_date, old.end_date, old.active, old.deleted_at) then
    return null;
  end if;
  update public.chore_occurrences set deleted_at = now(), updated_via = 'system'
    where chore_id = new.id and status = 'todo' and deleted_at is null
      and coalesce(due_until, due_date) >= private.today()
      and (postponed_to is null or due_date >= private.today() or not new.active or new.deleted_at is not null);
  -- Put off from a day gone by: the rule would not write it again, so it stays, under its new name
  update public.chore_occurrences set title = new.title, emoji = new.emoji, updated_via = 'system'
    where chore_id = new.id and status = 'todo' and deleted_at is null and postponed_to is not null and due_date < private.today()
      and (title, emoji) is distinct from (new.title, new.emoji);
  if new.active and new.deleted_at is null then
    perform public.generate_chore_occurrences(new.id);
  end if;
  return null;
end $$;

-- 2. The cart: what was bought on this trip, on every phone. Emptied by hand, or 3 hours after the last item
--    (computed by the app, src/lib/cart.ts): the item itself is unchanged, only no longer shown as in the cart.
alter table public.shopping_items add column cart_at timestamptz;

create or replace function private.shopping_item_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name_key := private.norm(new.name);
  if tg_op = 'INSERT' then
    if new.needed then new.needed_at := coalesce(new.needed_at, now()); new.cart_at := null; end if;
    return new;
  end if;
  if new.needed and not old.needed then new.needed_at := now(); end if;
  if new.needed then new.cart_at := null; end if;
  if not new.needed and old.needed and new.purchased_at is distinct from old.purchased_at then
    new.purchase_count := old.purchase_count + 1;
    new.cart_at := coalesce(new.cart_at, new.purchased_at); -- bought through Claude, the kitchen or an older app too
  else
    new.purchase_count := old.purchase_count;
  end if;
  return new;
end $$;

-- Emptying the cart is not news for the journal
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n jsonb;
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  diff jsonb;
  act text;
  quiet constant text[] := array['updated_at', 'updated_by', 'updated_via', 'created_at',
    'gcal_etag', 'gcal_synced_at', 'gcal_dirty', 'name_key', 'purchase_count', 'needed_at', 'cart_at', 'notify_prefs'];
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

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
