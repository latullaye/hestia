-- Hestia · The risks in dollars (docs/RISKS.md, « En dollars »).
-- A risk can carry its own loss range, P5 to P95 in dollars at its gross impact, when the impact scale's band says little
-- of what it would cost (an impact 5 that is about custody rather than money). Empty: the band of its impact.
-- The model's assumptions live in settings.risk_model (defaults in _shared/risk-var.ts); nothing to create for them.
alter table public.risks
  add column loss_low numeric,
  add column loss_high numeric,
  -- written so that no part is null when one end is missing (a check that comes out null lets the row through)
  add constraint risks_loss_range check (
    (loss_low is null) = (loss_high is null)
    and (loss_low is null or (loss_low > 0 and loss_high > loss_low and loss_high <= 1e9))
  );
comment on column public.risks.loss_low is 'The loss if it happens, P5 in $, at the gross impact (with loss_high, or both empty: the band of i_gross).';
comment on column public.risks.loss_high is 'The loss if it happens, P95 in $, at the gross impact.';
