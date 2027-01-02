-- Checks of the database rules, run by scripts/test-db.sh on a throwaway Postgres. Fictional family, nothing real.
\set ON_ERROR_STOP 1

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'parent1@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'parent2@example.com'),
  ('00000000-0000-0000-0000-0000000000a9', 'kiosk@example.com'),
  ('00000000-0000-0000-0000-0000000000ff', 'stranger@example.com');
insert into public.members (id, auth_user_id, name, role, needs_caregiver, updated_via) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Alex', 'adult', false, 'system'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a2', 'Sam', 'adult', false, 'system'),
  ('10000000-0000-0000-0000-000000000003', null, 'Bébé', 'child', true, 'system'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000a9', 'Kiosque', 'device', false, 'system');

-- ---------- Access: a stranger sees nothing, the family sees everything, anon has no rights ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ff', false);
do $$ begin
  assert (select count(*) from public.members) = 0, 'a stranger must not see the members';
  assert (select count(*) from public.shopping_lists) = 0, 'a stranger must not see the lists';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ begin
  assert (select count(*) from public.members) = 4, 'the family sees its members';
  assert (select count(*) from public.shopping_lists) = 5, 'the family sees the lists';
end $$;
reset role;
do $$ begin
  assert not has_table_privilege('anon', 'public.events', 'select'), 'anon must have no access to events';
  assert not has_table_privilege('anon', 'public.activity_log', 'select'), 'anon must have no access to the log';
  assert not has_table_privilege('authenticated', 'public.activity_log', 'insert'), 'the log is written by triggers only';
end $$;

-- ---------- Authors: an adult cannot write as someone else; the kiosk says who touched it ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.shopping_items (id, list_id, name, updated_by)
select '20000000-0000-0000-0000-000000000001', id, 'Œufs', '10000000-0000-0000-0000-000000000002'
from public.shopping_lists where name = 'Épicerie';
do $$ begin
  assert (select updated_by from public.shopping_items where id = '20000000-0000-0000-0000-000000000001')
    = '10000000-0000-0000-0000-000000000001', 'updated_by is forced to the signed-in adult';
  assert (select name_key from public.shopping_items where id = '20000000-0000-0000-0000-000000000001') = 'oeufs', 'name_key';
end $$;
-- Bought, from the kiosk, by Sam
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
update public.shopping_items set needed = false, purchased_at = now(), updated_by = '10000000-0000-0000-0000-000000000002'
where id = '20000000-0000-0000-0000-000000000001';
do $$
declare l record;
begin
  select * into l from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1;
  assert l.action = 'purchased', 'a check-off is logged as purchased, got ' || l.action;
  assert l.actor_id = '10000000-0000-0000-0000-000000000002', 'the kiosk passes who did it';
  assert l.via = 'kiosk', 'the kiosk is the source, got ' || l.via;
  assert l.label = 'Œufs', 'label';
  assert (select purchase_count from public.shopping_items where id = '20000000-0000-0000-0000-000000000001') = 1, 'purchase_count';
  assert (select count(*) from public.purchases where item = 'Œufs' and actor = 'Sam') = 1, 'purchases view';
end $$;
-- A replay of the same row writes nothing in the log
update public.shopping_items set needed = false where id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.activity_log where entity_type = 'shopping_items') = 2, 'no log line for a no-op';
end $$;
-- The cart: filled by a purchase (whoever makes it), emptied without a word in the journal, and by « à acheter »
do $$
declare lines int := (select count(*) from public.activity_log);
begin
  assert (select cart_at = purchased_at from public.shopping_items where id = '20000000-0000-0000-0000-000000000001'), 'bought: in the cart';
  update public.shopping_items set cart_at = null where id = '20000000-0000-0000-0000-000000000001';
  assert (select cart_at is null and purchase_count = 1 from public.shopping_items where id = '20000000-0000-0000-0000-000000000001'), 'cart emptied';
  assert (select count(*) from public.activity_log) = lines, 'emptying the cart is not news';
end $$;
-- The kiosk cannot change members or settings
do $$
declare n int;
begin
  update public.members set name = 'X' where role = 'adult';
  get diagnostics n = row_count;
  assert n = 0, 'the kiosk must not edit members';
end $$;

-- ---------- Approval flow ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.events (id, title, starts_at, ends_at, participant_ids, caregiver_ids, status, approver_ids)
values ('30000000-0000-0000-0000-000000000001', '5 à 7 collègues', now() + interval '2 days', now() + interval '2 days 2 hours',
  '{10000000-0000-0000-0000-000000000001}', '{10000000-0000-0000-0000-000000000002}', 'pending',
  '{10000000-0000-0000-0000-000000000002}');
do $$
declare e public.events; n public.notifications;
begin
  select * into e from public.events where id = '30000000-0000-0000-0000-000000000001';
  assert e.created_by = '10000000-0000-0000-0000-000000000001', 'created_by';
  assert e.gcal_dirty, 'a new event must go to Google';
  assert e.approval_requested_at is not null, 'approval_requested_at';
  select * into n from public.notifications where kind = 'approval_request';
  assert n.member_id = '10000000-0000-0000-0000-000000000002', 'the approver is notified';
  assert n.body like 'Alex : 5 à 7 collègues%', 'body: ' || n.body;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.event_comments (event_id, author_id, body)
values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'OK mais rentre avant 20 h');
update public.events set status = 'confirmed', approval_decided_by = '10000000-0000-0000-0000-000000000002', approval_note = 'Amuse-toi'
where id = '30000000-0000-0000-0000-000000000001';
do $$
declare n public.notifications;
begin
  assert (select action from public.activity_log where entity_type = 'events' order by id desc limit 1) = 'approved', 'logged as approved';
  select * into n from public.notifications where kind = 'approval_decision';
  assert n.member_id = '10000000-0000-0000-0000-000000000001', 'the asker is told';
  assert n.title like 'Approuvé%' and n.body like '%Sam : Amuse-toi', 'decision text: ' || n.body;
  assert (select count(*) from public.notifications where kind = 'comment' and member_id = '10000000-0000-0000-0000-000000000001') = 1, 'comment notification';
  assert (select approval_decided_at from public.events where id = '30000000-0000-0000-0000-000000000001') is not null, 'approval_decided_at';
end $$;
-- A change coming from Google does not bounce back to Google
reset role;
update public.events set gcal_dirty = false, updated_via = 'gcal' where id = '30000000-0000-0000-0000-000000000001';
update public.events set title = '5 à 7', updated_via = 'gcal' where id = '30000000-0000-0000-0000-000000000001';
do $$ begin
  assert not (select gcal_dirty from public.events where id = '30000000-0000-0000-0000-000000000001'), 'gcal changes are not pushed back';
end $$;
-- An app working from an old copy cannot undo the Google link
update public.events set gcal_event_id = 'g-1', updated_via = 'gcal' where id = '30000000-0000-0000-0000-000000000001';
update public.events set gcal_event_id = null, location = 'Bar', updated_via = 'app' where id = '30000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select gcal_event_id from public.events where id = '30000000-0000-0000-0000-000000000001') = 'g-1', 'the Google id is kept';
  assert (select gcal_dirty from public.events where id = '30000000-0000-0000-0000-000000000001'), 'and the change goes to Google';
end $$;

-- ---------- Chores ----------
do $$ begin
  assert private.chore_matches('{"type":"weekly","weekdays":[3]}', '2026-01-01', '2026-11-18'), 'Wednesday';
  assert not private.chore_matches('{"type":"weekly","weekdays":[3]}', '2026-01-01', '2026-11-19'), 'not Thursday';
  assert private.chore_matches('{"type":"weekly","weekdays":[1],"every":2}', '2026-11-02', '2026-11-16'), 'every other Monday';
  assert not private.chore_matches('{"type":"weekly","weekdays":[1],"every":2}', '2026-11-02', '2026-11-09'), 'skipped Monday';
  assert private.chore_matches('{"type":"monthly","nth":1,"weekday":6}', '2026-01-01', '2026-11-07'), 'first Saturday';
  assert private.chore_matches('{"type":"monthly","nth":-1,"weekday":6}', '2026-01-01', '2026-11-28'), 'last Saturday';
  assert private.chore_matches('{"type":"monthly","days":[-1]}', '2026-01-01', '2026-11-30'), 'last day';
  assert private.chore_matches('{"type":"yearly","months":[5]}', '2026-01-01', '2027-05-01'), 'in May';
  assert private.chore_until('{"type":"yearly","months":[5]}', '2027-05-01') = '2027-05-31', 'May window';
  assert private.chore_until('{"type":"weekly","weekdays":[6],"grace_days":1}', '2026-11-14') = '2026-11-15', 'weekend';
  assert private.chore_matches('{"type":"daily","every":2}', '2026-11-10', '2026-11-08'), 'every 2 days, before the anchor';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.chores (id, title, assignee_ids, schedule, time_of_day) values
  ('40000000-0000-0000-0000-000000000001', 'Litière', '{10000000-0000-0000-0000-000000000001}', '{"type":"daily"}', 'evening'),
  ('40000000-0000-0000-0000-000000000002', 'Salle de bain', '{10000000-0000-0000-0000-000000000001}', '{"type":"weekly","weekdays":[6],"grace_days":1}', 'anytime'),
  ('40000000-0000-0000-0000-000000000003', 'Cuisine', '{10000000-0000-0000-0000-000000000001,10000000-0000-0000-0000-000000000002}', '{"type":"daily"}', 'evening');
