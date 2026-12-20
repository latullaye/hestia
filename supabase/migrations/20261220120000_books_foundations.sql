-- Hestia · The building's books, foundations: buildings and their units, the chart of accounts, journal entries
-- (double entry), fiscal periods. Adults only, signed in with both factors (private.is_adult_2fa). See docs/IMMEUBLE.md.
--
-- One journal entry is ONE row: its lines live in `lines` (jsonb). The app keeps the books on the device and works
-- offline (src/lib/store.ts sends one row at a time): an entry that is whole in one row can never arrive half-written.
-- The database checks every entry as it arrives (private.v_journal_entry) and refuses what does not hold: the app then
-- takes the server's version back and says why. The same checks run in the app first (_shared/ledger.ts, checkEntry).
--
--   lines: [{ "account_id": uuid, "debit": 0, "credit": 125.40, "memo": "…",
--             "allocation": [{ "unit_id": uuid, "percent": 20, "amount": 25.08 }, …] }, …]
--   - each line is a debit or a credit (one of the two above zero), in cents;
--   - Σ debits = Σ credits;
--   - a line on an account that is `allocatable` (income, expenses, receivable and prepaid rent) says how it splits
--     between the building's units: percents summing to 100, amounts summing to the line exactly (the app computes them,
--     largest remainder first: _shared/ledger.ts, allocate). Other lines carry no allocation.
--   - an entry dated in a closed period cannot be written, changed or removed; nor moved into one.
-- What is deductible is never stored: it is what was allocated to units that are not `owner_occupied`.

