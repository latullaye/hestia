-- Hestia · The access log: who opened what, when and from where (Réglages › Sécurité › Journal des accès, adults only).
-- activity_log says what changed; this says who looked, signed in or asked Claude, so that an odd habit shows: a sign-in
-- from a device never seen, at night, a Claude address used for the risks at 3 a.m., a second factor switched off.
-- Written by the server only: sign-ins and second factors by triggers on Supabase Auth's tables, Claude's tools by the
-- functions (runTool), Claude addresses by a trigger, and the screens the app opens by public.log_access (the server
-- stamps who, when and the device: the app only names the screen).

create table private.access_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  member_id uuid references public.members (id) on delete set null,
  kind text not null check (kind in ('signin', 'second_factor', 'factor_on', 'factor_off', 'view', 'tool', 'token_created', 'token_revoked', 'refused')),
  via text not null,  -- app | kiosk | mcp | intercom
  area text,          -- risques, cadeaux, trajets, immeuble, acces… or the tool's domain
  what text,          -- the tool, the Claude address's name, the screen's detail
  device text,        -- the browser's user agent, as given
  ip text,
  ok boolean not null default true
);
create index access_log_at on private.access_log (at desc);
create index access_log_member on private.access_log (member_id, at desc);
comment on table private.access_log is 'Who signed in, opened a sensitive screen or used Claude, when and from where. Written by the server only.';

-- The request's own headers, as PostgREST hands them (empty outside a request)
create or replace function private.request_header(p_name text) returns text
language sql stable set search_path = '' as $$
  select nullif(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> p_name, '')
$$;

-- ---------- Sign-ins and second factors (Supabase Auth) ----------
-- A failure here must never stop anyone from signing in: the log is a witness, not a gate.
create or replace function private.log_session() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into private.access_log (member_id, kind, via, device, ip, what)
    select m.id, case when tg_op = 'INSERT' then 'signin' else 'second_factor' end,
           case when m.role = 'device' then 'kiosk' else 'app' end, left(new.user_agent, 300), host(new.ip), new.aal::text
    from (select 1) one left join public.members m on m.auth_user_id = new.user_id and m.deleted_at is null;
  exception when others then
    raise warning 'access log (session): %', sqlerrm;
  end;
  return null;
end $$;
create trigger hestia_access_log after insert on auth.sessions for each row execute function private.log_session();
create trigger hestia_access_log_aal after update of aal on auth.sessions for each row
  when (old.aal::text is distinct from new.aal::text and new.aal::text = 'aal2') execute function private.log_session();

create or replace function private.log_factor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := coalesce(new.user_id, old.user_id);
  k text;
begin
  k := case
    when tg_op = 'DELETE' and old.status::text = 'verified' then 'factor_off'
    when tg_op <> 'DELETE' and new.status::text = 'verified' and (tg_op = 'INSERT' or old.status::text <> 'verified') then 'factor_on'
  end;
  if k is null then return null; end if; -- a setup started or left halfway
  begin
    insert into private.access_log (member_id, kind, via, device, ip)
    select m.id, k, 'app', left(private.request_header('user-agent'), 300), split_part(private.request_header('x-forwarded-for'), ',', 1)
    from (select 1) one left join public.members m on m.auth_user_id = v_user and m.deleted_at is null;
  exception when others then
    raise warning 'access log (factor): %', sqlerrm;
  end;
  return null;
end $$;
create trigger hestia_access_log after insert or update of status or delete on auth.mfa_factors
  for each row execute function private.log_factor();

-- ---------- Claude addresses ----------
create or replace function private.log_token() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or (old.revoked_at is null and new.revoked_at is not null) then
    insert into private.access_log (member_id, kind, via, area, what, device, ip)
    values (case when tg_op = 'INSERT' then new.member_id else coalesce(private.current_member_id(), new.member_id) end,
            case when tg_op = 'INSERT' then 'token_created' else 'token_revoked' end, 'app',
            nullif(array_to_string(new.scopes, ', '), ''), new.label,
            left(private.request_header('user-agent'), 300), split_part(private.request_header('x-forwarded-for'), ',', 1));
  end if;
  return null;
end $$;
create trigger log_token after insert or update of revoked_at on private.mcp_tokens for each row execute function private.log_token();

-- ---------- Screens the app opens ----------
-- Only the sensitive ones, and once per quarter hour per person and screen: the log stays readable.
create or replace function public.log_access(p_area text, p_what text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me record;
begin
  if p_area not in ('risques', 'cadeaux', 'trajets', 'immeuble', 'acces', 'journal') then
    raise exception 'unknown area %', p_area using errcode = '22023';
  end if;
  select m.id, m.role into me from public.members m where m.id = private.current_member_id();
  if me.id is null then return; end if;
  if exists (select 1 from private.access_log l where l.member_id = me.id and l.kind = 'view' and l.area = p_area
             and l.what is not distinct from left(p_what, 120) and l.at > now() - interval '15 minutes') then return; end if;
  insert into private.access_log (member_id, kind, via, area, what, device, ip)
  values (me.id, 'view', case when me.role = 'device' then 'kiosk' else 'app' end, p_area, left(p_what, 120),
          left(private.request_header('user-agent'), 300), split_part(private.request_header('x-forwarded-for'), ',', 1));
end $$;

-- ---------- Reading it: the adults ----------
create or replace function public.access_log(p_days int default 30)
returns table (id bigint, at timestamptz, member_id uuid, kind text, via text, area text, what text, device text, ip text, ok boolean)
language sql stable security definer set search_path = '' as $$
  select l.id, l.at, l.member_id, l.kind, l.via, l.area, l.what, l.device, l.ip, l.ok
  from private.access_log l
  where private.is_adult() and l.at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 400))
  order by l.at desc
  limit 2000
$$;

revoke execute on function public.log_access(text, text), public.access_log(int) from public, anon;
grant execute on function public.log_access(text, text), public.access_log(int) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.is_adult_2fa(), private.current_member_id(), private.random_token(),
  private.tz(), private.today(), private.gift_visible(uuid, uuid), private.adults_only_entity(text) to authenticated;
-- (the building's books, 20261220120000, may land before or after this one)
do $$ begin
  if to_regprocedure('private.books_entity(text)') is not null then
    grant execute on function private.books_entity(text) to authenticated;
  end if;
end $$;