update public.chores set assignment = 'rotate' where id = '40000000-0000-0000-0000-000000000003';
do $$
declare n int; a uuid[]; b uuid[];
begin
  select count(*) into n from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000001' and deleted_at is null;
  assert n = 61, 'daily chore: 61 occurrences (today + 60), got ' || n;
  select count(*) into n from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000002' and deleted_at is null;
  assert n between 8 and 10, 'weekly chore: 8 to 10 occurrences, got ' || n;
  assert (select bool_and(due_until = due_date + 1) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000002'), 'weekend window';
  select assignee_ids into a from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000003' and deleted_at is null order by due_date limit 1;
  select assignee_ids into b from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000003' and deleted_at is null order by due_date offset 1 limit 1;
  assert cardinality(a) = 1 and cardinality(b) = 1 and a <> b, 'rotation alternates';
  assert (select count(*) from public.activity_log where entity_type = 'chore_occurrences') = 0, 'generated occurrences are not logged';
end $$;
-- Done, then the rule changes: what is done stays, the rest follows the rule
update public.chore_occurrences set status = 'done'
where chore_id = '40000000-0000-0000-0000-000000000001' and due_date = (now() at time zone 'America/Toronto')::date;
update public.chores set schedule = '{"type":"weekly","weekdays":[1,4]}' where id = '40000000-0000-0000-0000-000000000001';
do $$
declare o public.chore_occurrences; n int;
begin
  select * into o from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000001' and due_date = (now() at time zone 'America/Toronto')::date;
  assert o.status = 'done' and o.done_by = '10000000-0000-0000-0000-000000000001' and o.deleted_at is null, 'done stays done';
  assert (select action from public.activity_log where entity_type = 'chore_occurrences' order by id desc limit 1) = 'done', 'logged as done';
  select count(*) into n from public.chore_occurrences
    where chore_id = '40000000-0000-0000-0000-000000000001' and deleted_at is null and status = 'todo';
  assert n between 16 and 18, 'after the rule change: 16 to 18 left, got ' || n;
  assert (select bool_and(extract(isodow from due_date) in (1, 4)) from public.chore_occurrences
    where chore_id = '40000000-0000-0000-0000-000000000001' and deleted_at is null and status = 'todo'), 'only Mondays and Thursdays';
end $$;
-- Put off to another day: the turn keeps its day, stays open until the new one, and the nightly run leaves it there
update public.chore_occurrences set postponed_to = private.today() + 2, due_until = private.today() + 2
where chore_id = '40000000-0000-0000-0000-000000000003' and due_date = private.today();
-- Idempotent (the server's job: the app cannot call it)
reset role;
do $$ begin
  assert public.generate_chore_occurrences() = 0, 'a second run changes nothing';
  assert not has_function_privilege('authenticated', 'public.generate_chore_occurrences(uuid, int)', 'execute'), 'server only';
  assert (select postponed_to = private.today() + 2 and due_until = private.today() + 2 and status = 'todo' from public.chore_occurrences
    where chore_id = '40000000-0000-0000-0000-000000000003' and due_date = private.today()), 'put off: the nightly run keeps it';
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000003' and due_date = private.today()) = 1, 'and does not write its day again';
end $$;
-- Put off from a day gone by, then the rule renamed: it stays, under its new name
update public.chore_occurrences set due_date = private.today() - 1 where chore_id = '40000000-0000-0000-0000-000000000003' and postponed_to is not null;
update public.chores set title = 'Ranger la cuisine' where id = '40000000-0000-0000-0000-000000000003';
do $$ begin
  assert (select deleted_at is null and title = 'Ranger la cuisine' and postponed_to = private.today() + 2 from public.chore_occurrences
    where chore_id = '40000000-0000-0000-0000-000000000003' and due_date = private.today() - 1), 'put off: kept when the rule changes';
end $$;
update public.chores set title = 'Cuisine' where id = '40000000-0000-0000-0000-000000000003';
delete from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000003' and due_date = private.today() - 1;
set role authenticated;
-- A one-off task given by Sam to Alex
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.chore_occurrences (title, due_date, assignee_ids)
values ('Appeler le plombier', (now() at time zone 'America/Toronto')::date, '{10000000-0000-0000-0000-000000000001}');
do $$ begin
  assert (select count(*) from public.notifications where kind = 'task_assigned' and member_id = '10000000-0000-0000-0000-000000000001') = 1, 'task notification';
end $$;

-- ---------- Claude connector tokens ----------
do $$
declare t text;
begin
  t := public.create_mcp_token('test');
  assert t like 'hst_%' and length(t) = 68, 'token format';
  assert (select count(*) from public.list_mcp_tokens()) = 1, 'listed';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  perform public.create_mcp_token('kiosk');
  assert false, 'the kiosk must not create tokens';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------- Two factors; tokens by domain and with an end date (20261220100000) ----------
-- Sam enrolls an authenticator app: with the password alone, Sam is a stranger; with both factors, family again
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-0000000000a2', 'verified');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select set_config('request.jwt.claims', '{"aal": "aal1"}', false);
do $$ begin
  assert (select count(*) from public.members) = 0, 'an enrolled account with the password alone sees nothing';
  assert not private.is_adult() and private.current_member_id() is null, 'and is nobody';
  perform public.create_mcp_token('sans second facteur');
  assert false, 'nor makes tokens';
exception when insufficient_privilege then null;
end $$;
select set_config('request.jwt.claims', '{"aal": "aal2"}', false);
do $$
declare t text;
begin
  assert (select count(*) from public.members) = 4, 'with both factors, the family again';
  assert private.is_adult_2fa(), 'and the building''s books open';
  t := public.create_mcp_token('immeuble', array['immeuble'], 30);
  assert (select scopes = array['immeuble'] and expires_at > now() + interval '29 days' from public.list_mcp_tokens() where label = 'immeuble'), 'domain and end date kept';
end $$;
reset role;
-- Alex, not enrolled: unchanged with the password alone, but the building's books want two factors
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('request.jwt.claims', '{"aal": "aal1"}', false);
do $$
declare t text;
begin
  assert private.is_adult() and not private.is_adult_2fa(), 'not enrolled: an adult, not for the books';
  t := public.create_mcp_token('courant', array['risques'], null);
  assert (select scopes = array['risques'] and expires_at is null from public.list_mcp_tokens() where label = 'courant'), 'a token with risks, no end';
  begin
    perform public.create_mcp_token('immeuble', array['immeuble'], null);
    assert false, 'the building through Claude needs a session with two factors';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_mcp_token('inconnu', array['banque'], null);
    assert false, 'an unknown domain is refused';
  exception when check_violation then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select scopes = '{}' from private.mcp_tokens where label = 'test'), 'a new token has no sensitive domain unless asked';
end $$;
-- An expired token is no longer listed
update private.mcp_tokens set expires_at = now() - interval '1 minute' where label = 'courant';
set role authenticated;
do $$ begin
  assert not exists (select 1 from public.list_mcp_tokens() where label = 'courant'), 'an expired token is not listed';
end $$;
reset role;
delete from auth.mfa_factors;
select set_config('request.jwt.claims', '', false);

-- ---------- Dishes: what they are served as ----------
begin;
insert into public.dishes (name, courses, source) values ('Crêpes', '{breakfast,dessert}', 'Carnet de famille');
do $$ begin
  assert (select courses from public.dishes where name = 'Crêpes') = '{breakfast,dessert}', 'several courses are kept';
  begin
    insert into public.dishes (name, courses) values ('Mystère', '{brunch}');
    assert false, 'an unknown course must be refused';
  exception when check_violation then null;
  end;
end $$;
rollback;

-- ---------- Dates as people say them ----------
do $$ begin
  assert private.day_fr('2026-11-20') = 'ven. 20 nov.', private.day_fr('2026-11-20');
  assert private.time_fr('19:00') = '19 h' and private.time_fr('07:05') = '7 h 05', private.time_fr('07:05');
end $$;

-- ---------- Away: the chores of a stay's days are passed, and come back when it is cancelled ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.chores (id, title, assignee_ids, schedule) values
  ('40000000-0000-0000-0000-000000000009', 'Plantes', '{10000000-0000-0000-0000-000000000002}', '{"type":"daily"}');
insert into public.stays (id, place, start_date, end_date) values
  ('70000000-0000-0000-0000-000000000001', 'Chez Mamie', private.today() + 2, private.today() + 4);
do $$
declare o record;
begin
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and status = 'skipped'
    and stay_id = '70000000-0000-0000-0000-000000000001') = 3, 'three days away, three chores passed';
  select * into o from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and due_date = private.today() + 1;
  assert o.status = 'todo', 'the day before stays to do';
end $$;
update public.stays set end_date = private.today() + 3 where id = '70000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select status from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and due_date = private.today() + 4) = 'todo', 'a shorter stay gives the day back';
end $$;
update public.stays set member_ids = '{10000000-0000-0000-0000-000000000001}' where id = '70000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and status = 'skipped') = 0, 'Sam stays home: Sam''s chores stay';
end $$;
update public.stays set member_ids = '{}', deleted_at = now() where id = '70000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and status = 'skipped') = 0, 'a cancelled stay passes nothing';
end $$;

-- ---------- A stay only planned passes nothing; the other adult is told ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.stays (id, place, start_date, end_date, status, note) values
  ('70000000-0000-0000-0000-000000000002', 'Chez Mamie', private.today() + 2, private.today() + 3, 'planned', 'sa fête');
do $$ begin
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and status = 'skipped') = 0, 'planned: nothing passed';
end $$;
update public.stays set status = 'confirmed' where id = '70000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select count(*) from public.chore_occurrences where chore_id = '40000000-0000-0000-0000-000000000009' and status = 'skipped') = 2, 'confirmed: two days passed';
end $$;
update public.stays set deleted_at = now() where id = '70000000-0000-0000-0000-000000000002';
reset role;
do $$ begin
  assert (select count(*) from public.notifications where kind = 'stay' and member_id = '10000000-0000-0000-0000-000000000001'
    and data ->> 'stay_id' = '70000000-0000-0000-0000-000000000002') = 3, 'Alex told: proposed, confirmed, cancelled';
  assert (select count(*) from public.notifications where kind = 'stay' and member_id = '10000000-0000-0000-0000-000000000002') = 0, 'the author is not told';
  assert exists (select 1 from public.notifications where kind = 'stay' and title = 'Sam propose : Chez Mamie' and body like '% · à confirmer · sa fête'), 'proposal text';
end $$;

