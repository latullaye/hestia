// The building's yearly reports: rental income without the family's unit, the DPA's limit, the analysis, the CSV.
import { describe, expect, it } from "vitest";
import { type BuildingUnit, type JournalEntry, type LedgerAccount } from "../supabase/functions/_shared/ledger.ts";
import { type Books, analysis, journalCsv, ownerRentFor, rentalYear, yearBalance } from "../supabase/functions/_shared/reports.ts";

const acc = (code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount => ({ id: `a${code}`, code, name: `Compte ${code}`, kind, parent_id: null, allocatable, active: true });
const accounts = [acc("1110", "actif"), acc("1310", "actif"), acc("2300", "passif"), acc("3100", "capitaux"), acc("4100", "revenu", true), acc("5100", "depense", true), acc("5400", "depense", true)];
const unit = (code: string, owner: boolean, sort_order: number): BuildingUnit => ({ id: `u${code}`, building_id: "b", code, label: null, owner_occupied: owner, sort_order, active: true });
const units = [unit("A", false, 1), unit("B", true, 2)];
const e = (id: string, entry_date: string, lines: JournalEntry["lines"]): JournalEntry => ({ id, building_id: "b", entry_date, description: `Écriture ${id}`, source: "manual", source_ref: null, lines, reverses_id: null, note: null });
const half = (x: number) => [{ unit_id: "uA", percent: 50, amount: x / 2 }, { unit_id: "uB", percent: 50, amount: x / 2 }];
const entries = [
  e("1", "2025-01-01", [{ account_id: "a1310", debit: 400_000, credit: 0 }, { account_id: "a2300", debit: 0, credit: 300_000 }, { account_id: "a3100", debit: 0, credit: 100_000 }]),
  e("2", "2025-02-01", [{ account_id: "a1110", debit: 12_000, credit: 0 }, { account_id: "a4100", debit: 0, credit: 12_000, allocation: [{ unit_id: "uA", percent: 100, amount: 12_000 }] }]),
  e("3", "2025-03-01", [{ account_id: "a5400", debit: 4_000, credit: 0, allocation: half(4_000), memo: "Toit; « vieux »" }, { account_id: "a1110", debit: 0, credit: 4_000 }]),
  e("4", "2025-04-01", [{ account_id: "a5100", debit: 10_000, credit: 0, allocation: half(10_000) }, { account_id: "a2300", debit: 1_000, credit: 0 }, { account_id: "a1110", debit: 0, credit: 11_000 }]),
];
const books = (extra: Partial<Books> = {}): Books => ({ building_id: "b", entries, accounts, units, cca: [], projects: [], bills: [], valuations: [], ownerRents: [], banks: [], payments: [], ...extra });

describe("the rental year", () => {
  it("leaves the family's unit out of what is deductible, and limits the DPA to the result", () => {
    const cca = [{ id: "c", building_id: "b", code: "cl1", label: "Classe 1", rate: 0.04, start_year: 2025, opening_ucc: 300_000, claims: { "2025": 6_000 }, note: null }];
    const r = rentalYear(books({ cca }), 2025);
    expect(r.statement.totals).toMatchObject({ revenue: 12_000, expenses: 14_000, net: -2_000, expensesDeductible: 7_000, netDeductible: 5_000 });
    expect([r.netBeforeCca, r.ccaMax, r.ccaClaimed, r.ccaLimit, r.netAfterCca]).toEqual([5_000, 12_000, 6_000, 5_000, -1_000]);
    expect(r.units.map((u) => [u.unit.code, u.revenue, u.expenses, u.net])).toEqual([["A", 12_000, 7_000, 5_000], ["B", 0, 7_000, -7_000]]);
    expect(yearBalance(books(), 2025).balanced).toBe(true);
  });
  it("weighs the value, the debt and what living in the family's unit cost against its economic rent", () => {
    const valuations = [{ id: "v1", building_id: "b", kind: "municipale" as const, valued_on: "2024-07-01", value: 500_000, source_date: null, appraiser: null, note: null },
      { id: "v2", building_id: "b", kind: "externe" as const, valued_on: "2026-01-01", value: 600_000, source_date: null, appraiser: null, note: null }];
    const ownerRents = [{ id: "o", building_id: "b", unit_id: "uB", start_date: "2025-07-01", end_date: null, monthly_rent: 1_500, note: null }];
    const a = analysis(books({ valuations, ownerRents }), 2025);
    expect([a.value?.id, a.debt, a.equity, a.returnOnValue]).toEqual(["v1", 299_000, 201_000, 0.01]);
    expect(a.owner.map((o) => [o.unit.code, o.cost, o.economicRent])).toEqual([["B", 7_000, 9_000]]);
    expect(ownerRentFor(ownerRents, "uB", 2026)).toBe(18_000);
  });
});

describe("the general ledger as a CSV", () => {
  it("has one row per line, the split in a column, quoted where needed", () => {
    const csv = journalCsv(books(), "2025-03-01", "2025-03-31").replace("\ufeff", "").split("\r\n");
    expect(csv).toHaveLength(3);
    expect(csv[1]).toBe('2025-03-01;3;Écriture 3;manual;5400;Compte 5400;4000,00;;"Toit; « vieux »";A 2000,00 | B 2000,00');
  });
});
