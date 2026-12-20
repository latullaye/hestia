-- The building's books, named allocation keys: how a cost is shared between the units, kept under a name and used again
-- (by floor area, by radiators, the rented units only…). A key gives its percents; an entry line keeps a copy of them
-- (its allocation) and the key's id (key_id), so that changing a key never rewrites a past entry. The same rules are in
-- checkKey (_shared/ledger.ts), in the same words.

create table public.allocation_keys (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  name text not null check (length(btrim(name)) between 1 and 60),
  -- [{ "unit_id": uuid, "percent": 23.4512, "weight": 850 }, …]: weight is what the percents were drawn from (square
  -- feet, a count), kept to edit the key the way it was entered; the percents are what counts
  shares jsonb not null,
  basis text,                                             -- what the weights measure: "pi²", "radiateurs"
  sort_order int not null default 0,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index allocation_keys_name on public.allocation_keys (building_id, lower(btrim(name))) where deleted_at is null;

create or replace function private.v_allocation_key() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  units uuid[];
  pct numeric;
begin
  if new.deleted_at is not null then return new; end if;
  if jsonb_typeof(new.shares) <> 'array' or jsonb_array_length(new.shares) = 0 then
    perform private.books_refuse('Une clé de répartition nomme au moins un logement.');
  end if;
  select coalesce(array_agg(u.id), '{}') into units from public.building_units u where u.building_id = new.building_id and u.deleted_at is null;
  if exists (select 1 from jsonb_array_elements(new.shares) x
             where jsonb_typeof(x -> 'percent') <> 'number' or not ((x ->> 'unit_id')::uuid = any (units)) or (x ->> 'percent')::numeric <= 0
                or (jsonb_typeof(x -> 'weight') = 'number' and (x ->> 'weight')::numeric <= 0)) then
    perform private.books_refuse('Clé de répartition invalide (logement de cet immeuble, part positive).');
  end if;
  if (select count(*) from jsonb_array_elements(new.shares) x) <> (select count(distinct x ->> 'unit_id') from jsonb_array_elements(new.shares) x) then
    perform private.books_refuse('Un logement apparaît deux fois dans la clé.');
  end if;
  select sum((x ->> 'percent')::numeric) into pct from jsonb_array_elements(new.shares) x;
  if abs(pct - 100) > 0.01 then
    perform private.books_refuse(format('La clé fait %s %%, pas 100 %%.', round(pct, 4)::float8));
  end if;
  return new;
end $$;
create trigger v_allocation_key before insert or update on public.allocation_keys for each row execute function private.v_allocation_key();

select private.setup_books_table('allocation_keys', 'name');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases',
                    'suppliers', 'capital_projects', 'bills', 'bill_payments', 'cca_classes', 'mortgage_rates',
                    'tal_cases', 'tal_parties', 'tal_documents', 'tal_reminders', 'property_valuations', 'owner_rents',
                    'allocation_keys')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.allocation_keys;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