-- ---------- A stay is mirrored by an all-day event for Google; Google's changes come back to the stay ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.stays (id, place, start_date, end_date, status, note, transport, carshare) values
  ('70000000-0000-0000-0000-000000000003', 'Lac-Joli', private.today() + 10, private.today() + 12, 'planned', 'une fête', 'car', true);
reset role;
do $$
declare e public.events;
begin
  select * into e from public.events where stay_id = '70000000-0000-0000-0000-000000000003';
  assert e.title = 'À Lac-Joli · une fête (à confirmer)', 'title: ' || e.title;
  assert e.all_day and e.start_date = private.today() + 10 and e.end_date = private.today() + 12, 'dates';
  assert e.description = 'En voiture · Communauto à réserver', 'description: ' || coalesce(e.description, '');
  assert e.gcal_dirty and e.kind = 'travel' and e.status = 'confirmed', 'to be sent to Google, without an approval';
  assert (select count(*) from public.activity_log where entity_type = 'events' and entity_id = e.id::text) = 0, 'not logged twice';
end $$;
update public.stays set status = 'confirmed', start_date = private.today() + 11 where id = '70000000-0000-0000-0000-000000000003';
do $$ begin
  assert (select title from public.events where stay_id = '70000000-0000-0000-0000-000000000003') = 'À Lac-Joli · une fête', 'confirmed: no mark';
  assert (select start_date from public.events where stay_id = '70000000-0000-0000-0000-000000000003') = private.today() + 11, 'moved';
end $$;
-- Moved in Google, then deleted in Google
update public.events set start_date = private.today() + 14, end_date = private.today() + 15, updated_via = 'gcal'
where stay_id = '70000000-0000-0000-0000-000000000003';
do $$ begin
  assert (select (start_date, end_date) = (private.today() + 14, private.today() + 15) from public.stays where id = '70000000-0000-0000-0000-000000000003'), 'the stay follows Google';
end $$;
update public.events set deleted_at = now(), updated_via = 'gcal' where stay_id = '70000000-0000-0000-0000-000000000003';
do $$ begin
  assert (select deleted_at is not null from public.stays where id = '70000000-0000-0000-0000-000000000003'), 'deleted in Google: the stay is cancelled';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);

-- ---------- On the way home: the others are told, again when the time moves by 5 minutes or more ----------
insert into public.arrivals (id, member_id, from_label, left_at, eta, notify_ids) values
  ('71000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'du bureau', now(), now() + interval '30 minutes',
   '{10000000-0000-0000-0000-000000000001,10000000-0000-0000-0000-000000000002}');
do $$ begin
  assert (select member_id from public.arrivals where id = '71000000-0000-0000-0000-000000000001') = '10000000-0000-0000-0000-000000000002', 'who comes is who writes';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where kind = 'arrival') = 1, 'one person told (not the one coming)';
  assert (select body from public.notifications where kind = 'arrival') like 'Part du bureau · arrivée vers %', 'body: ' || (select body from public.notifications where kind = 'arrival');
  assert (select send_after > now() + interval '40 seconds' from public.notifications where kind = 'arrival'), 'the news waits 45 seconds';
  assert (select url from public.notifications where kind = 'arrival') = '#/trip/71000000-0000-0000-0000-000000000001', 'opens the trip';
end $$;
-- Adjusting while it waits: still one notification, with the last time
update public.arrivals set eta = eta + interval '2 minutes' where id = '71000000-0000-0000-0000-000000000001';
update public.arrivals set eta = eta + interval '10 minutes' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.notifications where kind = 'arrival') = 1, 'adjustments are told once';
  assert (select (data ->> 'eta')::timestamptz from public.notifications where kind = 'arrival')
    = (select eta from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'with the final time';
end $$;
-- Sent (as if 45 seconds went by); then a later time is new news, compared with what was told
update public.notifications set send_after = now() - interval '1 second' where kind = 'arrival';
update public.arrivals set eta = eta + interval '10 minutes' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.notifications where kind = 'arrival') = 2, 'a real change is told';
  assert (select title from public.notifications where kind = 'arrival' and send_after > now()) like '% plus tard', 'later';
  assert (select body from public.notifications where kind = 'arrival' and send_after > now()) like 'Nouvelle heure : % (au lieu de %)%', 'new time and old one: ' || (select body from public.notifications where kind = 'arrival' and send_after > now());
end $$;
-- Back to the time they know before it went out: nothing to say
update public.arrivals set eta = eta - interval '10 minutes' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.notifications where kind = 'arrival') = 1, 'nothing new: the pending news is dropped';
end $$;
update public.arrivals set note = 'Je passe chercher les pizzas' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select title from public.notifications where kind = 'arrival' and send_after > now()) like '% a laissé un mot', 'a word alone';
  assert (select body from public.notifications where kind = 'arrival' and send_after > now()) like '« Je passe chercher les pizzas »%', 'the word';
end $$;

