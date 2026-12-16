-- The risks in dollars at the scale of the household (docs/RISKS.md, « En dollars »):
--   - nature: a condition (an amplifier, a trend) or a planned cost stays in the points, the matrix, the wheel and the
--     links (a condition still aggravates), but costs nothing in the dollars;
--   - p_override: a risk's own probability over 5 years, at its gross rating (a prevention measure scales it);
--   - the assumptions (settings.risk_model) take the new defaults of _shared/risk-var.ts (DEFAULT_MODEL).
-- Which risks are conditions is the family's data: set in the app or by Claude, not here.
alter table public.risks
  add column nature text not null default 'evenement' check (nature in ('evenement', 'condition', 'prevu')),
  add column p_override numeric check (p_override > 0 and p_override < 1);
comment on column public.risks.nature is 'evenement (counted in the dollars), condition (amplifier or trend: points and links only), prevu (a budgeted cost: points only).';
comment on column public.risks.p_override is 'Its own probability over 5 years (0 to 1), at the gross P rating; null: the probability of the rating.';

insert into public.settings (id, value, updated_via) values ('risk_model', '{}', 'system') on conflict (id) do nothing;
update public.settings set updated_via = 'system', value =
  '{"p5": [0.02, 0.06, 0.15, 0.35, 0.7],
    "bands": [[500, 5000], [5000, 15000], [15000, 50000], [50000, 200000], [200000, 1000000]],
    "aggravation": 1.5, "rho": 0.2, "rhoCover": -0.2, "draws": 100000, "seed": 42, "threshold": 100000}'
  where id = 'risk_model';
