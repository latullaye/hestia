-- The encrypted backup (Réglages › Sécurité): a copy of everything leaves the server, so each one is in the access log,
-- every time (not once per quarter hour like a screen), and marked for a second look in the app.
create or replace function public.log_access(p_area text, p_what text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me record;
begin
  if p_area not in ('risques', 'cadeaux', 'trajets', 'immeuble', 'acces', 'journal', 'sauvegarde') then
    raise exception 'unknown area %', p_area using errcode = '22023';
  end if;
  select m.id, m.role into me from public.members m where m.id = private.current_member_id();
  if me.id is null then return; end if;
  if p_area <> 'sauvegarde' and exists (select 1 from private.access_log l where l.member_id = me.id and l.kind = 'view' and l.area = p_area
             and l.what is not distinct from left(p_what, 120) and l.at > now() - interval '15 minutes') then return; end if;
  insert into private.access_log (member_id, kind, via, area, what, device, ip)
  values (me.id, 'view', case when me.role = 'device' then 'kiosk' else 'app' end, p_area, left(p_what, 120),
          left(private.request_header('user-agent'), 300), split_part(private.request_header('x-forwarded-for'), ',', 1));
end $$;

revoke execute on function public.log_access(text, text) from public, anon;
grant execute on function public.log_access(text, text) to authenticated;
