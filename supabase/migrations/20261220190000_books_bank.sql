-- The building's books, step 3: the bank. Its accounts, the lines of its statements (imported from Desjardins' CSV in
-- the browser), and the rules that turn a line into an entry. A line is "classée" once it points at the entry that
-- records it (entry_id); several lines can share one entry (a mortgage payment leaves the current account and shows on
-- the loan's statement, with its interest and capital). A line not worth an entry is set aside (ignored_at).
-- Amounts: signed as the statement shows them for the current account (+ in, − out). On a loan's statement: interest,
-- capital repaid, and amount = what the debt moved by, signed like a withdrawal (− capital repaid, + an advance).

create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  code text not null check (btrim(code) <> ''),          -- the statement's account type (EOP, PR1, CS)
  label text not null check (btrim(label) <> ''),
  kind text not null default 'courant' check (kind in ('courant', 'pret', 'parts')),
  ledger_account_id uuid not null references public.ledger_accounts (id), -- 1110 for the current account, 2300 for a loan
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index bank_accounts_code on public.bank_accounts (building_id, lower(code)) where deleted_at is null;
comment on table public.bank_accounts is 'The building''s bank accounts, each tied to its account in the ledger.';

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts (id),
  posted_on date not null,
  seq int,                                                -- the bank's number for the line, that day
  description text not null,
  amount numeric(14, 2) not null,
  balance numeric(14, 2),
  interest numeric(14, 2) check (interest is null or interest >= 0),
  capital numeric(14, 2) check (capital is null or capital >= 0),
  entry_id uuid references public.journal_entries (id),
  ignored_at timestamptz,
  file text,                                              -- the file it came from
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (entry_id is null or ignored_at is null)
);
-- Importing a statement twice adds nothing
create unique index bank_transactions_line on public.bank_transactions (bank_account_id, posted_on, seq) where deleted_at is null and seq is not null;
create index bank_transactions_entry on public.bank_transactions (entry_id) where entry_id is not null;
comment on table public.bank_transactions is 'Lines of the bank statements; entry_id: the entry that records it.';

create table public.bank_rules (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  name text not null check (btrim(name) <> ''),
  pattern text not null check (btrim(pattern) <> ''),
  match text not null default 'contains' check (match in ('contains', 'exact', 'regex')),
  -- { "account": "5500", "allocation": "all" | "rented" | [{ "unit": "1979", "percent": 45 }, …] }
  -- { "kind": "mortgage", "interest": "5100", "capital": "2300", "allocation": … }   (_shared/bank.ts)
  template jsonb not null check (jsonb_typeof(template) = 'object'),
  priority int not null default 100,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
comment on table public.bank_rules is 'How a statement line becomes an entry: the first active rule that matches, by priority.';

select private.setup_books_table('bank_accounts', 'label');
select private.setup_books_table('bank_transactions', 'description');
select private.setup_books_table('bank_rules', 'name');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.bank_accounts, public.bank_transactions, public.bank_rules;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
