-- Where each unit is in the building, for its drawing (Immeuble › Aperçu, Baux): the floor counted from the ground (1),
-- the column from the left (1), and how many columns it takes (a ground floor that runs the whole width takes them
-- all). Left empty, the drawing places the units itself.
alter table public.building_units
  add column plan_floor smallint check (plan_floor between 1 and 12),
  add column plan_col smallint check (plan_col between 1 and 8),
  add column plan_span smallint not null default 1 check (plan_span between 1 and 8),
  add constraint building_units_plan_fits check (plan_col is null or plan_col + plan_span - 1 <= 8),
  add constraint building_units_plan_both check ((plan_floor is null) = (plan_col is null));
comment on column public.building_units.plan_floor is 'Floor of the unit in the building''s drawing, 1 = ground floor. Null: placed by the app.';
