-- Hestia · the family's risks, over five years (docs/RISKS.md): a taxonomy (families › sub-categories › risks), a
-- probability × impact rating, the measures that lower them and their effect on each risk, the links between risks
-- (they come together), named scenarios, reviews kept as snapshots, and the 10-day self-sufficiency kit.
--
-- Adults only. Money, health and the estate are in here: the kiosk and a child read nothing, write nothing. The journal
-- (activity_log) is read by the whole family, so its lines about these tables are for the adults only.
-- The family's own register is not in this file (the repository is public): only the generic taxonomy is.

-- ---------- Tables ----------
create table public.risk_families (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,                     -- fin, imm…
  title text not null,
  short_title text,                             -- the wheel's label
  color_light text,                             -- optional: the wheel uses the app's palette when empty
  color_dark text,
  sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.risk_subcategories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.risk_families (id),
  key text not null unique,                     -- fin.marches…
  title text not null,
  short_title text,
  sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.risks (
  id uuid primary key default gen_random_uuid(),
  code int not null unique,                     -- R1, R2…: given by the server when empty
  title text not null,
  description text,
  subcategory_id uuid not null references public.risk_subcategories (id),
  p_gross int not null check (p_gross between 1 and 5), -- probability over 5 years, without any measure
  i_gross int not null check (i_gross between 1 and 5), -- impact
  open_questions text,                          -- « À préciser »
  owner_id uuid references public.members (id) on delete set null,
  sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.risk_mitigations (
  id uuid primary key default gen_random_uuid(),
  code int not null unique,                     -- M1, M2…
  title text not null,
  description text,
  status text not null default 'a_faire' check (status in ('en_place', 'en_cours', 'a_faire', 'abandonnee')),
  owner_ids uuid[] not null default '{}',
  due_date date,
  done_at timestamptz,                          -- when it went in place (server)
  is_reserve boolean not null default false,    -- a resource that is spent (a cushion of cash): used once when risks come together
  cost_estimate numeric,
  note text,
  chore_occurrence_id uuid references public.chore_occurrences (id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.risk_mitigation_effects (
  id uuid primary key default gen_random_uuid(),
  mitigation_id uuid not null references public.risk_mitigations (id),
  risk_id uuid not null references public.risks (id),
  delta_p int not null default 0 check (delta_p between -2 and 0), -- prevention
  delta_i int not null default 0 check (delta_i between -2 and 0), -- protection
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index risk_mitigation_effects_once on public.risk_mitigation_effects (mitigation_id, risk_id) where deleted_at is null;
create table public.risk_links (
  id uuid primary key default gen_random_uuid(),
  risk_a_id uuid not null references public.risks (id),
  risk_b_id uuid not null references public.risks (id),
  kind text not null check (kind in ('contagion', 'aggravation', 'couverture')), -- aggravation: A makes B worse
  strength int not null check (strength in (-1, 1, 2, 3)),
  rationale text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz,
  check (risk_a_id <> risk_b_id),
  check ((kind = 'couverture') = (strength = -1))
);
-- One line per pair (and per direction for an aggravation)
create unique index risk_links_once on public.risk_links (least(risk_a_id, risk_b_id), greatest(risk_a_id, risk_b_id), kind) where deleted_at is null and kind <> 'aggravation';
create unique index risk_links_once_directed on public.risk_links (risk_a_id, risk_b_id) where deleted_at is null and kind = 'aggravation';
create table public.risk_scenarios (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.risk_scenario_members (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null references public.risk_scenarios (id),
  risk_id uuid not null references public.risks (id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create unique index risk_scenario_members_once on public.risk_scenario_members (scenario_id, risk_id) where deleted_at is null;
create table public.risk_reviews (
  id uuid primary key default gen_random_uuid(),
  reviewed_on date not null default private.today(),
  note text,
  snapshot jsonb not null,                      -- risks, measures, effects, links, and the scores of the six views
  totals jsonb not null,                        -- {brut, actuel, cible, brut_adj, actuel_adj, cible_adj}
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
create table public.preparedness_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'autre' check (kind in ('eau', 'nourriture', 'bebe', 'sante', 'energie', 'outils', 'documents', 'argent', 'autre')),
  qty_target numeric,
  qty_on_hand numeric not null default 0,
  unit text,
  expires_on date,
  note text,
  sort_order int not null default 0,
  mitigation_id uuid references public.risk_mitigations (id) on delete set null,
  shopping_list_id uuid references public.shopping_lists (id) on delete set null, -- where what is missing goes
  shopping_item_id uuid references public.shopping_items (id) on delete set null, -- the line it became in the shopping
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null, updated_via text not null default 'app', deleted_at timestamptz
);
comment on table public.risks is 'The family''s risks over 5 years (adults only). Scores come from supabase/functions/_shared/risks.ts.';
comment on table public.risk_mitigation_effects is 'What a measure does to a risk: delta_p (prevention), delta_i (protection), 0, -1 or -2.';
comment on table public.preparedness_items is 'The 10-day self-sufficiency kit (blackout, pandemic, cyberattack): what to keep, what there is.';

-- ---------- Adults only, with the usual author, time and journal ----------
create or replace function private.setup_adult_table(tbl text, label_column text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  execute format('create trigger touch before insert or update on public.%I for each row execute function private.touch()', tbl);
  execute format('create trigger audit after insert or update on public.%I for each row execute function private.audit(%L)', tbl, label_column);
  execute format('create index %I on public.%I (updated_at)', tbl || '_updated_at', tbl);
  execute format('alter table public.%I enable row level security', tbl);
  execute format('create policy adults on public.%I for all to authenticated using ((select private.is_adult())) with check ((select private.is_adult()))', tbl);
  execute format('revoke all on public.%I from anon', tbl);
  execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
end $$;
select private.setup_adult_table('risk_families', 'title');
select private.setup_adult_table('risk_subcategories', 'title');
select private.setup_adult_table('risks', 'title');
select private.setup_adult_table('risk_mitigations', 'title');
select private.setup_adult_table('risk_mitigation_effects', 'id');
select private.setup_adult_table('risk_links', 'kind');
select private.setup_adult_table('risk_scenarios', 'title');
select private.setup_adult_table('risk_scenario_members', 'id');
select private.setup_adult_table('risk_reviews', 'reviewed_on');
select private.setup_adult_table('preparedness_items', 'name');

-- The journal: its lines about these tables are for the adults only
create or replace function private.adults_only_entity(p_type text) returns boolean
language sql immutable set search_path = '' as $$
  select p_type in ('risk_families', 'risk_subcategories', 'risks', 'risk_mitigations', 'risk_mitigation_effects', 'risk_links',
                    'risk_scenarios', 'risk_scenario_members', 'risk_reviews', 'preparedness_items')
$$;
drop policy family_read on public.activity_log;
create policy family_read on public.activity_log for select to authenticated
  using ((select private.is_family()) and (not private.adults_only_entity(entity_type) or (select private.is_adult())));

-- What was said to the intercom on an adult's phone may be about the risks: for the adults only (the kiosk keeps its own)
drop policy family_read on public.intercom_log;
create policy family_read on public.intercom_log for select to authenticated
  using ((select private.is_family()) and (device = 'kiosk' or (select private.is_adult())));

-- ---------- Rules kept by the server ----------
-- Codes follow each other (R1, R2…, M1, M2…) when not given; a code given stays (not null is checked after this trigger)
create or replace function private.risk_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then new.code := coalesce(new.code, old.code); return new; end if;
  -- A phone gives the next code it knows; if another phone took it meanwhile, the server gives the next free one
  if tg_table_name = 'risks' then
    if new.code is null or exists (select 1 from public.risks r where r.code = new.code and r.id <> new.id) then
      new.code := (select coalesce(max(code), 0) + 1 from public.risks);
    end if;
  elsif new.code is null or exists (select 1 from public.risk_mitigations x where x.code = new.code and x.id <> new.id) then
    new.code := (select coalesce(max(code), 0) + 1 from public.risk_mitigations);
  end if;
  return new;
end $$;
create trigger v_code before insert or update on public.risks for each row execute function private.risk_code();
create trigger v_code before insert or update on public.risk_mitigations for each row execute function private.risk_code();

-- A measure in place says since when
create or replace function private.mitigation_before() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'en_place' then
    new.done_at := case when tg_op = 'UPDATE' and old.status = 'en_place' then coalesce(old.done_at, new.done_at, now()) else coalesce(new.done_at, now()) end;
  else
    new.done_at := null;
  end if;
  return new;
end $$;
create trigger v_mitigation before insert or update on public.risk_mitigations for each row execute function private.mitigation_before();

-- A sub-category still holding active risks cannot be archived (nor its family)
create or replace function private.taxon_archive() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.archived or new.deleted_at is not null) and not (old.archived or old.deleted_at is not null) then
    if tg_table_name = 'risk_subcategories' and exists (select 1 from public.risks r where r.subcategory_id = new.id and r.deleted_at is null and not r.archived) then
      raise exception 'Cette sous-catégorie contient encore des risques actifs.' using errcode = 'check_violation';
    end if;
    if tg_table_name = 'risk_families' and exists (select 1 from public.risks r join public.risk_subcategories s on s.id = r.subcategory_id
        where s.family_id = new.id and r.deleted_at is null and not r.archived) then
      raise exception 'Cette famille contient encore des risques actifs.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
create trigger v_archive before update on public.risk_subcategories for each row execute function private.taxon_archive();
create trigger v_archive before update on public.risk_families for each row execute function private.taxon_archive();

-- ---------- The generic taxonomy (the family edits it in the app) ----------
insert into public.risk_families (key, title, short_title, sort_order, updated_via) values
  ('fin', 'Financier', 'Financier', 1, 'system'), ('imm', 'Immobilier', 'Immobilier', 2, 'system'),
  ('emp', 'Revenus et carrière', 'Revenus', 3, 'system'), ('vie', 'Santé et famille', 'Famille', 4, 'system'),
  ('jur', 'Juridique', 'Juridique', 5, 'system'), ('phy', 'Physique et environnement', 'Physique', 6, 'system'),
  ('soc', 'Société et infrastructures', 'Société', 7, 'system'), ('num', 'Numérique', 'Numérique', 8, 'system');
insert into public.risk_subcategories (family_id, key, title, short_title, sort_order, updated_via)
select f.id, s.key, s.title, s.title, s.n, 'system' from (values
  ('fin', 'fin.marches', 'Marchés et taux', 1), ('fin', 'fin.patrimoine', 'Patrimoine', 2),
  ('imm', 'imm.batiment', 'Bâtiment', 1), ('imm', 'imm.location', 'Location', 2),
  ('emp', 'emp.emploi', 'Emploi', 1), ('emp', 'emp.revenu', 'Revenu familial', 2),
  ('vie', 'vie.parents', 'Parents', 1), ('vie', 'vie.enfant', 'Enfant', 2), ('vie', 'vie.bien', 'Bien-être', 3),
  ('jur', 'jur.succ', 'Succession', 1), ('jur', 'jur.resp', 'Responsabilité', 2),
  ('phy', 'phy.sinistres', 'Sinistres', 1), ('phy', 'phy.climat', 'Climat', 2), ('phy', 'phy.accidents', 'Accidents', 3),
  ('soc', 'soc.energie', 'Énergie', 1), ('soc', 'soc.sante', 'Santé publique', 2), ('soc', 'soc.appro', 'Approvisionnement', 3),
  ('num', 'num.fraude', 'Fraude et paiements', 1), ('num', 'num.donnees', 'Données et accès', 2)
) as s (family, key, title, n) join public.risk_families f on f.key = s.family;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.risk_families, public.risk_subcategories, public.risks, public.risk_mitigations,
      public.risk_mitigation_effects, public.risk_links, public.risk_scenarios, public.risk_scenario_members, public.risk_reviews, public.preparedness_items;
  end if;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_family(), private.is_adult(), private.current_member_id(), private.random_token(), private.tz(), private.today(),
  private.gift_visible(uuid, uuid), private.adults_only_entity(text) to authenticated;
