-- The building's books, two holes closed (found in review after 20261220120000 was applied):
--   1. a hard DELETE through the API removed an entry for good, even in a closed period, with no line in the journal:
--      nothing is deleted for good here either (deleted_at), so the books tables no longer grant DELETE;
--   2. an allocation could carry a negative amount (20 $ and -10 $ for a 10 $ line), which made the deductible part
--      larger than the line: an allocation amount is now zero or more (same rule in checkEntry, _shared/ledger.ts).

create or replace function private.setup_books_table(tbl text, label_column text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  execute format('create policy books on public.%I for all to authenticated using ((select private.is_adult_2fa())) with check ((select private.is_adult_2fa()))', tbl);
  execute format('revoke all on public.%I from anon', tbl);
  execute format('grant select, insert, update on public.%I to authenticated', tbl); -- no delete: deleted_at
end $$;
revoke delete on public.buildings, public.building_units, public.ledger_accounts, public.fiscal_periods, public.journal_entries from authenticated;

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
                    or (x ->> 'amount')::numeric < 0 or (x ->> 'amount')::numeric <> round((x ->> 'amount')::numeric, 2)) then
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

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text), private.books_entity(text) to authenticated;
