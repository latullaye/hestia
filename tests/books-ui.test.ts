// The books on a computer, the parts that are pure logic: the account search, the column filters, the drawing of the
// building and the loan's statements by year. A fictional building only.
import { describe, expect, it } from "vitest";
import { accountOptions, filterOptions, pickable } from "../src/components/AccountPicker";
import { overlaps, planOf } from "../src/lib/building-plan";
import { passes } from "../src/lib/table";
import { statementYears } from "../supabase/functions/_shared/bills.ts";

const accounts = [
  { id: "a1", code: "5400", name: "Réparations", kind: "depense" as const },
  { id: "a2", code: "1110", name: "Banque", kind: "actif" as const },
  { id: "a3", code: "5410", name: "Assurances", kind: "depense" as const },
  { id: "a4", code: "4100", name: "Loyers", kind: "revenu" as const },
];

describe("account search", () => {
  it("groups by kind, assets first, codes in order", () => {
    expect(accountOptions(accounts).map((o) => o.value)).toEqual(["1110", "4100", "5400", "5410"]);
    expect(accountOptions(accounts, "id")[0]).toMatchObject({ value: "a2", label: "1110 Banque", group: "Actif" });
  });
  it("finds by code prefix, by words in any order, without accents", () => {
    const o = accountOptions(accounts);
    expect(filterOptions(o, "54").map((x) => x.value)).toEqual(["5400", "5410"]);
    expect(filterOptions(o, "assur").map((x) => x.value)).toEqual(["5410"]);
    expect(filterOptions(o, "REPARATIONS").map((x) => x.value)).toEqual(["5400"]);
    expect(filterOptions(o, "depenses 541").map((x) => x.value)).toEqual(["5410"]); // the group counts too
    expect(filterOptions(o, "")).toHaveLength(4);
  });
  it("finds by what the account is for (its note)", () => {
    const o = accountOptions([...accounts, { id: "a9", code: "5500", name: "Entretien", kind: "depense" as const, note: "Plombier, peinture" }]);
    expect(filterOptions(o, "plombier").map((x) => x.value)).toEqual(["5500"]);
  });
  it("offers the active accounts, and the inactive one a form already holds", () => {
    const all = [{ code: "1330", active: false }, { code: "1340", active: false }, { code: "5400", active: true }];
    expect(pickable(all).map((a) => a.code)).toEqual(["5400"]);
    expect(pickable(all, ["1330", null]).map((a) => a.code)).toEqual(["1330", "5400"]);
  });
  it("puts a code that begins with the query first", () => {
    const o = [{ value: "x", label: "9000 Compte 41" }, { value: "y", label: "4100 Loyers" }];
    expect(filterOptions(o, "41").map((x) => x.value)).toEqual(["y", "x"]);
  });
});

describe("column filters", () => {
  it("amounts: operators, ranges, digits", () => {
    expect(passes(150, ">100", "number")).toBe(true);
    expect(passes(50, ">100", "number")).toBe(false);
    expect(passes(50, "<=50", "number")).toBe(true);
    expect(passes(1262.53, "=1262,53", "number")).toBe(true);
    expect(passes(150, "100:200", "number")).toBe(true);
    expect(passes(250, "100:200", "number")).toBe(false);
    expect(passes(250, "100:", "number")).toBe(true);
    expect(passes(-84.2, "84,2", "number")).toBe(true);
    expect(passes(null, "1", "number")).toBe(false);
    expect(passes(null, "", "number")).toBe(true);
  });
  it("dates: a month, a range, a bound", () => {
    expect(passes("2025-07-14", "2025-07", "date")).toBe(true);
    expect(passes("2025-08-01", "2025-07", "date")).toBe(false);
    expect(passes("2025-03-31", "2025-01-01:2025-03", "date")).toBe(true);
    expect(passes("2025-04-01", "2025-01-01:2025-03-31", "date")).toBe(false);
    expect(passes("2025-07-01", ">2025-06-30", "date")).toBe(true);
  });
  it("text: every word, accents ignored", () => {
    expect(passes("Hydro-Québec facture", "quebec hydro")).toBe(true);
    expect(passes("Hydro-Québec facture", "quebec gaz")).toBe(false);
  });
});

describe("drawing of the building", () => {
  const u = (id: string, sort_order: number, p: { plan_floor?: number; plan_col?: number; plan_span?: number } = {}) => ({ id, sort_order, ...p });
  it("without places: two a floor from the top, the last alone across the ground floor", () => {
    const plan = planOf([u("C", 3), u("A", 1), u("B", 2)]);
    expect(plan.floors).toBe(2);
    expect(plan.cols).toBe(2);
    expect(plan.cells.map((c) => [c.unit.id, c.floor, c.col, c.span])).toEqual([["A", 2, 1, 1], ["B", 2, 2, 1], ["C", 1, 1, 2]]);
    expect(overlaps(plan)).toEqual([]);
  });
  it("one unit takes the whole building; none gives an empty drawing", () => {
    expect(planOf([u("A", 1)]).cells[0]).toMatchObject({ floor: 1, col: 1, span: 1 });
    expect(planOf([]).floors).toBe(0);
  });
  it("with places: the given ones, the others outside, overlaps found", () => {
    const plan = planOf([u("A", 1, { plan_floor: 2, plan_col: 1 }), u("B", 2, { plan_floor: 1, plan_col: 1, plan_span: 3 }), u("C", 3), u("D", 4, { plan_floor: 1, plan_col: 2 })]);
    expect(plan.floors).toBe(2);
    expect(plan.cols).toBe(3);
    expect(plan.outside.map((x) => x.id)).toEqual(["C"]);
    expect(overlaps(plan).map(([a, b]) => [a.id, b.id])).toEqual([["B", "D"]]);
  });
});

describe("the loan's statements by year", () => {
  it("sums interest and capital, takes each loan's last balance", () => {
    const line = (posted_on: string, seq: number, interest: number, capital: number, balance: number, bank_account_id = "L1") =>
      ({ posted_on, seq, interest, capital, balance, bank_account_id });
    const y = statementYears([
      line("2025-01-15", 1, -300, -700, -99300), line("2025-12-15", 2, -290.5, -709.5, -91000.25),
      line("2025-12-15", 1, -10, -20, -91709.75), line("2025-12-01", 1, -50, -50, -20000, "L2"),
      line("2026-01-15", 1, -280, -720, -90280.25),
    ]);
    expect(y.get(2025)).toEqual({ interest: 650.5, capital: 1479.5, balance: 111000.25 });
    expect(y.get(2026)).toEqual({ interest: 280, capital: 720, balance: 90280.25 });
  });
});