-- ---------- Where someone on the way home is: during the trip only, by them only; home ends the trip ----------
update public.settings set value = value || '{"home": {"lat": 45.5, "lng": -73.6}}' where id = 'household';
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
do $$ begin
  assert public.share_location(45.6, -73.6, 10) = 'ok', 'on a trip: kept';
  assert (select lat from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001') = 45.6, 'the family sees it';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ begin
  assert public.share_location(45.7, -73.6, 10) = 'no_trip', 'no trip: nothing kept';
  begin
    update public.arrival_locations set lat = 1 where id = '71000000-0000-0000-0000-000000000001';
    assert (select lat from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001') = 45.6, 'nobody writes it directly';
  exception when insufficient_privilege then null;
  end;
end $$;
create temp table k as select public.create_location_key() as tok;
reset role;
do $$ begin
  assert private.location_key_member((select tok from k)) = '10000000-0000-0000-0000-000000000001', 'the key says whose it is';
  assert private.location_key_member('hsl_nope') is null, 'an unknown key is nobody';
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.8, -73.6, 5, now() - interval '5 minutes', 'owntracks') = 'ok', 'late point';
  assert (select lat from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001') = 45.6, 'an older point does not replace a newer one';
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.8, -73.6, 5, now() - interval '20 minutes', 'owntracks') = 'old', 'stale point';
  -- At the door, just after saying "je rentre": not home yet
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.5005, -73.6, 5, now(), 'owntracks') = 'ok', 'not in the first minutes';
end $$;
-- For the stats: the time first announced is kept; nearing home by 200 m from where the trip started is the real
-- departure, and a departure once known stays (the app may send the row without it)
do $$ begin
  assert (select first_eta is not null and first_eta <> eta from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'the first time is kept';
  assert (select departed_at is not null from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'left: 200 m nearer home';
  assert (select start_home_m > 10000 from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001'), 'the start, as a distance';
end $$;
update public.arrivals set departed_at = null, first_eta = null where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select departed_at is not null and first_eta is not null from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'kept by the server';
end $$;
-- A departure given by hand replaces the one found (20261204100000)
update public.arrivals set departed_at = now() - interval '7 minutes' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select abs(extract(epoch from departed_at - (now() - interval '7 minutes'))) < 1 from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'corrected by hand';
end $$;
-- The sharing switch is the trip's: off, the point is wiped and OwnTracks' points are not kept (no news for it)
create temp table n0 as select count(*) as c from public.notifications where kind = 'arrival';
update public.arrivals set share_location = false where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select lat is null and deleted_at is not null and start_home_m is null from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001'), 'off: the point is wiped';
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.8, -73.6, 5, now(), 'owntracks') = 'off', 'off: not kept';
  assert (select lat is null from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001'), 'still nothing kept';
  assert (select count(*) from public.notifications where kind = 'arrival') = (select c from n0), 'the switch tells nobody';
end $$;
update public.arrivals set share_location = true where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.8, -73.6, 5, now(), 'owntracks') = 'ok', 'on again: kept';
end $$;
update public.arrivals set left_at = now() - interval '20 minutes', updated_via = 'system' where id = '71000000-0000-0000-0000-000000000001';
do $$ begin
  assert private.record_location('10000000-0000-0000-0000-000000000002', 45.5005, -73.6, 5, now(), 'owntracks') = 'home', 'home';
  assert (select arrived_at is not null from public.arrivals where id = '71000000-0000-0000-0000-000000000001'), 'the trip ends by itself';
  assert (select lat is null and deleted_at is not null from public.arrival_locations where id = '71000000-0000-0000-0000-000000000001'), 'and the point is wiped';
  assert (select count(*) from public.notifications where kind = 'arrival' and send_after > now()) = 0, 'news not sent is dropped';
end $$;

-- ---------- Notifications due later: not pushed at once, sent by the 15-second job ----------
do $$ begin
  perform private.push_due(); -- (no functions address in tests: it only must not fail)
end $$;

-- ---------- Gifts: hidden from the person they are for, unless they wrote it; the kiosk sees none ----------
insert into public.gift_people (id, name, member_id, updated_via) values
  ('60000000-0000-0000-0000-000000000001', 'Sam', '10000000-0000-0000-0000-000000000002', 'system'),
  ('60000000-0000-0000-0000-000000000002', 'Mamie', null, 'system');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.gifts (id, person_id, title, occasion, year, created_by) values
  ('61000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'Surprise pour Sam', 'christmas', 2026, '10000000-0000-0000-0000-000000000002'),
  ('61000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000002', 'Écharpe', null, null, null);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.gifts (id, person_id, title) values ('61000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000001', 'Envie de Sam');
do $$ begin
  assert (select count(*) from public.gifts) = 2, 'Sam sees the idea for Mamie and their own wish, not the surprise';
  assert not exists (select 1 from public.gifts where id = '61000000-0000-0000-0000-000000000001'), 'the surprise is hidden from Sam';
  update public.gifts set title = 'Gâché' where id = '61000000-0000-0000-0000-000000000001';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ begin
  assert (select count(*) from public.gifts) = 3, 'Alex sees everything about Sam and Mamie';
  assert (select created_by from public.gifts where id = '61000000-0000-0000-0000-000000000001') = '10000000-0000-0000-0000-000000000001', 'created_by cannot be forged';
  assert (select title from public.gifts where id = '61000000-0000-0000-0000-000000000001') = 'Surprise pour Sam', 'Sam could not change a hidden present';
end $$;
update public.gifts set bought_at = now() where id = '61000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select bought_by from public.gifts where id = '61000000-0000-0000-0000-000000000002') = '10000000-0000-0000-0000-000000000001', 'bought_by';
  update public.gifts set kind = 'stocking' where id = '61000000-0000-0000-0000-000000000001';
  begin
    update public.gifts set kind = 'sack' where id = '61000000-0000-0000-0000-000000000001';
    assert false, 'an unknown kind of present must be refused';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  assert (select count(*) from public.gifts) = 0 and (select count(*) from public.gift_people) = 0, 'the kiosk sees no gifts';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.activity_log where entity_type in ('gifts', 'gift_people')) = 0, 'gifts never reach the shared log';
end $$;

-- ---------- Notification preferences: personal, kept out of the journal, always an object ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
update public.members set notify_prefs = '{"off": ["digest"], "quiet": {"from": "22:00", "to": "07:00"}}' where id = '10000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  update public.members set notify_prefs = '{}' where id = '10000000-0000-0000-0000-000000000001';
  assert (select notify_prefs ->> 'off' from public.members where id = '10000000-0000-0000-0000-000000000001') = '["digest"]', 'the kiosk cannot change them';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.activity_log where entity_type = 'members' and data ? 'notify_prefs') = 0, 'preferences stay out of the journal';
  begin
    update public.members set notify_prefs = '[]' where id = '10000000-0000-0000-0000-000000000001';
    assert false, 'preferences must be an object';
  exception when check_violation then null;
  end;
end $$;

-- ---------- The TV poster's clock (20261123100000): a pg_cron job only, absent from this test database ----------
do $$ declare n int; begin
  if to_regclass('cron.job') is null then return; end if;
  execute $q$select count(*) from cron.job where jobname = 'hestia-poster'$q$ into n;
  assert n = 1, 'with pg_cron, the poster is asked for every 30 minutes';
end $$;

-- ---------- The family's risks (20261201100000): adults only, the journal too; codes, done_at, archive guard ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.risks (id, title, subcategory_id, p_gross, i_gross)
  select '90000000-0000-0000-0000-000000000001', 'Panne prolongée en hiver', id, 3, 4 from public.risk_subcategories where key = 'soc.energie';
insert into public.risks (id, title, subcategory_id, p_gross, i_gross)
  select '90000000-0000-0000-0000-000000000002', 'Dégât d''eau', id, 2, 3 from public.risk_subcategories where key = 'phy.sinistres';
insert into public.risk_mitigations (id, title, status, is_reserve) values ('91000000-0000-0000-0000-000000000001', 'Trousse de 10 jours', 'a_faire', true);
insert into public.risk_mitigation_effects (mitigation_id, risk_id, delta_i) values ('91000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', -1);
insert into public.risk_links (risk_a_id, risk_b_id, kind, strength) values ('90000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000002', 'contagion', 2);
do $$ begin
  assert (select array_agg(code order by code) from public.risks) = '{1,2}', 'codes follow each other';
  assert (select code from public.risk_mitigations) = 1, 'measures too';
  assert (select count(*) from public.risk_families) = 8 and (select count(*) from public.risk_subcategories) = 19, 'the taxonomy is there';
  assert (select count(*) from public.activity_log where entity_type = 'risks') = 2, 'adults see the journal of their risks';
  begin
    insert into public.risk_links (risk_a_id, risk_b_id, kind, strength) values ('90000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000001', 'contagion', 1);
    assert false, 'a contagion is one line per pair, whatever the order';
  exception when unique_violation then null;
  end;
  begin
    update public.risk_subcategories set archived = true where key = 'soc.energie';
    assert false, 'a sub-category with active risks stays';
  exception when check_violation then null;
  end;
end $$;
-- A code another phone already took: the next free one (rolled back: the tool tests count on R3 being free)
begin;
insert into public.risks (title, subcategory_id, p_gross, i_gross, code) select 'Même code', id, 1, 1, 2 from public.risk_subcategories where key = 'num.fraude';
do $$ begin
  assert (select code from public.risks where title = 'Même code') = 3, 'a code already taken: the next free one';
end $$;
rollback;
-- An effect or a link taken away: the journal keeps what it was between (20261223200000; rolled back, the tool tests use them)
begin;
update public.risk_mitigation_effects set deleted_at = now();
update public.risk_links set deleted_at = now();
do $$ begin
  assert (select data #>> '{mitigation_id,0}' = '91000000-0000-0000-0000-000000000001' and data #>> '{risk_id,0}' = '90000000-0000-0000-0000-000000000001'
    from public.activity_log where entity_type = 'risk_mitigation_effects' and action = 'delete'), 'the measure and the risk of an effect';
  assert (select data #>> '{risk_a_id,0}' = '90000000-0000-0000-0000-000000000001' and data #>> '{risk_b_id,0}' = '90000000-0000-0000-0000-000000000002'
    from public.activity_log where entity_type = 'risk_links' and action = 'delete'), 'the two risks of a link';
end $$;
rollback;
update public.risk_mitigations set status = 'en_place' where id = '91000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select done_at is not null from public.risk_mitigations where id = '91000000-0000-0000-0000-000000000001'), 'in place since';
end $$;
update public.risk_mitigations set status = 'en_cours' where id = '91000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select done_at is null from public.risk_mitigations where id = '91000000-0000-0000-0000-000000000001'), 'no longer in place';
end $$;
-- The kiosk: nothing to read, nothing to write, not even in the journal
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  assert (select count(*) from public.risks) = 0 and (select count(*) from public.risk_mitigations) = 0 and (select count(*) from public.risk_families) = 0
    and (select count(*) from public.risk_links) = 0 and (select count(*) from public.preparedness_items) = 0, 'the kiosk reads no risk';
  assert (select count(*) from public.activity_log where private.adults_only_entity(entity_type)) = 0, 'nor their journal';
  assert (select count(*) from public.activity_log) > 0, 'the rest of the journal stays';
  begin
    insert into public.risks (title, subcategory_id, p_gross, i_gross) select 'x', id, 1, 1 from public.risk_subcategories;
    assert (select count(*) from public.risks) = 0, 'nothing written';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.risks set p_gross = 5;
    insert into public.preparedness_items (name) values ('x');
    assert false, 'the kiosk writes no kit';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- A risk's own loss range (20261216100000): both or neither, low below high ----------
update public.risks set loss_low = 25000, loss_high = 150000 where id = '90000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select loss_high from public.risks where id = '90000000-0000-0000-0000-000000000001') = 150000, 'a range is kept';
  begin
    update public.risks set loss_low = 200000 where id = '90000000-0000-0000-0000-000000000001';
    assert false, 'the low end stays below the high end';
  exception when check_violation then null;
  end;
  begin
    update public.risks set loss_high = null where id = '90000000-0000-0000-0000-000000000001';
    assert false, 'both ends or neither';
  exception when check_violation then null;
  end;
end $$;
update public.risks set loss_low = null, loss_high = null where id = '90000000-0000-0000-0000-000000000001';

-- ---------- The assumptions of the dollars (20261216120000): written, the same as DEFAULT_MODEL ----------
do $$ begin
  assert (select (value->>'draws')::int from public.settings where id = 'risk_model') = 100000, 'the risk model is stored';
  assert (select value->'p5'->>4 from public.settings where id = 'risk_model') = '0.7', 'its probabilities are those of the engine (recalibrated)';
end $$;

-- ---------- A risk's nature and own probability (20261216130000) ----------
do $$ begin
  assert (select nature from public.risks where id = '90000000-0000-0000-0000-000000000001') = 'evenement', 'a risk is an event by default';
  update public.risks set nature = 'condition', p_override = 0.1 where id = '90000000-0000-0000-0000-000000000001';
  begin
    update public.risks set nature = 'autre' where id = '90000000-0000-0000-0000-000000000001';
    assert false, 'three natures only';
  exception when check_violation then null;
  end;
  begin
    update public.risks set p_override = 1 where id = '90000000-0000-0000-0000-000000000001';
    assert false, 'a probability stays below 1';
  exception when check_violation then null;
  end;
  update public.risks set nature = 'evenement', p_override = null where id = '90000000-0000-0000-0000-000000000001';
end $$;

-- ---------- Films and series (20261219100000): the family's, seen once with its day, the server's refresh unlogged ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
insert into public.watch_items (id, kind, tmdb_id, title, year, proposed_by) values
  ('70000000-0000-0000-0000-000000000001', 'movie', 438631, '  Dune  ', 2021, '10000000-0000-0000-0000-000000000002'),
  ('70000000-0000-0000-0000-000000000002', 'tv', 1399, 'Une série', 2011, null);
do $$ begin
  assert (select title from public.watch_items where id = '70000000-0000-0000-0000-000000000001') = 'Dune', 'the title is trimmed';
  assert (select status from public.watch_items where id = '70000000-0000-0000-0000-000000000001') = 'a_voir', 'an idea is to watch';
  begin
    insert into public.watch_items (kind, tmdb_id, title) values ('movie', 438631, 'Dune encore');
    assert false, 'the same film twice is refused';
  exception when unique_violation then null;
  end;
  begin
    insert into public.watch_items (kind, title) values ('livre', 'Un livre');
    assert false, 'films and series only';
  exception when check_violation then null;
  end;
  update public.watch_items set status = 'vu' where id = '70000000-0000-0000-0000-000000000001';
  assert (select watched_on from public.watch_items where id = '70000000-0000-0000-0000-000000000001') = private.today(), 'seen today';
  update public.watch_items set status = 'a_voir' where id = '70000000-0000-0000-0000-000000000001';
  assert (select watched_on from public.watch_items where id = '70000000-0000-0000-0000-000000000001') is null, 'seen no more: no day';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  assert (select count(*) from public.watch_items) = 2, 'the kiosk sees the list';
  update public.watch_items set downloaded_at = now() where id = '70000000-0000-0000-0000-000000000001';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false); -- the server, as the watch function writes
