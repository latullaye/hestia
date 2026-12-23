-- Nothing is deleted for good through the API, on any table: deleting is deleted_at, which every device learns about.
-- 20261220170000 had closed this for five tables of the books only. The others kept DELETE for two reasons: the setup
-- functions of the family's and the adults' tables granted it, and Supabase's default privileges give every right on a
-- new table of "public" to the signed-in role, so a grant that leaves DELETE out takes nothing away.
-- One exception: push_subscriptions, a device's own address for notifications, erased when they are turned off there.
-- The server's own jobs (clean-up of old notifications, the functions) do not go through this role and are unchanged.

create or replace function private.setup_synced_table(tbl text, label_column text, adults_write boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  if adults_write then
    execute format('create policy family_read on public.%I for select to authenticated using ((select private.is_family()))', tbl);
    execute format('create policy adults_write on public.%I for all to authenticated using ((select private.is_adult())) with check ((select private.is_adult()))', tbl);
  else
    execute format('create policy family on public.%I for all to authenticated using ((select private.is_family())) with check ((select private.is_family()))', tbl);
  end if;
  execute format('revoke all on public.%I from anon, authenticated', tbl);
  execute format('grant select, insert, update on public.%I to authenticated', tbl); -- no delete: deleted_at
end $$;

create or replace function private.setup_adult_table(tbl text, label_column text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  execute format('create policy adults on public.%I for all to authenticated using ((select private.is_adult())) with check ((select private.is_adult()))', tbl);
  execute format('revoke all on public.%I from anon, authenticated', tbl);
  execute format('grant select, insert, update on public.%I to authenticated', tbl); -- no delete: deleted_at
end $$;

-- The tables and views already there, whatever gave them the right
do $$
declare r record;
begin
  for r in select c.relname from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') and c.relname <> 'push_subscriptions'
  loop
    execute format('revoke delete, truncate on public.%I from anon, authenticated', r.relname);
  end loop;
end $$;
revoke truncate on public.push_subscriptions from anon, authenticated;

-- And those to come
alter default privileges in schema public revoke delete, truncate on tables from anon, authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
