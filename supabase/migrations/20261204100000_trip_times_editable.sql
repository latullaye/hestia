-- Hestia · a trip's real departure can be corrected by hand ("Mes trajets"): the server keeps the one it knows only when
-- the row comes back without one (a phone's copy not synced yet), not when someone gives another time.
create or replace function private.arrival_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.member_id := coalesce(private.current_member_id(), new.member_id);
    new.first_eta := new.eta;
  else
    if pg_trigger_depth() = 1 then new.member_id := old.member_id; end if;
    new.first_eta := coalesce(old.first_eta, old.eta);
    new.departed_at := coalesce(new.departed_at, old.departed_at);
  end if;
  return new;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.current_member_id(), private.random_token(), private.tz(), private.today(),
  private.gift_visible(uuid, uuid), private.adults_only_entity(text) to authenticated;
