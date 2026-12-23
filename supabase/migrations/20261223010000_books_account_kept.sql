-- The building's books, an account that serves stays: taking away (deleted_at) an account that live entries or a bank
-- account use would drop its lines from the reports, and the balance sheet would no longer balance. Its code is what
-- the bank's rules, the suppliers and the bills name: it does not change once used. To stop offering an account in the
-- forms, it is made inactive (active = false), which leaves the reports as they are.

create or replace function private.v_ledger_account_kept() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not ((new.deleted_at is not null and old.deleted_at is null) or new.code <> old.code) then return new; end if;
  if exists (select 1 from public.journal_entries e, jsonb_array_elements(e.lines) l
             where e.deleted_at is null and (l ->> 'account_id')::uuid = old.id) then
    perform private.books_refuse(format('Le compte %s a des écritures : il garde son code et ne se retire pas. Le rendre inactif suffit pour ne plus le proposer.', old.code));
  end if;
  if new.deleted_at is not null and exists (select 1 from public.bank_accounts b where b.deleted_at is null and b.ledger_account_id = old.id) then
    perform private.books_refuse(format('Le compte %s est celui d''un compte bancaire : il ne se retire pas.', old.code));
  end if;
  return new;
end $$;
create trigger v_ledger_account_kept before update on public.ledger_accounts for each row execute function private.v_ledger_account_kept();

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
