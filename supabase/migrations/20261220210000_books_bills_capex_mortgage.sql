-- The building's books, step 5: suppliers and their bills, works and capital cost allowance (DPA), the mortgage's rates.
-- A bill is kept with its lines (account, taxes, split between units), in one row like an entry. It is recorded in
-- the books either on its date (accrual: expenses against accounts payable, 2100) or only when paid (cash). A payment
-- points at the entry that records it: one it makes (accounts payable, or the expenses, against the bank), or the
-- entry a statement line already made. What a bill still owes is read from its payments (_shared/bills.ts).

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  name text not null check (btrim(name) <> ''),
  contact text, phone text, email text, address text,
  bank_pattern text,                                      -- how its withdrawals read on the statement ("HYDRO|HQ")
  default_account text,                                   -- the account code a new line of its bills gets
  has_bills boolean not null default true,                -- false: paid by rules only (power, bank fees)
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index suppliers_name on public.suppliers (building_id, lower(name)) where deleted_at is null;

create table public.capital_projects (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  name text not null check (btrim(name) <> ''),
  contractor text,
  status text not null default 'en_cours' check (status in ('en_cours', 'termine', 'annule')),
  classification text not null default 'capital' check (classification in ('reparation', 'amelioration', 'capital')),
  cca_class text,                                         -- the DPA class (cl1, cl6…) when capital
  fiscal_year int check (fiscal_year is null or fiscal_year between 1900 and 2200), -- the year it goes into the class
  account text,                                           -- the asset account it is booked to (1320…)
  budget numeric(14, 2),
  cost numeric(14, 2),                                    -- given by hand; otherwise the total of its bills
  start_date date, end_date date,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  supplier_id uuid not null references public.suppliers (id),
  number text,
  issued_on date not null,
  due_on date,
  project_id uuid references public.capital_projects (id),
  -- [{ description, quantity, unit_price, gst, qst, gst_rate?, qst_rate?, account (code), allocation ("all" | "rented" | [{ unit, percent }]) }]
  lines jsonb not null default '[]' check (jsonb_typeof(lines) = 'array'),
  subtotal numeric(14, 2) not null default 0,
  gst numeric(14, 2) not null default 0,
  qst numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  mode text not null default 'cash' check (mode in ('accrual', 'cash')),
  entry_id uuid references public.journal_entries (id), -- accrual: the entry that records it
  document_url text,                                      -- where the bill itself is kept (Drive, OneDrive)
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (total = subtotal + gst + qst),
  check (mode = 'accrual' or entry_id is null)
);
create index bills_supplier on public.bills (supplier_id, issued_on);

create table public.bill_payments (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills (id),
  paid_on date not null,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null default 'interac' check (method in ('interac', 'check', 'eft', 'cash', 'card', 'other', 'contrib_conjointes')),
  bank_transaction_id uuid references public.bank_transactions (id),
  entry_id uuid references public.journal_entries (id),   -- the entry that records it (made for it, or the statement's)
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create index bill_payments_bill on public.bill_payments (bill_id);

-- DPA: one row per class the building has; what was claimed each year is the family's (or their tax return's) choice
create table public.cca_classes (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  code text not null check (btrim(code) <> ''),           -- cl1, cl6…
  label text not null,
  rate numeric(6, 4) not null check (rate > 0 and rate <= 1),
  start_year int not null,                                -- the first year of the schedule
  opening_ucc numeric(14, 2) not null default 0,          -- the undepreciated capital cost at the start of that year
  claims jsonb not null default '{}' check (jsonb_typeof(claims) = 'object'), -- { "2025": 1234.56 }: DPA claimed
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index cca_classes_code on public.cca_classes (building_id, lower(code)) where deleted_at is null;

create table public.mortgage_rates (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  loan text not null default 'PR1',                       -- the loan's code on the statement
  start_date date not null,
  prime_rate numeric(7, 4),                               -- percent: 6.95
  discount numeric(7, 4),
  rate numeric(7, 4) not null,                            -- the rate in force
  payment numeric(12, 2),                                 -- the payment, and how often
  frequency text check (frequency is null or frequency in ('hebdomadaire', 'aux_deux_semaines', 'mensuel')),
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index mortgage_rates_start on public.mortgage_rates (building_id, loan, start_date) where deleted_at is null;

select private.setup_books_table('suppliers', 'name');
select private.setup_books_table('capital_projects', 'name');
select private.setup_books_table('bills', 'number');
select private.setup_books_table('bill_payments', 'paid_on');
select private.setup_books_table('cca_classes', 'label');
select private.setup_books_table('mortgage_rates', 'start_date');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases',
                    'suppliers', 'capital_projects', 'bills', 'bill_payments', 'cca_classes', 'mortgage_rates')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.suppliers, public.capital_projects, public.bills, public.bill_payments,
      public.cca_classes, public.mortgage_rates;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
