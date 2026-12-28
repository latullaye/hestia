-- Hestia · The notebook of a place the family goes back to: notes for the next time, and an inventory of what is there.
--
--   places        a place that has a notebook. A stay belongs to it by its name (stays.place_id, set here).
--   place_notes   what to remember for the next departure to that place. Open until ticked: a note not dealt with comes back.
--   place_items   what is kept there, with the last count (state, quantity, when, by whom).
--
-- The inventory is made before leaving the place: each confirmed stay there has one task (chore_occurrences.
-- inventory_stay_id), due on its last day, for the adults of the stay. Making the inventory (up to two days before) is what
-- ticks it. The reminders themselves are sent by the notify function (_shared/notebook-reminders.ts).

create table public.places (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  name_key text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null,
  updated_via text not null default 'app',
  deleted_at timestamptz
);
comment on table public.places is 'Places the family goes back to, with a notebook: notes for the next time, inventory.';

create table public.place_notes (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  body text not null check (btrim(body) <> ''),
  done_at timestamptz,                                          -- dealt with; empty: comes back at each departure
  done_by uuid references public.members (id) on delete set null,
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null,
  updated_via text not null default 'app',
  deleted_at timestamptz
);
create index place_notes_place on public.place_notes (place_id);

create table public.place_items (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places (id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  name_key text not null default '',
  state text check (state in ('ok', 'low', 'none')),            -- there is some, nearly finished, none left; empty: never counted
  quantity int check (quantity >= 0),                           -- how many, when it is worth counting
  note text,
  checked_at timestamptz,                                       -- the last time someone looked
  checked_by uuid references public.members (id) on delete set null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null,
  updated_via text not null default 'app',
  deleted_at timestamptz
);

-- "Chelsea", "à Chelsea" and "CHELSEA" are one place ("Chez Mamie" keeps its "chez": it is part of the name)
create or replace function private.place_key(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(private.norm(p), '^(a|au|aux|en) (?=.)', '')
$$;

create or replace function private.place_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name_key := private.place_key(new.name);
  return new;
end $$;
create trigger v_place before insert or update on public.places for each row execute function private.place_before();
create unique index places_once on public.places (name_key) where deleted_at is null;

create or replace function private.place_note_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.created_by := new.updated_by;
  -- (emptied when that member is removed for good: the foreign key's own update must pass)
  elsif pg_trigger_depth() = 1 then new.created_by := old.created_by; end if;
  return new;
end $$;
create trigger v_place_note before insert or update on public.place_notes for each row execute function private.place_note_before();

-- The state and the quantity say the same thing
create or replace function private.place_item_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name_key := private.norm(new.name);
  if new.quantity = 0 then new.state := 'none'; end if;
  if new.state = 'none' then new.quantity := null; end if;
  if new.quantity > 0 and new.state is null then new.state := 'ok'; end if;
  return new;
end $$;
create trigger v_place_item before insert or update on public.place_items for each row execute function private.place_item_before();
create unique index place_items_once on public.place_items (place_id, name_key) where deleted_at is null;

select private.setup_synced_table('places', 'name');
select private.setup_synced_table('place_notes', 'body');
select private.setup_synced_table('place_items', 'name');

-- ---------- A stay belongs to its place ----------
alter table public.stays add column place_id uuid references public.places (id) on delete set null; -- set by the server
alter table public.chore_occurrences add column inventory_stay_id uuid references public.stays (id) on delete set null; -- "make the inventory before leaving"
create unique index chore_occurrences_inventory on public.chore_occurrences (inventory_stay_id) where inventory_stay_id is not null;

create or replace function private.stay_place() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.place_id := (select p.id from public.places p where p.deleted_at is null and p.name_key = private.place_key(new.place));
  return new;
end $$;
create trigger v_stay_place before insert or update on public.stays for each row execute function private.stay_place();

-- The task of the last day: written with the stay, moved with it, taken away with it
create or replace function private.stay_inventory() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o public.chore_occurrences;
  label text;
  who uuid[];
begin
  select * into o from public.chore_occurrences where inventory_stay_id = new.id;
  if new.deleted_at is not null or new.status <> 'confirmed' or new.place_id is null then
    update public.chore_occurrences set deleted_at = now(), updated_via = 'system'
    where id = o.id and status = 'todo' and deleted_at is null;
    return null;
  end if;
  label := 'Inventaire avant de partir · ' || (select name from public.places where id = new.place_id);
  who := coalesce((select array_agg(m.id order by m.sort_order, m.name) from public.members m
    where m.role = 'adult' and m.active and m.deleted_at is null and (cardinality(new.member_ids) = 0 or m.id = any (new.member_ids))), '{}');
  if o.id is null then
    if new.end_date + 1 < private.today() then return null; end if; -- over, and the day after too
    -- Open one more day: it can still be told from memory on the way back
    insert into public.chore_occurrences (title, emoji, due_date, due_until, assignee_ids, inventory_stay_id, updated_by, updated_via)
    values (label, 'package', new.end_date, new.end_date + 1, who, new.id, new.updated_by, 'system');
  elsif o.status = 'todo' then
    update public.chore_occurrences set title = label, assignee_ids = who, due_date = new.end_date, due_until = new.end_date + 1,
      deleted_at = null, updated_via = 'system'
    where id = o.id and (o.deleted_at is not null or (o.title, o.assignee_ids, o.due_until) is distinct from (label, who, new.end_date + 1));
  elsif o.status = 'done' and new.end_date - (o.done_at at time zone private.tz())::date > 2 then
    -- The stay grew longer after the inventory: what was counted no longer says what is left
    update public.chore_occurrences set status = 'todo', assignee_ids = who, due_date = new.end_date, due_until = new.end_date + 1,
      deleted_at = null, updated_via = 'system' where id = o.id;
  end if;
  return null;
end $$;
create trigger z_stay_inventory after insert or update on public.stays for each row execute function private.stay_inventory();

-- A notebook opened, renamed or closed: the stays of that name find their place again
create or replace function private.place_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.name_key, new.name, new.deleted_at is null) is not distinct from (old.name_key, old.name, old.deleted_at is null) then return null; end if;
  update public.stays set updated_via = 'system'
  where deleted_at is null and (place_id = new.id or private.place_key(place) = new.name_key);
  return null;
end $$;
create trigger z_place_changed after insert or update on public.places for each row execute function private.place_changed();

-- The task of the inventory is not a task "given" by someone: its own reminder comes on the day
create or replace function private.task_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
begin
  if new.chore_id is not null or new.inventory_stay_id is not null or new.deleted_at is not null or new.status <> 'todo' then return null; end if;
  foreach who in array new.assignee_ids loop
    continue when who is not distinct from new.updated_by;
    insert into public.notifications (member_id, kind, title, body, url, data)
    values (who, 'task_assigned', 'Nouvelle tâche',
      private.member_name(new.updated_by) || ' : ' || new.title
        || case when new.due_date > private.today() then ' (pour le ' || to_char(new.due_date, 'DD/MM') || ')' else '' end,
      '#/chores', jsonb_build_object('occurrence_id', new.id));
  end loop;
  return null;
end $$;

-- The places already gone back to (two visits begun, or more) get their notebook at once; a plan is not a visit
insert into public.places (name, updated_via)
select (array_agg(btrim(place) order by start_date desc))[1], 'system'
from public.stays where kind = 'visit' and status = 'confirmed' and start_date <= private.today() and deleted_at is null
group by private.place_key(place) having count(*) >= 2;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.places, public.place_notes, public.place_items;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
