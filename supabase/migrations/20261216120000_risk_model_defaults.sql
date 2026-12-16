-- The assumptions of the risks in dollars (docs/RISKS.md, « En dollars »), written down instead of implied: the app and
-- Claude's tools used the defaults of _shared/risk-var.ts (DEFAULT_MODEL) while the row was missing. Same values; an adult
-- changes them in Risques › Vue d'ensemble › Hypothèses. Each review copies them into its snapshot.
insert into public.settings (id, value, updated_via) values
  ('risk_model', '{"p5": [0.03, 0.12, 0.35, 0.65, 0.9],
                   "bands": [[1000, 5000], [5000, 25000], [25000, 100000], [100000, 300000], [300000, 1500000]],
                   "aggravation": 1.5, "rho": 0.2, "rhoCover": -0.2, "draws": 100000, "seed": 42, "threshold": 250000}', 'system')
on conflict (id) do nothing;
