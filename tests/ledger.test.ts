// The building's books: allocation to the cent, the rules of an entry (same as private.v_journal_entry), the reports.
// A fictional building: units A and B rented, C where the family lives.
import { describe, expect, it } from "vitest";
import {
  accountLedger, allocate, amountOf, balanceSheet, checkEntry, compareYears, equalShares, equityByOwner, incomeStatement, trialBalance,
  type BuildingUnit, type FiscalPeriod, type JournalEntry, type LedgerAccount,
} from "../supabase/functions/_shared/ledger.ts";

const acc = (id: string, code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount =>
  ({ id, code, name: code, kind, parent_id: null, allocatable, active: true });
const accounts = [
  acc("cash", "1110", "actif"), acc("building", "1310", "actif"), acc("mortgage", "2300", "passif"),
  acc("capital", "3100", "capitaux"), acc("rent", "4100", "revenu", true), acc("repair", "5400", "depense", true),
];
const unit = (id: string, owner = false): BuildingUnit => ({ id, building_id: "bld", code: id.toUpperCase(), label: null, owner_occupied: owner, sort_order: 0, active: true });
const units = [unit("a"), unit("b"), unit("c", true)];
const ctx = (periods: FiscalPeriod[] = []) => ({ accounts: new Map(accounts.map((a) => [a.id, a])), units, periods });
let n = 0;
const entry = (entry_date: string, lines: JournalEntry["lines"]): JournalEntry =>
  ({ id: `e${++n}`, building_id: "bld", entry_date, description: "x", source: "manual", source_ref: null, lines, reverses_id: null, note: null });

describe("allocate", () => {
  it("splits to the cent, the odd cents to the largest remainders", () => {
    expect(allocate(100, equalShares(["a", "b", "c"])).map((x) => x.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(allocate(0.05, [{ unit_id: "a", percent: 50 }, { unit_id: "b", percent: 50 }]).map((x) => x.amount)).toEqual([0.03, 0.02]);
    const xs = allocate(1234.57, [{ unit_id: "a", percent: 55 }, { unit_id: "b", percent: 45 }]);
    expect(xs.map((x) => x.amount)).toEqual([679.01, 555.56]);
    expect(Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100)).toBe(123457);
  });
  it("makes equal shares that add up to 100", () => {
    const s = equalShares(["a", "b", "c"]);
    expect(s.map((x) => x.percent)).toEqual([33.3334, 33.3333, 33.3333]);
    expect(Math.round(s.reduce((t, x) => t + x.percent, 0) * 10_000)).toBe(1_000_000);
    expect(equalShares(["a", "b", "c", "d", "e"]).every((x) => x.percent === 20)).toBe(true);
  });
});

describe("an entry", () => {
  const repair = (amount: number, shares = equalShares(["a", "b"])) => [
    { account_id: "repair", debit: amount, credit: 0, allocation: allocate(amount, shares) },
    { account_id: "cash", debit: 0, credit: amount },
  ];
  it("holds when balanced and allocated", () => {
    expect(checkEntry(entry("2026-01-05", repair(100.01)), ctx())).toBeNull();
  });
  it("is refused in the database's words", () => {
    const c = ctx();
    expect(checkEntry(entry("2026-01-05", [repair(10)[0], { account_id: "cash", debit: 0, credit: 9.99 }]), c)).toBe("Écriture déséquilibrée : débits 10.00 $, crédits 9.99 $.");
    expect(checkEntry(entry("2026-01-05", [{ account_id: "repair", debit: 10, credit: 0 }, repair(10)[1]]), c)).toBe("Ligne 1 (5400) : dire comment elle se répartit entre les logements.");
    expect(checkEntry(entry("2026-01-05", [repair(10)[0], { ...repair(10)[1], allocation: allocate(10, [{ unit_id: "a", percent: 100 }]) }]), c)).toBe("Ligne 2 (1110) : ce compte ne se répartit pas entre les logements.");
    expect(checkEntry(entry("2026-01-05", [{ ...repair(10)[0], allocation: [{ unit_id: "a", percent: 100, amount: 9 }] }, repair(10)[1]]), c)).toBe("Ligne 1 (5400) : la répartition fait 9.00 $, la ligne 10.00 $.");
    expect(checkEntry(entry("2026-01-05", [{ ...repair(10)[0], allocation: [{ unit_id: "a", percent: 90, amount: 10 }] }, repair(10)[1]]), c)).toBe("Ligne 1 (5400) : la répartition fait 90 %, pas 100 %.");
    expect(checkEntry(entry("2026-01-05", [{ ...repair(10)[0], allocation: [{ unit_id: "elsewhere", percent: 100, amount: 10 }] }, repair(10)[1]]), c)).toContain("répartition invalide");
    // a negative share would make the deductible part larger than the line
    expect(checkEntry(entry("2026-01-05", [{ ...repair(10)[0], allocation: [{ unit_id: "a", percent: 50, amount: 20 }, { unit_id: "b", percent: 50, amount: -10 }] }, repair(10)[1]]), c)).toContain("répartition invalide");
    expect(checkEntry(entry("2026-01-05", [{ account_id: "cash", debit: 5, credit: 5 }, { account_id: "cash", debit: 0, credit: 0 }]), c)).toBe("Ligne 1 (1110) : soit un débit, soit un crédit.");
    expect(checkEntry(entry("2026-01-05", [{ account_id: "cash", debit: 10.005, credit: 0 }, { account_id: "cash", debit: 0, credit: 10.005 }]), c)).toBe("Ligne 1 (1110) : montant invalide (positif, au cent).");
    expect(checkEntry(entry("2026-01-05", [{ account_id: "nope", debit: 1, credit: 0 }, repair(1)[1]]), c)).toBe("Ligne 1 : compte inconnu.");
    expect(checkEntry(entry("2026-01-05", [repair(1)[1]]), c)).toBe("Une écriture a au moins deux lignes.");
  });
  it("does not move in a closed period, nor into one", () => {
    const closed: FiscalPeriod[] = [{ id: "p", start_date: "2025-01-01", end_date: "2025-12-31", closed_at: "2026-03-01T00:00:00Z" }];
    expect(checkEntry(entry("2025-06-01", repair(10)), ctx(closed))).toBe("Exercice fermé : impossible d'écrire au 2025-06-01.");
    expect(checkEntry(entry("2026-01-02", repair(10)), ctx(closed), { entry_date: "2025-12-30" })).toContain("ne peut plus être modifiée");
    expect(checkEntry(entry("2026-01-02", repair(10)), ctx(closed), { entry_date: "2026-01-01" })).toBeNull();
  });
});

describe("the reports", () => {
  const year = [
    entry("2024-01-01", [{ account_id: "building", debit: 500_000, credit: 0 }, { account_id: "mortgage", debit: 0, credit: 400_000 }, { account_id: "capital", debit: 0, credit: 100_000 }]),
    entry("2024-06-01", [{ account_id: "cash", debit: 1000, credit: 0 }, { account_id: "rent", debit: 0, credit: 1000, allocation: allocate(1000, [{ unit_id: "a", percent: 100 }]) }]),
    entry("2025-02-01", [{ account_id: "cash", debit: 1500, credit: 0 }, { account_id: "rent", debit: 0, credit: 1500, allocation: allocate(1500, equalShares(["a", "b"])) }]),
    entry("2025-03-01", [{ account_id: "repair", debit: 300, credit: 0, allocation: allocate(300, equalShares(["a", "b", "c"])) }, { account_id: "cash", debit: 0, credit: 300 }]),
    { ...entry("2025-04-01", [{ account_id: "repair", debit: 999, credit: 0, allocation: allocate(999, [{ unit_id: "a", percent: 100 }]) }, { account_id: "cash", debit: 0, credit: 999 }]), deleted_at: "2025-04-02" },
  ];
  it("give an account line by line, from the balance carried in, and from one unit's side", () => {
    const cash = accounts.find((a) => a.code === "1110")!, rent = accounts.find((a) => a.code === "4100")!;
    const l = accountLedger(year, cash, { from: "2025-01-01", to: "2025-12-31" });
    expect(l.opening).toBe(1000);
    expect(l.rows.map((r) => [r.date, r.debit, r.credit, r.balance])).toEqual([["2025-02-01", 1500, 0, 2500], ["2025-03-01", 0, 300, 2200]]);
    expect([l.debit, l.credit, l.closing]).toEqual([1500, 300, 2200]);
    expect(l.rows[0].others).toEqual(["rent"]);
    // unit A: its part of each line, the lines not allocated to it left out
    const a = accountLedger(year, rent, { unit_id: "a" });
    expect(a.rows.map((r) => [r.date, r.credit, r.balance])).toEqual([["2024-06-01", 1000, 1000], ["2025-02-01", 750, 1750]]);
    expect(accountLedger(year, rent, { unit_id: "c" }).rows).toEqual([]);
    // a search by amount keeps the running balance of the whole account
    const s = accountLedger(year, cash, { search: "300,00 $" });
    expect(s.rows.map((r) => [r.date, r.balance])).toEqual([["2025-03-01", 2200]]);
    expect([s.credit, s.closing]).toEqual([300, 2200]);
    expect([amountOf("1 262,53"), amountOf("-40"), amountOf("loyer")]).toEqual([1262.53, 40, null]);
  });
  it("balance every account in its natural sign, removed entries left out", () => {
    const tb = trialBalance(year, accounts);
    expect(Object.fromEntries(tb.map((t) => [t.account.code, t.balance]))).toEqual({ 1110: 2200, 1310: 500_000, 2300: 400_000, 3100: 100_000, 4100: 2500, 5400: 300 });
    expect(trialBalance(year, accounts, { from: "2025-01-01", to: "2025-12-31" }).find((t) => t.account.code === "4100")!.balance).toBe(1500);
  });
  it("split income and expenses by unit, the family's unit not deductible", () => {
    const er = incomeStatement(year, accounts, units, { from: "2025-01-01", to: "2025-12-31" });
    expect(er.totals).toEqual({ revenue: 1500, expenses: 300, net: 1200, revenueDeductible: 1500, expensesDeductible: 200, netDeductible: 1300 });
    expect(er.expenses[0].byUnit).toEqual({ a: 100, b: 100, c: 100 });
    expect(er.expenses[0].personal).toBe(100);
  });
  it("make a balance sheet that balances, with the results derived", () => {
    const bs = balanceSheet(year, accounts, "2025-12-31", "2025-01-01");
    expect([bs.retained, bs.current]).toEqual([1000, 1200]);
    expect(bs.totals).toEqual({ assets: 502_200, liabilities: 400_000, equity: 102_200 });
    expect(bs.balanced).toBe(true);
  });
  it("compare each year with another source's figures, every gap kept with both amounts", () => {
    const control = { year: 2025, end: "2025-12-31", balances: { 1110: 2200, 1310: 500_000, 2300: 400_000, 3100: 100_000, 4100: 2500, 5400: 300 },
      revenue: 1500, expenses: 300, personal_revenue: 0, personal_expenses: 100 };
    const same = compareYears(year, accounts, units, [control], "bld");
    expect(same).toEqual([{ year: 2025, revenue: 1500, expenses: 300, net: 1200, personalExpenses: 100, balanced: true, gaps: [] }]);
    const other = compareYears(year, accounts, units, [{ ...control, expenses: 300.01, balances: { ...control.balances, 1110: 2199.99, 9999: 5 } }], "bld");
    expect(other[0].gaps).toEqual([
      { what: "Dépenses de l'année", books: 300, other: 300.01 },
      { what: "Solde du 1110 1110 au 2025-12-31", books: 2200, other: 2199.99 },
      { what: "Solde du 9999 au 2025-12-31", books: 0, other: 5 },
    ]);
  });
});

describe("the equity of each co-owner", () => {
  // Alex and Sam each have their down payment; the joint contributions and the results are shared equally
  const owned = [...accounts.map((a) => (a.id === "capital" ? { ...a, owner_id: "alex" } : a)),
    { ...acc("capital-sam", "3110", "capitaux"), owner_id: "sam" }, acc("joint", "3220", "capitaux")];
  const cash = (d: string, account_id: string, amount: number) => entry(d, [{ account_id: "cash", debit: amount, credit: 0 }, { account_id, debit: 0, credit: amount }]);
  const books = [
    cash("2024-01-10", "capital", 300_000), cash("2024-01-10", "capital-sam", 10_000), cash("2024-03-01", "joint", 1_000),
    entry("2024-06-01", [{ account_id: "repair", debit: 2000.01, credit: 0, allocation: allocate(2000.01, equalShares(["a", "b"])) }, { account_id: "cash", debit: 0, credit: 2000.01 }]),
    entry("2025-02-01", [{ account_id: "cash", debit: 500, credit: 0 }, { account_id: "rent", debit: 0, credit: 500, allocation: allocate(500, equalShares(["a", "b"])) }]),
  ];
  it("gives each their own accounts and half of the rest, to the cent", () => {
    const bs = balanceSheet(books, owned, "2025-12-31", "2025-01-01");
    expect(bs.balanced).toBe(true);
    const q = equityByOwner(bs, owned);
    expect(q.total).toBe(309_499.99);
    expect(q.shared).toBe(-500.01); // 1 000 joint, less the 2024 loss, plus the 2025 result
    expect(q.owners.map((o) => [o.owner_id, o.own, o.shared, o.total])).toEqual([["alex", 300_000, -250, 299_750], ["sam", 10_000, -250.01, 9_749.99]]);
    expect(Math.round(q.owners.reduce((s, o) => s + o.total, 0) * 100)).toBe(Math.round(q.total * 100));
  });
  it("names no one when no account belongs to anyone", () => {
    expect(equityByOwner(balanceSheet(books, accounts.concat(acc("joint", "3220", "capitaux"), acc("capital-sam", "3110", "capitaux")), "2025-12-31", "2025-01-01"), accounts).owners).toEqual([]);
  });
});