-- ---------- Who may read and write the books ----------
create or replace function private.setup_books_table(tbl text, label_column text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  execute format('create policy books on public.%I for all to authenticated using ((select private.is_adult_2fa())) with check ((select private.is_adult_2fa()))', tbl);
  execute format('revoke all on public.%I from anon', tbl);
  execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
end $$;

-- ---------- Buildings and their units ----------
create table public.buildings (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  address text,
  acquired_on date,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
comment on table public.buildings is 'The family''s rental buildings (adults with two factors only).';

create table public.building_units (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  code text not null check (btrim(code) <> ''),       -- what the family calls it (a door number, "A", "rez-de-chaussée")
  label text,
  owner_occupied boolean not null default false,       -- the family lives there: what is allocated to it is not deductible
  sort_order int not null default 0,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index building_units_code on public.building_units (building_id, lower(code)) where deleted_at is null;
comment on table public.building_units is 'Units of a building. Income and expenses are allocated to them.';

-- ---------- Chart of accounts ----------
create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[0-9A-Za-z.-]{1,12}$'),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('actif', 'passif', 'capitaux', 'revenu', 'depense')),
  parent_id uuid references public.ledger_accounts (id),
  allocatable boolean not null default false,          -- its lines say how they split between the units
  active boolean not null default true,                -- an inactive account keeps its history, takes no new entry in the app
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index ledger_accounts_code on public.ledger_accounts (code) where deleted_at is null;
comment on table public.ledger_accounts is 'Chart of accounts, shared by the buildings.';

-- ---------- Fiscal periods ----------
create table public.fiscal_periods (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date date not null,
  closed_at timestamptz,                               -- closed: no entry in it can be written, changed or removed
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (end_date >= start_date)
);
comment on table public.fiscal_periods is 'Fiscal years. A closed one locks its entries (private.v_journal_entry).';

-- ---------- Journal entries ----------
create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  entry_date date not null,
  description text not null check (btrim(description) <> ''),
  source text not null default 'manual' check (source in ('manual', 'bank', 'rent', 'bill', 'adjustment', 'opening', 'import')),
  source_ref text,                                     -- where it comes from (a bank line, a lease month, Brique's number)
  lines jsonb not null,
  reverses_id uuid references public.journal_entries (id), -- a correction of an entry that cannot be changed any more
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create index journal_entries_date on public.journal_entries (building_id, entry_date) where deleted_at is null;
comment on table public.journal_entries is 'Double-entry journal: one row per entry, its lines in `lines` (checked by private.v_journal_entry).';

-- ---------- The rules of an entry ----------
create or replace function private.in_closed_period(d date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fiscal_periods p
    where p.closed_at is not null and p.deleted_at is null and d between p.start_date and p.end_date)
$$;

create or replace function private.books_refuse(msg text) returns void
language plpgsql as $$
begin
  raise exception '%', msg using errcode = 'check_violation';
end $$;

create or replace function private.v_journal_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ln jsonb; al jsonb;
  i int := 0;
  acc record;
  d numeric; c numeric; amt numeric;
  total_d numeric := 0; total_c numeric := 0;
  pct numeric; alloc_sum numeric;
  units uuid[];
begin
  -- A closed period: nothing in it moves, and nothing moves into it
  if tg_op = 'UPDATE' and private.in_closed_period(old.entry_date) then
    if to_jsonb(new) - array['updated_at', 'updated_by', 'updated_via'] = to_jsonb(old) - array['updated_at', 'updated_by', 'updated_via'] then
      return new; -- a sync replay that changes nothing
    end if;
    perform private.books_refuse(format('Exercice fermé : l''écriture du %s ne peut plus être modifiée. Passe une écriture de correction dans un exercice ouvert.', old.entry_date));
  end if;
  if private.in_closed_period(new.entry_date) then
    perform private.books_refuse(format('Exercice fermé : impossible d''écrire au %s.', new.entry_date));
  end if;
  if new.deleted_at is not null then return new; end if; -- removing an entry of an open period: its lines no longer count

  if jsonb_typeof(new.lines) <> 'array' or jsonb_array_length(new.lines) < 2 then
    perform private.books_refuse('Une écriture a au moins deux lignes.');
  end if;
  select coalesce(array_agg(u.id), '{}') into units from public.building_units u where u.building_id = new.building_id and u.deleted_at is null;

  for ln in select value from jsonb_array_elements(new.lines) loop
    i := i + 1;
    select a.id, a.code, a.allocatable into acc from public.ledger_accounts a
    where a.id = (ln ->> 'account_id')::uuid and a.deleted_at is null;
    if acc.id is null then perform private.books_refuse(format('Ligne %s : compte inconnu.', i)); end if;
    d := coalesce((ln ->> 'debit')::numeric, 0);
    c := coalesce((ln ->> 'credit')::numeric, 0);
    if d < 0 or c < 0 or d <> round(d, 2) or c <> round(c, 2) then
      perform private.books_refuse(format('Ligne %s (%s) : montant invalide (positif, au cent).', i, acc.code));
    end if;
    if (d > 0) = (c > 0) then
      perform private.books_refuse(format('Ligne %s (%s) : soit un débit, soit un crédit.', i, acc.code));
    end if;
    total_d := total_d + d; total_c := total_c + c;
    amt := d + c;

    al := ln -> 'allocation';
    if acc.allocatable then
      if al is null or jsonb_typeof(al) <> 'array' or jsonb_array_length(al) = 0 then
        perform private.books_refuse(format('Ligne %s (%s) : dire comment elle se répartit entre les logements.', i, acc.code));
      end if;
      select coalesce(sum((x ->> 'percent')::numeric), 0), coalesce(sum((x ->> 'amount')::numeric), 0) into pct, alloc_sum
      from jsonb_array_elements(al) x;
      if exists (select 1 from jsonb_array_elements(al) x
                 where not ((x ->> 'unit_id')::uuid = any (units)) or (x ->> 'percent')::numeric <= 0
                    or (x ->> 'amount')::numeric <> round((x ->> 'amount')::numeric, 2)) then
        perform private.books_refuse(format('Ligne %s (%s) : répartition invalide (logement de cet immeuble, part positive, au cent).', i, acc.code));
      end if;
      if (select count(*) from jsonb_array_elements(al) x) <> (select count(distinct x ->> 'unit_id') from jsonb_array_elements(al) x) then
        perform private.books_refuse(format('Ligne %s (%s) : un logement apparaît deux fois dans la répartition.', i, acc.code));
      end if;
      if abs(pct - 100) > 0.01 then
        perform private.books_refuse(format('Ligne %s (%s) : la répartition fait %s %%, pas 100 %%.', i, acc.code, round(pct, 4)::float8));
      end if;
      if alloc_sum <> amt then
        perform private.books_refuse(format('Ligne %s (%s) : la répartition fait %s $, la ligne %s $.', i, acc.code, to_char(alloc_sum, 'FM999999999990.00'), to_char(amt, 'FM999999999990.00')));
      end if;
    elsif al is not null and jsonb_typeof(al) = 'array' and jsonb_array_length(al) > 0 then
      perform private.books_refuse(format('Ligne %s (%s) : ce compte ne se répartit pas entre les logements.', i, acc.code));
    end if;
  end loop;

  if total_d <> total_c then
    perform private.books_refuse(format('Écriture déséquilibrée : débits %s $, crédits %s $.', to_char(total_d, 'FM999999999990.00'), to_char(total_c, 'FM999999999990.00')));
  end if;
  return new;
end $$;
create trigger v_journal_entry before insert or update on public.journal_entries
  for each row execute function private.v_journal_entry();

-- A period's dates do not overlap another's, and do not change once closed (its entries were checked against them)
create or replace function private.v_fiscal_period() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and exists (select 1 from public.fiscal_periods p
      where p.id <> new.id and p.deleted_at is null and daterange(p.start_date, p.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')) then
    perform private.books_refuse('Cet exercice chevauche un autre exercice.');
  end if;
  if tg_op = 'UPDATE' and old.closed_at is not null and new.closed_at is not null
     and (new.start_date, new.end_date, new.deleted_at) is distinct from (old.start_date, old.end_date, old.deleted_at) then
    perform private.books_refuse('Exercice fermé : le rouvrir avant de changer ses dates.');
  end if;
  return new;
end $$;
create trigger v_fiscal_period before insert or update on public.fiscal_periods
  for each row execute function private.v_fiscal_period();

-- A unit that holds allocations stays in its building; an account keeps its kind and its splitting once used
create or replace function private.v_books_reference() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- (one table's columns at a time: plpgsql would look for the other's)
  if tg_table_name = 'building_units' then
    if new.building_id <> old.building_id and exists (
        select 1 from public.journal_entries e, jsonb_array_elements(e.lines) l, jsonb_array_elements(coalesce(l -> 'allocation', '[]')) a
        where (a ->> 'unit_id')::uuid = old.id) then
      perform private.books_refuse('Ce logement a des écritures : il reste dans son immeuble.');
    end if;
  elsif new.kind <> old.kind or new.allocatable <> old.allocatable then
    if exists (select 1 from public.journal_entries e, jsonb_array_elements(e.lines) l
               where e.deleted_at is null and (l ->> 'account_id')::uuid = old.id) then
      perform private.books_refuse('Ce compte a des écritures : sa nature et sa répartition ne changent plus.');
    end if;
  end if;
  return new;
end $$;
create trigger v_books_reference before update on public.building_units for each row execute function private.v_books_reference();
create trigger v_books_reference before update on public.ledger_accounts for each row execute function private.v_books_reference();

select private.setup_books_table('buildings', 'name');
select private.setup_books_table('building_units', 'code');
select private.setup_books_table('ledger_accounts', 'name');
select private.setup_books_table('fiscal_periods', 'start_date');
select private.setup_books_table('journal_entries', 'description');

-- ---------- Lines and allocations, for SQL (reports, Claude's tools). Same rights as the table (security_invoker). ----------
create view public.ledger_lines with (security_invoker = true) as
  select e.id as entry_id, e.building_id, e.entry_date, e.description, e.source, l.n::int as line_no,
         (l.v ->> 'account_id')::uuid as account_id,
         coalesce((l.v ->> 'debit')::numeric, 0) as debit, coalesce((l.v ->> 'credit')::numeric, 0) as credit,
         l.v ->> 'memo' as memo
  from public.journal_entries e, jsonb_array_elements(e.lines) with ordinality l(v, n)
  where e.deleted_at is null;
create view public.ledger_allocations with (security_invoker = true) as
  select e.id as entry_id, e.building_id, e.entry_date, l.n::int as line_no, (l.v ->> 'account_id')::uuid as account_id,
         (a ->> 'unit_id')::uuid as unit_id, (a ->> 'percent')::numeric as percent,
         -- signed like the line: + for a debit, - for a credit
         case when coalesce((l.v ->> 'debit')::numeric, 0) > 0 then 1 else -1 end * (a ->> 'amount')::numeric as amount
  from public.journal_entries e, jsonb_array_elements(e.lines) with ordinality l(v, n), jsonb_array_elements(l.v -> 'allocation') a
  where e.deleted_at is null and jsonb_typeof(l.v -> 'allocation') = 'array';
revoke all on public.ledger_lines, public.ledger_allocations from anon;
grant select on public.ledger_lines, public.ledger_allocations to authenticated;

-- ---------- The journal: lines about the books are for the adults with both factors ----------
create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries')
$$;
drop policy family_read on public.activity_log;
create policy family_read on public.activity_log for select to authenticated
  using ((select private.is_family())
    and (not private.adults_only_entity(entity_type) or (select private.is_adult()))
    and (not private.books_entity(entity_type) or (select private.is_adult_2fa())));

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.buildings, public.building_units, public.ledger_accounts,
      public.fiscal_periods, public.journal_entries;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
