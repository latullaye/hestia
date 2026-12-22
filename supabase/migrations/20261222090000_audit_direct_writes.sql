-- Hestia · The history of changes says truly who and from where, also for what is written straight into the database.
-- Until now, a statement run outside the app and the functions (the Supabase SQL editor, Claude Code through the Supabase
-- connector, psql) kept the author and the source of the row's last change: a correction made by hand read as if the
-- last person to touch the row had made it. Such a write is now marked 'sql' ("directement dans la base"), with no
-- author unless the statement names one; Claude Code says so itself for its transaction, with
-- set_config('hestia.via', 'claude_code', true) and set_config('hestia.actor', <the member who asked>, true). And the building's books, whose rows are never deleted by the app, now leave a
-- line in the journal if a row is deleted for good all the same ('purge', with the row as it was).

-- Whether the statement comes from a person at a SQL console rather than from the app or a function. The functions and
-- the jobs connect under other names (postgres.js, pg_net, pg_cron); the SQL editor and the Supabase connector go
-- through the Management API.
create or replace function private.direct_sql() returns boolean
language sql stable set search_path = '' as $$
  select (select auth.uid()) is null
    and coalesce(current_setting('application_name', true), '') ~* '^(mgmt-api|postgres-meta|psql|pgadmin|dbeaver|supabase/dashboard)'
$$;

create or replace function private.touch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me record;
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, new.updated_at);
  else
    new.created_at := old.created_at;
  end if;
  if (select auth.uid()) is not null then
    select m.id, m.role into me from public.members m where m.auth_user_id = (select auth.uid()) limit 1;
    -- A person writing over a generated row (ticking a chore) is not "system"; writes made by other triggers stay as they are
    if new.updated_via = 'system' and pg_trigger_depth() = 1 then new.updated_via := 'app'; end if;
    if me.role = 'adult' then
      new.updated_by := me.id; -- a signed-in adult cannot write in someone else's name
    elsif me.role = 'device' then
      new.updated_by := coalesce(new.updated_by, me.id); -- the kiosk says who touched the screen, when it knows
      if new.updated_via is null or new.updated_via = 'app' then new.updated_via := 'kiosk'; end if;
    end if;
  elsif pg_trigger_depth() = 1 and private.direct_sql() then
    if current_setting('hestia.via', true) = 'claude_code' then
      -- Claude Code says so for its whole transaction (set_config('hestia.via', 'claude_code', true)), and for whom
      -- (hestia.actor): a row's columns cannot tell a value it gives from the one the row already had
      new.updated_via := 'claude_code';
      new.updated_by := (select m.id from public.members m where m.id::text = nullif(current_setting('hestia.actor', true), ''));
    elsif tg_op = 'INSERT' then
      -- By hand: a source the statement did not give (the column's default) is 'sql'
      if new.updated_via is null or new.updated_via = 'app' then new.updated_via := 'sql'; end if;
    elsif new.updated_via is not distinct from old.updated_via then
      -- the old value kept is not a source given, and an author it did not change is not the author of this change
      new.updated_via := 'sql';
      if new.updated_by is not distinct from old.updated_by then new.updated_by := null; end if;
    end if;
  end if;
  new.updated_via := coalesce(new.updated_via, 'app');
  return new;
end $$;

-- Same function, and a row deleted for good (AFTER DELETE, only on the books) is a line of its own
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
  insert into public.activity_log (actor_id, via, action, entity_type, entity_id, label, data)
  -- (the author is looked up: a member removed for good, which sets these columns to null row by row, must not block)
  values ((select m.id from public.members m where m.id = new.updated_by), new.updated_via, act, tg_table_name, n ->> 'id', n ->> tg_argv[0], diff);
  return null;
end $$;

-- The books' tables, now and to come: a deletion for good is in the journal
create or replace function private.setup_books_table(tbl text, label_column text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create trigger audit_purge after delete on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  execute format('create policy books on public.%I for all to authenticated using ((select private.is_adult_2fa())) with check ((select private.is_adult_2fa()))', tbl);
  execute format('revoke all on public.%I from anon', tbl);
  execute format('grant select, insert, update on public.%I to authenticated', tbl); -- no delete: deleted_at
end $$;

-- The tables already made: the label column their audit trigger was given
do $$
declare t record;
begin
  for t in
    select c.relname as tbl, encode(substring(g.tgargs from 1 for length(g.tgargs) - 1), 'escape') as label
    from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and g.tgname = 'audit' and private.books_entity(c.relname)
      and not exists (select 1 from pg_trigger x where x.tgrelid = g.tgrelid and x.tgname = 'audit_purge')
  loop
    execute format('create trigger audit_purge after delete on public.%I for each row execute function private.audit(%L)', t.tbl, t.label);
  end loop;
end $$;

-- The journal can be read by date for one table (the history of the books, filtered by period)
create index if not exists activity_log_type_at on public.activity_log (entity_type, at desc);

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