insert into public.watch_seasons (item_id, number, name, episode_count, updated_via) values
  ('70000000-0000-0000-0000-000000000002', 1, 'Saison 1', 10, 'system'), ('70000000-0000-0000-0000-000000000002', 2, 'Saison 2', 10, 'system');
update public.watch_items set overview = 'Résumé', services = '{crave}', checked_at = now(), updated_via = 'system' where id = '70000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    insert into public.watch_seasons (item_id, number, updated_via) values ('70000000-0000-0000-0000-000000000002', 1, 'system');
    assert false, 'a season once per series';
  exception when unique_violation then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'watch_items' and action = 'create') = 2, 'ideas are in the journal';
  assert (select via from public.activity_log where entity_type = 'watch_items' and data ? 'downloaded_at' order by id desc limit 1) = 'kiosk', 'the kiosk says where';
  assert not exists (select 1 from public.activity_log where entity_type = 'watch_items' and action = 'update' and data ? 'overview'), 'the server''s refresh is not logged';
  assert not exists (select 1 from public.activity_log where entity_type = 'watch_seasons'), 'nor the seasons it writes';
  assert (select array_agg(tgname::text order by tgname) from pg_trigger where tgrelid = 'public.watch_items'::regclass and tgname like 'z_enrich%') = '{z_enrich,z_enrich_changed}'
    and (select pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.watch_items'::regclass and tgname = 'z_enrich') ilike '%AFTER INSERT ON%'
    and (select pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.watch_items'::regclass and tgname = 'z_enrich_changed') ilike '%tmdb_id IS DISTINCT FROM%', 'a note on a film does not ask TMDB again (20261223200000)';
end $$;

-- ---------- A season to come marked to watch; a Letterboxd account (20261219180000) ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ begin
  update public.watch_seasons set wanted_at = now() where item_id = '70000000-0000-0000-0000-000000000002' and number = 2;
  assert (select via from public.activity_log where entity_type = 'watch_seasons' and data ? 'wanted_at' order by id desc limit 1) = 'app', 'a season marked to watch is the family''s act';
  update public.members set letterboxd_user = 'alex_films' where id = '10000000-0000-0000-0000-000000000001';
  begin
    update public.members set letterboxd_user = 'pas un nom' where id = '10000000-0000-0000-0000-000000000001';
    assert false, 'a Letterboxd user name has no spaces';
  exception when check_violation then null;
  end;
  update public.members set letterboxd_user = null where id = '10000000-0000-0000-0000-000000000001';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------- The building's books (20261220120000): adults with two factors, entries checked by the database ----------
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-0000000000a2', 'verified');
set role authenticated;
-- Alex, an adult without a second factor: the books stay shut
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('request.jwt.claims', '{"aal": "aal1"}', false);
do $$ begin
  insert into public.buildings (id, name) values ('b0000000-0000-0000-0000-000000000001', 'Immeuble fictif');
  assert false, 'the books need two factors';
exception when insufficient_privilege then null;
end $$;
-- Sam, with both factors
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
select set_config('request.jwt.claims', '{"aal": "aal2"}', false);
insert into public.buildings (id, name) values ('b0000000-0000-0000-0000-000000000001', 'Immeuble fictif'), ('b0000000-0000-0000-0000-000000000002', 'Autre immeuble');
insert into public.building_units (id, building_id, code, owner_occupied) values
  ('b1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'A', false),
  ('b1000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'B', true),
  ('b1000000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000002', 'Z', false);
insert into public.ledger_accounts (id, code, name, kind, allocatable) values
  ('b2000000-0000-0000-0000-000000001110', '1110', 'Encaisse', 'actif', false),
  ('b2000000-0000-0000-0000-000000004100', '4100', 'Loyers', 'revenu', true),
  ('b2000000-0000-0000-0000-000000005400', '5400', 'Entretien', 'depense', true);
-- A repair of 100,01 $ paid from the bank, split 50/50 (the odd cent to the first unit)
insert into public.journal_entries (id, building_id, entry_date, description, lines) values
  ('b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '2025-06-10', 'Réparation', '[
    {"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 100.01, "credit": 0, "allocation": [
      {"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 50, "amount": 50.01},
      {"unit_id": "b1000000-0000-0000-0000-000000000002", "percent": 50, "amount": 50.00}]},
    {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 100.01}]');
do $$
declare
  ok_lines constant jsonb := '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "amount": 10}]},
                                {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]';
  bad jsonb[] := array[
    -- unbalanced
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "amount": 10}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 9.99}]',
    -- an expense without its allocation
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0}, {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]',
    -- the bank account allocated
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "amount": 10}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "amount": 10}]}]',
    -- amounts that do not make the line
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "amount": 9}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]',
    -- percents that do not make 100
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 90, "amount": 10}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]',
    -- a unit of another building
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000009", "percent": 100, "amount": 10}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]',
    -- a negative share, which would make the deductible part larger than the line (20261220170000)
    '[{"account_id": "b2000000-0000-0000-0000-000000005400", "debit": 10, "credit": 0, "allocation": [{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 50, "amount": 20}, {"unit_id": "b1000000-0000-0000-0000-000000000002", "percent": 50, "amount": -10}]},
      {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10}]',
    -- a line both debit and credit; fractions of a cent; one line only
    '[{"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 5, "credit": 5}, {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 0}]',
    '[{"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 10.005, "credit": 0}, {"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 10.005}]',
    '[{"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 0, "credit": 0}]'];
  b jsonb; n int := 0;
begin
  insert into public.journal_entries (building_id, entry_date, description, lines) values ('b0000000-0000-0000-0000-000000000001', '2026-01-05', 'Correcte', ok_lines);
  foreach b in array bad loop
    n := n + 1;
    begin
      insert into public.journal_entries (building_id, entry_date, description, lines) values ('b0000000-0000-0000-0000-000000000001', '2026-01-05', 'Refusée', b);
      assert false, format('bad entry %s must be refused', n);
    exception when check_violation then null;
    end;
  end loop;
end $$;
-- What is allocated to the unit where the family lives is not deductible; the views follow the rights of the table
do $$ begin
  assert (select sum(amount) from public.ledger_allocations a join public.building_units u on u.id = a.unit_id
          where a.entry_id = 'b3000000-0000-0000-0000-000000000001' and not u.owner_occupied) = 50.01, 'deductible part';
  assert (select sum(debit) - sum(credit) from public.ledger_lines where entry_id = 'b3000000-0000-0000-0000-000000000001') = 0, 'lines balance';
  assert (select via from public.activity_log where entity_type = 'journal_entries' order by id desc limit 1) = 'app', 'entries are in the journal';
end $$;
-- Nothing in the books is deleted for good, not even through the API (20261220170000)
do $$ begin
  delete from public.journal_entries where id = 'b3000000-0000-0000-0000-000000000001';
  assert false, 'no hard delete in the books';
exception when insufficient_privilege then null;
end $$;
-- Nor anywhere else (20261223160000): only a device's own notification address can be erased
do $$ begin
  assert (select array_agg(c.relname::text) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
          and (has_table_privilege('authenticated', c.oid, 'DELETE') or has_table_privilege('anon', c.oid, 'DELETE'))) = array['push_subscriptions'], 'no hard delete on any table';
  assert not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and (has_table_privilege('authenticated', c.oid, 'TRUNCATE') or has_table_privilege('anon', c.oid, 'TRUNCATE'))), 'nor emptied at once';
end $$;
-- The takeover of the former app (20261220160000): its writes say so, its figures stay beside the building
update public.journal_entries set updated_via = 'import', note = 'Repris' where id = 'b3000000-0000-0000-0000-000000000001';
update public.buildings set reference_figures = '{"brique": {"controls": [{"year": 2025, "revenue": 0, "expenses": 100.01}]}}' where id = 'b0000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select via from public.activity_log where entity_type = 'journal_entries' order by id desc limit 1) = 'import', 'an import says so in the journal';
  assert (select (reference_figures #>> '{brique,controls,0,expenses}')::numeric from public.buildings where id = 'b0000000-0000-0000-0000-000000000001') = 100.01, 'figures kept';
  begin
    update public.buildings set reference_figures = '[1, 2]' where id = 'b0000000-0000-0000-0000-000000000001';
    assert false, 'reference figures are an object, by source';
  exception when check_violation then null;
  end;
end $$;
-- The bank (20261220190000): a statement imported twice adds nothing; its lines point at their entry
insert into public.bank_accounts (id, building_id, code, label, ledger_account_id) values
  ('b5000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'EOP', 'Compte courant', 'b2000000-0000-0000-0000-000000001110');
insert into public.bank_transactions (bank_account_id, posted_on, seq, description, amount, entry_id) values
  ('b5000000-0000-0000-0000-000000000001', '2025-06-10', 3, 'Réparation', -100.01, 'b3000000-0000-0000-0000-000000000001');
insert into public.bank_rules (building_id, name, pattern, template) values
  ('b0000000-0000-0000-0000-000000000001', 'Quincaillerie', 'QUINC', '{"account": "5400", "allocation": "all"}');
do $$ begin
  begin
    insert into public.bank_transactions (bank_account_id, posted_on, seq, description, amount) values
      ('b5000000-0000-0000-0000-000000000001', '2025-06-10', 3, 'Réparation', -100.01);
    assert false, 'the same line twice';
  exception when unique_violation then null;
  end;
  begin
    update public.bank_transactions set ignored_at = now() where seq = 3;
    assert false, 'a line is recorded or set aside, not both';
  exception when check_violation then null;
  end;
  begin
    delete from public.bank_rules;
    assert false, 'no hard delete of a rule either';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'bank_transactions') = 1, 'bank lines in the journal';
end $$;
-- Leases (20261220200000): a tenant and a lease, the dates checked, nothing deleted for good
insert into public.tenants (id, building_id, name, bank_pattern) values
  ('b6000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Locataire fictif', 'FICTIF');
insert into public.leases (building_id, unit_id, tenant_ids, start_date, end_date, monthly_rent, kind) values
  ('b0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', '{b6000000-0000-0000-0000-000000000001}', '2025-07-01', '2026-06-30', 1000, 'initial');
do $$ begin
  begin
    insert into public.leases (building_id, unit_id, start_date, end_date, monthly_rent) values
      ('b0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', '2025-07-01', '2025-06-30', 1000);
    assert false, 'a lease ends after it starts';
  exception when check_violation then null;
  end;
  begin
    delete from public.tenants;
    assert false, 'no hard delete of a tenant';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'leases') = 1, 'leases in the journal';
end $$;
-- Bills, works, DPA, mortgage (20261220210000): a bill adds up; a cash bill has no entry of its own; a payment is positive
insert into public.suppliers (id, building_id, name) values ('b7000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Quincaillerie fictive');
insert into public.bills (id, building_id, supplier_id, issued_on, subtotal, gst, qst, total, lines) values
  ('b7100000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', '2025-06-01', 100, 5, 9.98, 114.98,
   '[{"description": "Vis", "quantity": 1, "unit_price": 100, "gst": true, "qst": true, "account": "5400", "allocation": "all"}]');
insert into public.bill_payments (bill_id, paid_on, amount) values ('b7100000-0000-0000-0000-000000000001', '2025-06-10', 114.98);
insert into public.cca_classes (building_id, code, label, rate, start_year) values ('b0000000-0000-0000-0000-000000000001', 'cl1', 'Classe 1', 0.04, 2021);
insert into public.mortgage_rates (building_id, start_date, rate) values ('b0000000-0000-0000-0000-000000000001', '2025-01-01', 5.2);
do $$ begin
  begin
    update public.bills set total = 115 where id = 'b7100000-0000-0000-0000-000000000001';
    assert false, 'a bill adds up';
  exception when check_violation then null;
  end;
  begin
    update public.bills set entry_id = 'b3000000-0000-0000-0000-000000000001' where id = 'b7100000-0000-0000-0000-000000000001';
    assert false, 'a cash bill is recorded by its payments';
  exception when check_violation then null;
  end;
  begin
    insert into public.bill_payments (bill_id, paid_on, amount) values ('b7100000-0000-0000-0000-000000000001', '2025-06-10', 0);
    assert false, 'a payment is positive';
  exception when check_violation then null;
  end;
  begin
    insert into public.mortgage_rates (building_id, start_date, rate) values ('b0000000-0000-0000-0000-000000000001', '2025-01-01', 5.3);
    assert false, 'one rate per day and loan';
  exception when unique_violation then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'bills') = 1, 'bills in the journal';
