-- The building's books, the equity of each co-owner: an equity account may belong to one of them (their down payment,
-- their contributions). The balance sheet then gives each owner their own accounts plus an equal share of the rest of the
-- equity (joint contributions, the results of every year): equityByOwner (_shared/ledger.ts).

alter table public.ledger_accounts add column owner_id uuid references public.members (id) on delete set null;
comment on column public.ledger_accounts.owner_id is 'The co-owner an equity account belongs to (down payment, contributions); null: shared by the owners.';

-- Only an equity account belongs to someone, and only to an adult of the family
create or replace function private.v_ledger_account_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_id is null or new.deleted_at is not null then return new; end if;
  if new.kind <> 'capitaux' then
    perform private.books_refuse('Seul un compte de capitaux propres appartient à un propriétaire.');
  end if;
  if not exists (select 1 from public.members m where m.id = new.owner_id and m.role = 'adult') then
    perform private.books_refuse('Le propriétaire d''un compte est un adulte de la famille.');
  end if;
  return new;
end $$;
create trigger v_ledger_account_owner before insert or update on public.ledger_accounts for each row execute function private.v_ledger_account_owner();

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
