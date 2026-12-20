-- Hestia · Two-factor sign-in, Claude tokens by domain and with an end date, and a function left callable by anyone.
-- Groundwork for the building's accounting (docs/ROADMAP.md): no financial row may live here before this.

-- ---------- Two factors ----------
-- An account that has a second factor (an authenticator app, Réglages › Sécurité) must have used it: with the password
-- alone (aal1) it is a stranger to every rule. An account without one is unchanged (the kiosk, a member not enrolled yet).
-- The server (no signed-in user) is never held back.
create or replace function private.mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
$$;

create or replace function private.current_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m
  where m.auth_user_id = (select auth.uid()) and m.active and m.deleted_at is null and private.mfa_ok()
  limit 1
$$;
create or replace function private.is_family() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.mfa_ok() and exists (select 1 from public.members m
    where m.auth_user_id = (select auth.uid()) and m.active and m.deleted_at is null)
$$;
create or replace function private.is_adult() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.mfa_ok() and exists (select 1 from public.members m
    where m.auth_user_id = (select auth.uid()) and m.active and m.deleted_at is null and m.role = 'adult')
$$;
-- The building's books ask more: an adult who signed in with both factors, enrolled or not
create or replace function private.is_adult_2fa() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_adult() and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

-- ---------- Claude tokens: domains and an end date ----------
-- The sensitive tools (risks, gifts, later the building) come only with a token given their domain. Tokens made before
-- keep what they had (risks and gifts); a new one has none unless asked. A token may stop working on a date.
alter table private.mcp_tokens
  add column scopes text[] not null default '{}' check (scopes <@ array['risques', 'cadeaux', 'immeuble']),
  add column expires_at timestamptz;
update private.mcp_tokens set scopes = array['risques', 'cadeaux'];

drop function public.create_mcp_token(text);
create function public.create_mcp_token(p_label text default null, p_scopes text[] default '{}', p_days int default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.current_member_id();
  tok text := 'hst_' || private.random_token();
begin
  if not private.is_adult() then raise exception 'adults only' using errcode = '42501'; end if;
  if p_days is not null and p_days < 1 then raise exception 'p_days must be at least 1' using errcode = '22023'; end if;
  -- The building's books through Claude: only from a session opened with both factors
  if 'immeuble' = any (p_scopes) and not private.is_adult_2fa() then
    raise exception 'two factors needed for immeuble' using errcode = '42501';
  end if;
  insert into private.mcp_tokens (member_id, token_sha256, label, scopes, expires_at)
  values (me, private.sha256_hex(tok), p_label, coalesce(p_scopes, '{}'),
          case when p_days is null then null else now() + make_interval(days => p_days) end);
  return tok;
end $$;

drop function public.list_mcp_tokens();
create function public.list_mcp_tokens()
returns table (id uuid, member_id uuid, label text, created_at timestamptz, last_used_at timestamptz, scopes text[], expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.id, t.member_id, t.label, t.created_at, t.last_used_at, t.scopes, t.expires_at
  from private.mcp_tokens t
  where t.revoked_at is null and (t.expires_at is null or t.expires_at > now()) and private.is_adult()
  order by t.created_at desc
$$;

revoke execute on function public.create_mcp_token(text, text[], int), public.list_mcp_tokens() from public, anon;
grant execute on function public.create_mcp_token(text, text[], int), public.list_mcp_tokens() to authenticated;

-- ---------- A function the dashboard added, callable by anyone ----------
-- public.rls_auto_enable() comes from a Supabase dashboard setting, not from this repository: nobody needs to call it.
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text) to authenticated;
