-- The building's books, step 7b: the documents themselves (bank statements, bills, the TAL's papers, leases), kept in a
-- private Storage bucket that only an adult signed in with both factors can read or add to. A file is named after its
-- content (building/sha256): sending it twice stores it once, and nothing overwrites or deletes it (removing a document
-- sets deleted_at on its row; the file stays). A statement line says which statement it is printed on, and on what page.

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings (id),
  kind text not null check (kind in ('releve', 'facture', 'tal', 'bail', 'autre')),
  title text not null check (btrim(title) <> ''),
  file_name text not null,                                -- as it was chosen, for the download
  mime text not null default 'application/pdf',
  size bigint not null check (size > 0 and size <= 52428800),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,                             -- in the bucket "books": <building_id>/<sha256>
  uploaded_at timestamptz,                                -- when the file reached Storage (a row taken over from Brique waits for it)
  page_count int check (page_count is null or page_count > 0),
  doc_date date,                                          -- a bill's date; a statement's last day
  period_start date, period_end date,                     -- a statement's period
  bill_id uuid references public.bills (id),
  tal_document_id uuid references public.tal_documents (id),
  lease_id uuid references public.leases (id),
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (storage_path = building_id::text || '/' || sha256),
  check (period_end is null or period_start is null or period_end >= period_start)
);
create unique index documents_file on public.documents (building_id, sha256) where deleted_at is null;
create index documents_bill on public.documents (bill_id) where bill_id is not null;
create index documents_tal on public.documents (tal_document_id) where tal_document_id is not null;
select private.setup_books_table('documents', 'title');

alter table public.bank_transactions
  add column document_id uuid references public.documents (id),
  add column page int check (page is null or page > 0);

create or replace function private.books_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('buildings', 'building_units', 'ledger_accounts', 'fiscal_periods', 'journal_entries',
                    'bank_accounts', 'bank_transactions', 'bank_rules', 'tenants', 'leases',
                    'suppliers', 'capital_projects', 'bills', 'bill_payments', 'cca_classes', 'mortgage_rates',
                    'tal_cases', 'tal_parties', 'tal_documents', 'tal_reminders', 'property_valuations', 'owner_rents',
                    'allocation_keys', 'documents')
$$;

-- The files: a private bucket (50 Mo a file, the free plan's limit); read and add, never replace or delete
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit) values ('books', 'books', false, 52428800) on conflict (id) do nothing;
    create policy books_read on storage.objects for select to authenticated using (bucket_id = 'books' and (select private.is_adult_2fa()));
    create policy books_add on storage.objects for insert to authenticated with check (bucket_id = 'books' and (select private.is_adult_2fa()));
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.documents;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
