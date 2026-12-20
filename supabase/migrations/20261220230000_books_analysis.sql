-- The building's books, step 7: what the analysis needs beside the books. The building's value over time (an
-- appraisal, the municipal roll), and the rent the family's own unit would fetch (its economic rent), to weigh what
-- living there costs against renting it out.

create table public.property_valuations (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  kind text not null check (kind in ('externe', 'municipale', 'autre')),
  valued_on date not null,
  value numeric(14, 2) not null check (value > 0),
  source_date date,                                       -- the roll's reference date, for a municipal value
  appraiser text,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create table public.owner_rents (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  unit_id uuid not null references public.building_units (id),
  start_date date not null,
  end_date date,
  monthly_rent numeric(12, 2) not null check (monthly_rent >= 0),
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (end_date is null or end_date >= start_date)
);

select private.setup_books_table('property_valuations', 'valued_on');
select private.setup_books_table('owner_rents', 'start_date');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases',
                    'suppliers', 'capital_projects', 'bills', 'bill_payments', 'cca_classes', 'mortgage_rates',
                    'tal_cases', 'tal_parties', 'tal_documents', 'tal_reminders', 'property_valuations', 'owner_rents')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.property_valuations, public.owner_rents;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
