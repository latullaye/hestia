-- The building's books, step 6: the cases before the Tribunal administratif du logement (TAL). A case is about one
-- unit and one year (most often a rent fixing); its parties, the documents sent or received (a link to the file, not
-- the file: Hestia stores no documents), and reminders written by hand. The deadlines are not stored: they follow from
-- the documents' dates (_shared/tal.ts).

create table public.tal_cases (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  unit_id uuid not null references public.building_units (id),
  case_number text,
  fixation_year int not null,
  kind text not null default 'fixation' check (kind in ('fixation', 'non_paiement', 'reprise', 'autre')),
  status text not null default 'en_cours' check (status in ('en_cours', 'regle', 'decide', 'abandonne')),
  hearing_on date,                                        -- the hearing, once the TAL has set it
  tal_url text,                                           -- the case on the TAL's site
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create table public.tal_parties (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.tal_cases (id),
  role text not null check (role in ('demandeur', 'defendeur')),
  name text not null check (btrim(name) <> ''),
  tenant_id uuid references public.tenants (id),
  contact text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create table public.tal_documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.tal_cases (id),
  category text not null,                                 -- demande, form_rn, preuve_notif_demande… (_shared/tal.ts)
  direction text not null default 'envoye' check (direction in ('envoye', 'recu')),
  party_id uuid references public.tal_parties (id),       -- the party a proof of notice is for
  title text not null check (btrim(title) <> ''),
  doc_date date,
  signatory text,
  signed text not null default 'na' check (signed in ('na', 'signe', 'non')),
  signed_on date,
  tal_status text not null default 'na' check (tal_status in ('na', 'transmis', 'accepte', 'rejete')),
  transmitted_on date,                                    -- sent to the TAL: what starts or meets a deadline
  tal_url text,
  document_url text,                                      -- where the file is (Drive, OneDrive…)
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create table public.tal_reminders (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.tal_cases (id),
  due_on date not null,
  description text not null check (btrim(description) <> ''),
  done_on date,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);

create index tal_parties_case on public.tal_parties (case_id);
create index tal_documents_case on public.tal_documents (case_id);
create index tal_reminders_case on public.tal_reminders (case_id);

select private.setup_books_table('tal_cases', 'case_number');
select private.setup_books_table('tal_parties', 'name');
select private.setup_books_table('tal_documents', 'title');
select private.setup_books_table('tal_reminders', 'description');

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases',
                    'suppliers', 'capital_projects', 'bills', 'bill_payments', 'cca_classes', 'mortgage_rates',
                    'tal_cases', 'tal_parties', 'tal_documents', 'tal_reminders')
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tal_cases, public.tal_parties, public.tal_documents, public.tal_reminders;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