end $$;
-- The TAL (20261220220000): a case on a unit, its parties and documents; a document's status is one of the TAL's
insert into public.tal_cases (id, building_id, unit_id, fixation_year) values
  ('b8000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 2026);
insert into public.tal_parties (id, case_id, role, name, tenant_id) values
  ('b8100000-0000-0000-0000-000000000001', 'b8000000-0000-0000-0000-000000000001', 'defendeur', 'Locataire fictif', 'b6000000-0000-0000-0000-000000000001');
insert into public.tal_documents (case_id, category, title, transmitted_on, tal_status) values
  ('b8000000-0000-0000-0000-000000000001', 'demande', 'Demande de fixation', '2026-02-01', 'transmis');
insert into public.tal_reminders (case_id, due_on, description) values ('b8000000-0000-0000-0000-000000000001', '2026-03-01', 'Appeler le TAL');
do $$ begin
  begin
    insert into public.tal_documents (case_id, category, title, tal_status) values ('b8000000-0000-0000-0000-000000000001', 'autre', 'X', 'perdu');
    assert false, 'a TAL status is one of the TAL''s';
  exception when check_violation then null;
  end;
  begin
    delete from public.tal_cases;
    assert false, 'no hard delete of a case';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'tal_documents') = 1, 'TAL documents in the journal';
end $$;
-- The analysis (20261220230000): a value is positive; an economic rent ends after it starts
insert into public.property_valuations (building_id, kind, valued_on, value) values ('b0000000-0000-0000-0000-000000000001', 'municipale', '2025-01-01', 500000);
insert into public.owner_rents (building_id, unit_id, start_date, monthly_rent) values ('b0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000002', '2025-01-01', 1500);
do $$ begin
  begin
    insert into public.property_valuations (building_id, kind, valued_on, value) values ('b0000000-0000-0000-0000-000000000001', 'externe', '2025-01-01', 0);
    assert false, 'a value is positive';
  exception when check_violation then null;
  end;
  begin
    insert into public.owner_rents (building_id, unit_id, start_date, end_date, monthly_rent) values ('b0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000002', '2025-01-01', '2024-12-31', 1);
    assert false, 'an economic rent ends after it starts';
  exception when check_violation then null;
  end;
end $$;
-- Allocation keys (20261221090000): units of the building, positive shares, 100 %, a name used once
insert into public.allocation_keys (id, building_id, name, shares, basis) values ('b5000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Superficie',
  '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 60, "weight": 900}, {"unit_id": "b1000000-0000-0000-0000-000000000002", "percent": 40, "weight": 600}]', 'pi²');
do $$
declare
  bad jsonb[] := array[
    '[]', '{"a": 1}',
    '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 90}]',
    '[{"unit_id": "b1000000-0000-0000-0000-000000000009", "percent": 100}]',
    '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 50}, {"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 50}]',
    '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 150}, {"unit_id": "b1000000-0000-0000-0000-000000000002", "percent": -50}]',
    '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100, "weight": 0}]'];
  b jsonb; n int := 0;
begin
  foreach b in array bad loop
    n := n + 1;
    begin
      insert into public.allocation_keys (building_id, name, shares) values ('b0000000-0000-0000-0000-000000000001', format('Refusée %s', n), b);
      assert false, format('bad key %s must be refused', n);
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into public.allocation_keys (building_id, name, shares) values ('b0000000-0000-0000-0000-000000000001', ' superficie ',
      '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100}]');
    assert false, 'a name is used once per building';
  exception when unique_violation then null;
  end;
  update public.allocation_keys set deleted_at = now(), shares = '[]' where id = 'b5000000-0000-0000-0000-000000000001'; -- a removed key is not checked
  update public.allocation_keys set deleted_at = null, shares = '[{"unit_id": "b1000000-0000-0000-0000-000000000001", "percent": 100}]' where id = 'b5000000-0000-0000-0000-000000000001';
  begin
    delete from public.allocation_keys;
    assert false, 'no hard delete of a key';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.activity_log where entity_type = 'allocation_keys') = 3, 'keys in the journal';
end $$;
-- Where a unit is in the drawing (20261221110000): a floor and a column together, inside eight columns
update public.building_units set plan_floor = 2, plan_col = 1 where id = 'b1000000-0000-0000-0000-000000000001';
update public.building_units set plan_floor = 1, plan_col = 1, plan_span = 2 where id = 'b1000000-0000-0000-0000-000000000002';
do $$ begin
  begin
    update public.building_units set plan_floor = 3 , plan_col = null where id = 'b1000000-0000-0000-0000-000000000001';
    assert false, 'a floor without a column is refused';
  exception when check_violation then null;
  end;
  begin
    update public.building_units set plan_col = 7, plan_span = 3 where id = 'b1000000-0000-0000-0000-000000000002';
    assert false, 'a unit stays within eight columns';
  exception when check_violation then null;
  end;
  assert (select plan_span from public.building_units where id = 'b1000000-0000-0000-0000-000000000002') = 2, 'the ground floor takes two columns';
end $$;
-- Documents (20261221100000): named after their content, in a private bucket read and added to with both factors only
insert into public.documents (id, building_id, kind, title, file_name, size, sha256, storage_path, period_start, period_end, uploaded_at) values
  ('b6000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'releve', 'Relevé de juin 2025', 'releve.pdf', 1000, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
   'b0000000-0000-0000-0000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2025-06-01', '2025-06-30', now());
