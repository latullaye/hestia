-- The building's books, step 4: renting. The tenants and their leases. What a tenant owes is not stored: it is read
-- from the books (_shared/rent.ts): each month of a lease is due, and the rent the bank received for the unit pays the
-- oldest months first. A lease's rent changes by a new lease (renewal) or by editing it (a ruling of the TAL).

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  name text not null check (btrim(name) <> ''),
  phone text,
  email text,
  bank_pattern text,                                      -- how their transfers read on the statement ("NOM|Prénom")
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
comment on table public.tenants is 'The building''s tenants (adults with both factors only).';

create table public.leases (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  unit_id uuid not null references public.building_units (id),
  tenant_ids uuid[] not null default '{}',                -- the main contact first
  start_date date not null,
  end_date date,                                          -- null: no end set
  monthly_rent numeric(12, 2) not null check (monthly_rent >= 0),
  kind text not null default 'renouvellement' check (kind in ('initial', 'renouvellement', 'cession', 'nouveau')),
  previous_id uuid references public.leases (id),
  terminated_on date,                                     -- left before the end
  termination_reason text check (termination_reason is null or termination_reason in ('fin_normale', 'non_renouvellement', 'cession', 'eviction', 'depart')),
  conditions text,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (end_date is null or end_date >= start_date),
  check (terminated_on is null or terminated_on >= start_date)
);
create index leases_unit on public.leases (unit_id, start_date);
comment on table public.leases is 'Leases: a unit, its tenants, its rent and dates. What is owed is read from the books.';

-- What a tenant owes is counted from this month (null: from the first lease). Older books may have split a deposit of
-- several rents between units in a way that does not say whose rent it was: they can be left out of the count.
alter table public.buildings add column rent_tracking_from date;

select private.setup_books_table('tenants', 'name');
select private.setup_books_table('leases', 'start_date');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tenants, public.leases;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
