-- The building's books, step 2: taking over the former accounting app's data.
-- The figures that app (or, later, the accountant) gave for each year are kept beside the building, by source, so the
-- app can keep comparing its own reports with them after the import: a gap is shown, never smoothed over.
--   { "brique": { "exported_at": "…", "imported_at": "…", "controls": [ { "year": 2025, "end": "2025-12-31",
--       "balances": { "1110": 1234.56, … }, "revenue": …, "expenses": …, "personal_revenue": …, "personal_expenses": … } ],
--     "anomalies": [ { "kind": "…", "entry": 123, "date": "…", "detail": "…" } ] } }
alter table public.buildings add column reference_figures jsonb
  check (reference_figures is null or jsonb_typeof(reference_figures) = 'object');
comment on column public.buildings.reference_figures is 'Figures given by another source for each year (the former app, the accountant), by source: compared with the books, never used in them.';