update public.bank_transactions set document_id = 'b6000000-0000-0000-0000-000000000001', page = 2 where description = 'Réparation';
insert into storage.objects (bucket_id, name) values ('books', 'b0000000-0000-0000-0000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'books') = 1, 'an adult with both factors reads the files';
  begin
    insert into public.documents (building_id, kind, title, file_name, size, sha256, storage_path) values
      ('b0000000-0000-0000-0000-000000000001', 'releve', 'Ailleurs', 'x.pdf', 1, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'autre/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    assert false, 'a file is stored under its building and its content';
  exception when check_violation then null;
  end;
  begin
    insert into public.documents (building_id, kind, title, file_name, size, sha256, storage_path) values
      ('b0000000-0000-0000-0000-000000000001', 'facture', 'Même fichier', 'y.pdf', 1000, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'b0000000-0000-0000-0000-000000000001/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    assert false, 'the same file once';
  exception when unique_violation then null;
  end;
  update public.documents set drive_file_id = 'fichier_Drive-01', drive_folder_id = 'dossier_Drive-01' where id = 'b6000000-0000-0000-0000-000000000001';
  begin
    update public.documents set drive_file_id = 'https://drive.google.com/file/d/x' where id = 'b6000000-0000-0000-0000-000000000001';
    assert false, 'an identifier of Google Drive, not an address (20261223020000)';
  exception when check_violation then null;
  end;
  begin
    update public.bank_transactions set page = 0 where description = 'Réparation';
    assert false, 'a page counts from 1';
  exception when check_violation then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('autre', 'x');
    assert false, 'only the books bucket';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  update storage.objects set name = 'remplacé' where bucket_id = 'books';
  delete from storage.objects where bucket_id = 'books';
  assert (select count(*) from storage.objects where bucket_id = 'books' and name like '%/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') = 1, 'a file is never replaced nor deleted';
  assert (select count(*) from public.activity_log where entity_type = 'documents') = 2, 'documents in the journal, their links to Drive too';
end $$;
-- The equity of each co-owner (20261222050000): an equity account may belong to an adult, nothing else does
insert into public.ledger_accounts (id, code, name, kind, owner_id) values
  ('b2000000-0000-0000-0000-000000003100', '3100', 'Mise de fonds Alex', 'capitaux', '10000000-0000-0000-0000-000000000001'),
  ('b2000000-0000-0000-0000-000000003110', '3110', 'Mise de fonds Sam', 'capitaux', '10000000-0000-0000-0000-000000000002'),
  ('b2000000-0000-0000-0000-000000003220', '3220', 'Contributions conjointes', 'capitaux', null);
insert into public.journal_entries (building_id, entry_date, description, lines) values
  ('b0000000-0000-0000-0000-000000000001', '2025-01-15', 'Mise de fonds', '[{"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 1000, "credit": 0},
    {"account_id": "b2000000-0000-0000-0000-000000003100", "debit": 0, "credit": 1000}]'),
  ('b0000000-0000-0000-0000-000000000001', '2025-02-01', 'Contribution conjointe', '[{"account_id": "b2000000-0000-0000-0000-000000001110", "debit": 200, "credit": 0},
    {"account_id": "b2000000-0000-0000-0000-000000003220", "debit": 0, "credit": 200}]');
do $$ begin
  begin
    update public.ledger_accounts set owner_id = '10000000-0000-0000-0000-000000000001' where code = '5400';
    assert false, 'only an equity account belongs to someone';
  exception when check_violation then null;
  end;
  begin
    update public.ledger_accounts set owner_id = '10000000-0000-0000-0000-000000000003' where code = '3220';
    assert false, 'and only to an adult';
  exception when check_violation then null;
  end;
  update public.ledger_accounts set owner_id = null where code = '3110';
  update public.ledger_accounts set owner_id = '10000000-0000-0000-0000-000000000002' where code = '3110';
  assert (select owner_id from public.ledger_accounts where code = '3110') = '10000000-0000-0000-0000-000000000002', 'the owner changes, even on a used account';
end $$;
-- An account that serves stays (20261223010000): neither taken away nor renumbered; made inactive, or taken away unused, fine
insert into public.ledger_accounts (id, code, name, kind) values ('b2000000-0000-0000-0000-000000009998', '9998', 'Jamais servi', 'actif');
do $$ begin
  begin
    update public.ledger_accounts set deleted_at = now() where code = '3220';
    assert false, 'an account with entries is not taken away';
  exception when check_violation then null;
  end;
  begin
    update public.ledger_accounts set code = '3221' where code = '3220';
    assert false, 'nor renumbered';
  exception when check_violation then null;
  end;
  -- named by a supplier, a rule or a bill, before any entry (20261223200000)
  insert into public.suppliers (id, building_id, name, default_account) values ('bf000000-0000-0000-0000-000000000001', (select id from public.buildings limit 1), 'Fournisseur du 9998', '9998');
  begin
    update public.ledger_accounts set code = '9997' where code = '9998';
    assert false, 'an account a supplier names is not renumbered';
  exception when check_violation then null;
  end;
  update public.suppliers set deleted_at = now() where id = 'bf000000-0000-0000-0000-000000000001';
  insert into public.bank_rules (id, building_id, name, pattern, template) values ('bf000000-0000-0000-0000-000000000002', (select id from public.buildings limit 1), 'Règle du 9998', 'JAMAIS VU', '{"account": "9998"}');
  begin
    update public.ledger_accounts set deleted_at = now() where code = '9998';
    assert false, 'nor taken away when a rule names it';
  exception when check_violation then null;
  end;
  update public.bank_rules set deleted_at = now() where id = 'bf000000-0000-0000-0000-000000000002';
  update public.ledger_accounts set active = false, name = 'Contributions communes' where code = '3220';
  update public.ledger_accounts set active = true, name = 'Contributions conjointes' where code = '3220';
  update public.ledger_accounts set code = '9997' where code = '9998';
  update public.ledger_accounts set deleted_at = now() where code = '9997';
  assert (select deleted_at is not null from public.ledger_accounts where code = '9997'), 'an unused account goes';
end $$;
-- Closing 2025: its entries no longer move; nothing goes in; reopening is allowed
insert into public.fiscal_periods (id, start_date, end_date, closed_at) values ('b4000000-0000-0000-0000-000000002025', '2025-01-01', '2025-12-31', now());
do $$ begin
  update public.journal_entries set description = description where id = 'b3000000-0000-0000-0000-000000000001'; -- a replay: fine
  begin
    update public.journal_entries set description = 'Autre' where id = 'b3000000-0000-0000-0000-000000000001';
    assert false, 'a closed entry does not change';
  exception when check_violation then null;
  end;
  begin
    update public.journal_entries set deleted_at = now() where id = 'b3000000-0000-0000-0000-000000000001';
    assert false, 'nor goes away';
  exception when check_violation then null;
  end;
  begin
    update public.journal_entries set entry_date = '2025-12-31' where description = 'Correcte';
    assert false, 'nothing moves into a closed period';
  exception when check_violation then null;
  end;
  begin
    insert into public.fiscal_periods (start_date, end_date) values ('2025-07-01', '2026-06-30');
    assert false, 'periods do not overlap';
  exception when check_violation then null;
  end;
  begin
    update public.ledger_accounts set allocatable = false where code = '5400';
    assert false, 'a used account keeps its splitting';
  exception when check_violation then null;
  end;
  update public.fiscal_periods set closed_at = null where id = 'b4000000-0000-0000-0000-000000002025';
  update public.journal_entries set description = 'Réparation du balcon' where id = 'b3000000-0000-0000-0000-000000000001';
  update public.fiscal_periods set closed_at = now() where id = 'b4000000-0000-0000-0000-000000002025';
end $$;
-- Alex without a second factor sees neither the books nor their lines in the journal; the kiosk neither
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('request.jwt.claims', '{"aal": "aal1"}', false);
do $$ begin
  assert (select count(*) from public.journal_entries) = 0 and (select count(*) from public.ledger_lines) = 0, 'no books without two factors';
  assert (select count(*) from public.bank_transactions) = 0 and (select count(*) from public.bank_rules) = 0, 'nor the bank';
  assert (select count(*) from public.tenants) = 0 and (select count(*) from public.leases) = 0, 'nor the tenants';
  assert not exists (select 1 from public.activity_log where entity_type = 'tenants'), 'nor their journal lines';
  assert (select count(*) from public.bills) = 0 and (select count(*) from public.suppliers) = 0 and (select count(*) from public.mortgage_rates) = 0, 'nor the bills';
  assert (select count(*) from public.tal_cases) = 0 and (select count(*) from public.tal_documents) = 0, 'nor the TAL';
  assert (select count(*) from public.property_valuations) = 0 and (select count(*) from public.owner_rents) = 0, 'nor the analysis';
  assert (select count(*) from public.allocation_keys) = 0, 'nor the allocation keys';
  assert (select count(*) from public.documents) = 0 and (select count(*) from storage.objects) = 0, 'nor the documents, nor their files';
  begin
    insert into storage.objects (bucket_id, name) values ('books', 'b0000000-0000-0000-0000-000000000001/x');
    assert false, 'nor add a file';
  exception when insufficient_privilege then null;
  end;
  assert not exists (select 1 from public.activity_log where entity_type = 'bank_transactions'), 'nor its journal lines';
  assert not exists (select 1 from public.activity_log where entity_type = 'journal_entries'), 'nor their journal';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  assert (select count(*) from public.buildings) = 0, 'the kiosk never sees the books';
end $$;
reset role;
delete from auth.mfa_factors;
select set_config('request.jwt.claims', '', false);
select set_config('request.jwt.claim.sub', '', false);

-- ---------- The last episode out of a series (20261219190000): the server's, not in the journal ----------
update public.watch_items set last_episode = '{"season": 2, "episode": 4, "name": null, "air_date": "2026-12-01"}', updated_via = 'system'
  where id = '70000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select (last_episode->>'episode')::int from public.watch_items where id = '70000000-0000-0000-0000-000000000002') = 4, 'the last episode is kept';
  assert not exists (select 1 from public.activity_log where entity_type = 'watch_items' and action = 'update' and data ? 'last_episode'), 'and not logged';
end $$;

-- ---------- The access log (20261220140000) ----------
-- What happened above: Sam's second factor switched on then off, Claude addresses made
do $$ begin
  assert exists (select 1 from private.access_log where kind = 'factor_on' and member_id = '10000000-0000-0000-0000-000000000002'), 'a second factor switched on is logged';
  assert exists (select 1 from private.access_log where kind = 'factor_off' and member_id = '10000000-0000-0000-0000-000000000002'), 'and switched off';
  assert exists (select 1 from private.access_log where kind = 'token_created' and what = 'immeuble' and area = 'immeuble'), 'a Claude address, with its domains';
end $$;
-- A sign-in, then its second factor; a refresh is not a sign-in
insert into auth.sessions (user_id, user_agent, ip) values ('00000000-0000-0000-0000-0000000000a1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', '203.0.113.7');
update auth.sessions set aal = 'aal2' where user_id = '00000000-0000-0000-0000-0000000000a1';
update auth.sessions set user_agent = 'autre' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into auth.sessions (user_id) values ('00000000-0000-0000-0000-0000000000a9');
do $$ begin
  assert (select count(*) from private.access_log where kind = 'signin' and member_id = '10000000-0000-0000-0000-000000000001' and ip = '203.0.113.7' and device like '%iPhone%') = 1, 'a sign-in: who, the device, the address';
  assert (select count(*) from private.access_log where kind = 'second_factor' and member_id = '10000000-0000-0000-0000-000000000001') = 1, 'its second factor, once';
  assert (select via from private.access_log where kind = 'signin' and member_id = '10000000-0000-0000-0000-000000000009') = 'kiosk', 'the kiosk signs in as the kiosk';
end $$;
-- Screens: the server stamps who and from where, once a quarter hour; adults read it, the kiosk does not
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select set_config('request.headers', '{"user-agent": "Test", "x-forwarded-for": "198.51.100.4, 10.0.0.1"}', false);
do $$ begin
  perform public.log_access('risques');
  perform public.log_access('risques');
  perform public.log_access('cadeaux', 'Pour Sam');
  assert (select count(*) from public.access_log(30) where kind = 'view' and area = 'risques') = 1, 'one line per quarter hour and screen';
  assert (select ip = '198.51.100.4' and device = 'Test' from public.access_log(30) where area = 'cadeaux'), 'the device and the address, from the request';
  assert exists (select 1 from public.access_log(30) where kind = 'signin'), 'an adult reads the sign-ins';
  perform public.log_access('sauvegarde');
  perform public.log_access('sauvegarde');
  assert (select count(*) from public.access_log(30) where area = 'sauvegarde') = 2, 'every backup is in the log (20261220180000)';
  begin
    perform public.log_access(null);
    assert false, 'a screen without a name is refused (20261223200000)';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.log_access('nimporte');
    assert false, 'an unknown screen is refused';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform count(*) from private.access_log;
    assert false, 'the table itself is closed';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a9', false);
do $$ begin
  assert not exists (select 1 from public.access_log(30)), 'the kiosk reads nothing';
end $$;
reset role;
select set_config('request.headers', '', false);
select set_config('request.jwt.claim.sub', '', false);

-- ---------- Writes made by hand in the database (20261222090000) ----------
-- (rolled back: the counts that follow are unchanged)
begin;
set local application_name = 'mgmt-api';
-- An update that says neither who nor from where: from the SQL console, no author
update public.shopping_items set note = 'à la main' where id = '20000000-0000-0000-0000-000000000001';
do $$
declare l record;
begin
  select * into l from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1;
  assert l.via = 'sql' and l.actor_id is null, 'a write by hand is marked sql, without the last author, got ' || l.via;
  assert (select updated_by is null and updated_via = 'sql' from public.shopping_items where id = '20000000-0000-0000-0000-000000000001'), 'and so is the row';
end $$;
-- Claude Code says so itself for its transaction, and for whom
select set_config('hestia.via', 'claude_code', true), set_config('hestia.actor', '10000000-0000-0000-0000-000000000002', true);
update public.shopping_items set note = 'par Claude Code' where id = '20000000-0000-0000-0000-000000000001';
do $$
declare l record;
begin
  select * into l from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1;
  assert l.via = 'claude_code' and l.actor_id = '10000000-0000-0000-0000-000000000002', 'Claude Code and the person who asked, got ' || l.via;
end $$;
-- A plain edit after it is not Claude Code's: the source kept from the row is not a source given
select set_config('hestia.via', '', true), set_config('hestia.actor', '', true);
update public.shopping_items set note = 'à la main, encore' where id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select via = 'sql' and actor_id is null from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1), 'a plain edit after Claude Code is sql';
end $$;
-- An insert with no source given; a row of the books deleted for good is in the journal, as it was
insert into public.buildings (id, name) values ('70000000-0000-0000-0000-0000000000f1', 'Immeuble fictif');
delete from public.buildings where id = '70000000-0000-0000-0000-0000000000f1';
do $$
declare l record;
begin
  assert (select via from public.activity_log where entity_id = '70000000-0000-0000-0000-0000000000f1' and action = 'create') = 'sql', 'an insert by hand is sql';
  select * into l from public.activity_log where entity_id = '70000000-0000-0000-0000-0000000000f1' and action = 'purge';
  assert l.via = 'sql' and l.label = 'Immeuble fictif' and l.data ->> 'name' = 'Immeuble fictif', 'a deletion for good leaves the row in the journal';
  assert (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'audit_purge') >= 20, 'every table of the books has it';
end $$;
-- The functions connect under another name: what they give stays
set local application_name = 'postgres.js';
update public.shopping_items set note = 'par Claude', updated_via = 'mcp', updated_by = '10000000-0000-0000-0000-000000000001'
where id = '20000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select via = 'mcp' and actor_id = '10000000-0000-0000-0000-000000000001' from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1), 'a function says who and from where';
end $$;
rollback;

-- ---------- The documents copied to Drive (20261223040000): asked for only once Drive is linked ----------
do $$ begin
  assert (select drive_folders from public.buildings limit 1) = '{}'::jsonb, 'no folder chosen yet';
  assert not has_function_privilege('authenticated', 'private.copy_to_drive()', 'execute'), 'only the server asks for a copy';
  perform private.copy_to_drive(); -- not linked: nothing, and no error
end $$;

-- ---------- The notebook of a place (20261228100000): the stay finds its place, the last day gets the inventory's task ----------
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
insert into public.stays (id, place, start_date, end_date) values
  ('70000000-0000-0000-0000-000000000011', 'à  Lac-Rond', private.today() - 1, private.today() + 3),
  ('70000000-0000-0000-0000-000000000012', 'Ailleurs', private.today() + 20, private.today() + 21),
  ('70000000-0000-0000-0000-000000000013', 'Lac-Rond', private.today() - 30, private.today() - 28),
  ('70000000-0000-0000-0000-000000000014', 'Le Chalet', private.today() - 4, private.today() - 1);
do $$ begin
  assert (select count(*) from public.chore_occurrences where inventory_stay_id is not null) = 0, 'no notebook, no inventory';
end $$;
insert into public.places (id, name) values ('80000000-0000-0000-0000-000000000001', 'Lac-Rond');
do $$
declare o record;
begin
  assert (select count(*) from public.stays where place_id = '80000000-0000-0000-0000-000000000001') = 2, 'the stays of that name find the notebook';
  assert (select count(*) from public.chore_occurrences where inventory_stay_id is not null) = 1, 'one task: not for a stay already over, nor elsewhere';
  select * into o from public.chore_occurrences where inventory_stay_id = '70000000-0000-0000-0000-000000000011';
  assert o.due_date = private.today() + 3 and o.due_until = private.today() + 4, 'due the day they leave, a day more from memory';
  assert cardinality(o.assignee_ids) = 2, 'both adults, not the child';
  assert not exists (select 1 from public.notifications where data ->> 'occurrence_id' = o.id::text), 'nobody gave this task: no "Nouvelle tâche"';
end $$;
-- Opened the day after leaving: the inventory can still be made, so it has its task
insert into public.places (id, name) values ('80000000-0000-0000-0000-000000000004', 'Le Chalet');
do $$ begin
  assert (select due_until = private.today() and status = 'todo' and deleted_at is null from public.chore_occurrences
    where inventory_stay_id = '70000000-0000-0000-0000-000000000014'), 'the day after: still a task';
end $$;
-- Moved, for one adult, only planned, confirmed again: one and the same task follows
update public.stays set end_date = private.today() + 5, member_ids = '{10000000-0000-0000-0000-000000000001}' where id = '70000000-0000-0000-0000-000000000011';
do $$ begin
  assert (select due_date = private.today() + 5 and assignee_ids = '{10000000-0000-0000-0000-000000000001}' from public.chore_occurrences
    where inventory_stay_id = '70000000-0000-0000-0000-000000000011'), 'the task follows the stay';
end $$;
update public.stays set status = 'planned' where id = '70000000-0000-0000-0000-000000000011';
do $$ begin
  assert (select deleted_at is not null from public.chore_occurrences where inventory_stay_id = '70000000-0000-0000-0000-000000000011'), 'not confirmed: no task';
end $$;
update public.stays set status = 'confirmed', end_date = private.today() + 2 where id = '70000000-0000-0000-0000-000000000011';
-- Made two days before leaving: done, and it holds; the stay then grows longer: to do again
update public.chore_occurrences set status = 'done' where inventory_stay_id = '70000000-0000-0000-0000-000000000011';
update public.stays set note = 'une fête' where id = '70000000-0000-0000-0000-000000000011';
do $$ begin
  assert (select deleted_at is null and status = 'done' from public.chore_occurrences where inventory_stay_id = '70000000-0000-0000-0000-000000000011'), 'made on the eve of the eve: done';
end $$;
update public.stays set end_date = private.today() + 6 where id = '70000000-0000-0000-0000-000000000011';
do $$ begin
  assert (select status = 'todo' and done_at is null and due_date = private.today() + 6 from public.chore_occurrences where inventory_stay_id = '70000000-0000-0000-0000-000000000011'), 'too long before leaving: to do again';
end $$;
-- Items: the count and the state agree; one name once per place
insert into public.place_items (id, place_id, name, quantity) values
  ('81000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', 'Lingettes', 3), ('81000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000001', 'Crème', 0);
do $$ begin
  assert (select state from public.place_items where name = 'Lingettes') = 'ok', 'three: there is some';
  assert (select state = 'none' and quantity is null from public.place_items where name = 'Crème'), 'zero: none left';
  begin
    insert into public.place_items (place_id, name) values ('80000000-0000-0000-0000-000000000001', 'creme');
    assert false, 'the same thing twice';
  exception when unique_violation then null; end;
end $$;
insert into public.place_notes (id, place_id, body, created_by) values ('82000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', 'Une veilleuse', '10000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select created_by from public.place_notes) = '10000000-0000-0000-0000-000000000002', 'the author is the one signed in';
  assert exists (select 1 from public.activity_log where entity_type = 'place_notes' and label = 'Une veilleuse'), 'in the journal';
end $$;
-- The notebook closed: no more task
update public.places set deleted_at = now() where id = '80000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.stays where place_id = '80000000-0000-0000-0000-000000000001') = 0 and (select deleted_at is not null from public.chore_occurrences
    where inventory_stay_id = '70000000-0000-0000-0000-000000000011'), 'closed: the stays let go, the task goes away';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ff', false);
do $$ begin
  assert (select count(*) from public.place_items) = 0, 'a stranger sees nothing';
end $$;
rollback;

-- ---------- A member removed for good: nothing blocks, their name leaves the rows ----------
-- (rolled back: the tool tests that follow use the same family)
begin;
delete from public.members where id = '10000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select created_by from public.events where id = '30000000-0000-0000-0000-000000000001') is null, 'created_by is emptied';
  assert (select count(*) from public.activity_log where actor_id = '10000000-0000-0000-0000-000000000001') = 0, 'the log forgets the author, keeps the lines';
end $$;
rollback;
