// Suppliers' bills, their payments, the DPA and the mortgage rates (a fictional building).
import { describe, expect, it } from "vitest";
import { type Bill, type BillPayment, type CapitalProject, type CcaClass, type MortgageRate, type Supplier, billEntry, billState, ccaSchedule, rentalShare, computeLine,
  computeTotals, expenseTotals, mortgageYears, paymentEntry, projectCost, projectExpenses, rateOn, supplierFor } from "../supabase/functions/_shared/bills.ts";
import { type BuildingUnit, type JournalEntry, type LedgerAccount, checkEntry } from "../supabase/functions/_shared/ledger.ts";

const acc = (code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount => ({ id: `a${code}`, code, name: code, kind, parent_id: null, allocatable, active: true });
const accounts = [acc("1110", "actif"), acc("1310", "actif"), acc("2100", "passif"), acc("3220", "capitaux"), acc("5200", "depense", true), acc("5300", "depense", true)];
const unit = (code: string, owner = false, sort_order = 0): BuildingUnit => ({ id: `u${code}`, building_id: "b", code, label: null, owner_occupied: owner, sort_order, active: true });
const units = [unit("A", false, 1), unit("B", false, 2), unit("C", true, 3)];
const ctx = { accounts, units };
const check = (e: Omit<JournalEntry, "id">) => checkEntry(e, { accounts: new Map(accounts.map((a) => [a.id, a])), units, periods: [] });
const supplier: Supplier = { id: "s1", building_id: "b", name: "Plomberie Fictive", contact: null, phone: null, email: null, address: null,
  bank_pattern: "PLOMB FICT|PLOMBERIE F", default_account: "5200", has_bills: true, active: true, note: null };
const bill = (extra: Partial<Bill> = {}): Bill => {
  const lines = extra.lines ?? [
    { description: "Réparation", quantity: 1, unit_price: 100, gst: true, qst: true, account: "5200", allocation: [{ unit: "A", percent: 100 }] },
    { description: "Pièces", quantity: 3, unit_price: 10.01, gst: false, qst: false, account: "5300" }, // shared by all three
  ];
  return { id: "f1", building_id: "b", supplier_id: "s1", number: "F-12", issued_on: "2025-03-04", due_on: null, project_id: null, lines,
    ...computeTotals(lines), mode: "cash", entry_id: null, document_url: null, note: null, ...extra };
};
const pay = (id: string, amount: number, extra: Partial<BillPayment> = {}): BillPayment =>
  ({ id, bill_id: "f1", paid_on: "2025-03-20", amount, method: "eft", bank_transaction_id: null, entry_id: null, note: null, ...extra });

describe("taxes", () => {
  it("are computed line by line, to the cent", () => {
    expect(computeLine({ quantity: 1, unit_price: 100, gst: true, qst: true })).toEqual({ subtotal: 100, gst: 5, qst: 9.98, total: 114.98 });
    expect(computeLine({ quantity: 2, unit_price: 0.335, gst: true, qst: false })).toEqual({ subtotal: 0.67, gst: 0.03, qst: 0, total: 0.7 });
    expect(computeTotals(bill().lines)).toEqual({ subtotal: 130.03, gst: 5, qst: 9.98, total: 145.01 });
  });
});

describe("a bill's entries", () => {
  it("accrual: the expenses on its date, split between the units, against accounts payable", () => {
    const e = billEntry(bill({ mode: "accrual" }), supplier, ctx);
    if ("error" in e) throw new Error(e.error);
    expect(check(e)).toBeNull();
    expect(e.entry_date).toBe("2025-03-04");
    expect(e.source_ref).toBe("bill:f1");
    expect(e.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a5200", 114.98, 0], ["a5300", 30.03, 0], ["a2100", 0, 145.01]]);
    expect(e.lines[1].allocation?.map((a) => a.amount)).toEqual([10.01, 10.01, 10.01]);
  });
  it("cash, paid too much: the excess is owed back by the supplier, not an expense", () => {
    const over = paymentEntry(bill(), pay("p1", 200), supplier, "a1110", ctx);
    if ("error" in over) throw new Error(over.error);
    expect(check(over)).toBeNull();
    expect(over.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a5200", 114.98, 0], ["a5300", 30.03, 0], ["a2100", 54.99, 0], ["a1110", 0, 200]]);
    // the second payment: what was left first, then the excess; a bill already paid takes nothing more
    const rest = paymentEntry(bill(), pay("p2", 50), supplier, "a1110", ctx, 100), all = paymentEntry(bill(), pay("p3", 50), supplier, "a1110", ctx, 145.01);
    if ("error" in rest || "error" in all) throw new Error("refused");
    expect(rest.lines.filter((l) => l.account_id === "a2100").map((l) => l.debit)).toEqual([4.99]);
    expect(check(rest)).toBeNull();
    expect(all.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a2100", 50, 0], ["a1110", 0, 50]]);
  });
  it("accrual payment settles accounts payable", () => {
    const e = paymentEntry(bill({ mode: "accrual" }), pay("p1", 145.01), supplier, "a1110", ctx);
    if ("error" in e) throw new Error(e.error);
    expect(check(e)).toBeNull();
    expect(e.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a2100", 145.01, 0], ["a1110", 0, 145.01]]);
  });
  it("cash: a part payment records the expenses in proportion, each unit's share kept", () => {
    const e = paymentEntry(bill(), pay("p1", 50), supplier, "a1110", ctx);
    if ("error" in e) throw new Error(e.error);
    expect(check(e)).toBeNull();
    const debits = e.lines.filter((l) => l.debit > 0);
    expect(debits.reduce((s, l) => s + Math.round(l.debit * 100), 0)).toBe(5000);
    expect(debits.map((l) => l.account_id)).toEqual(["a5200", "a5300"]);
    expect(e.lines.at(-1)).toMatchObject({ account_id: "a1110", credit: 50 });
  });
  it("paid by the owners themselves: their contributions, not the bank", () => {
    const e = paymentEntry(bill(), pay("p1", 145.01, { method: "contrib_conjointes" }), supplier, null, ctx);
    if ("error" in e) throw new Error(e.error);
    expect(check(e)).toBeNull();
    expect(e.lines.at(-1)).toMatchObject({ account_id: "a3220", credit: 145.01 });
  });
  it("say what is missing rather than guess", () => {
    expect(paymentEntry(bill(), pay("p1", 10), supplier, null, ctx)).toEqual({ error: "Choisis le compte d'où part le paiement." });
    const bad = bill({ lines: [{ description: "x", quantity: 1, unit_price: 5, gst: false, qst: false, account: "9999" }] });
    expect(billEntry({ ...bad, mode: "accrual" }, supplier, ctx)).toEqual({ error: "Ligne 1 : compte 9999 inconnu." });
  });
});

describe("a bill's state", () => {
  it("follows its payments (removed ones left out)", () => {
    const b = bill();
    expect(billState(b, []).state).toBe("a_payer");
    expect(billState(b, [pay("p1", 100), pay("p2", 45.01, { deleted_at: "2025-04-01" })])).toEqual({ paid: 100, left: 45.01, state: "partielle" });
    expect(billState(b, [pay("p1", 100), pay("p2", 45.01)]).state).toBe("payee");
    expect(billState(b, [pay("p1", 150)]).state).toBe("trop_payee");
  });
  it("finds the supplier a withdrawal reads like", () => {
    expect(supplierFor("Paiement PLOMBERIE F 0042", [supplier])?.id).toBe("s1");
    expect(supplierFor("Hydro", [supplier])).toBeNull();
  });
});

describe("DPA", () => {
  const project = (id: string, fiscal_year: number, cost: number | null, extra: Partial<CapitalProject> = {}): CapitalProject =>
    ({ id, building_id: "b", name: id, contractor: null, status: "termine", classification: "capital", cca_class: "cl1", fiscal_year, account: "1310",
      budget: null, cost, start_date: null, end_date: null, note: null, ...extra });
  const cls: CcaClass = { id: "c1", building_id: "b", code: "cl1", label: "Classe 1", rate: 0.04, start_year: 2024, opening_ucc: 100_000, claims: { "2024": 4000 }, note: null };
  it("takes the rate on the balance plus half the year's additions, and the claim lowers the balance", () => {
    const projects = [project("toit", 2025, 20_000), project("reparation", 2025, 5000, { classification: "reparation" }), project("annule", 2025, 9000, { status: "annule" }),
      project("fenetres", 2025, null)];
    const bills = [bill({ id: "f9", project_id: "fenetres", lines: [{ description: "Fenêtres", quantity: 1, unit_price: 10_000, gst: false, qst: false, account: "1310" }] })];
    expect(projectCost(projects[3], bills)).toBe(10_000);
    const s = ccaSchedule(cls, projects, bills, 2025);
    expect(s[0]).toEqual({ year: 2024, opening: 100_000, cost: 0, additions: 0, base: 100_000, max: 4000, claimed: 4000, closing: 96_000 });
    expect(s[1]).toEqual({ year: 2025, opening: 96_000, cost: 30_000, additions: 30_000, base: 111_000, max: 4440, claimed: null, closing: 126_000 });
  });
  it("only the rented part of the works enters the class", () => {
    const unit = (id: string, owner_occupied = false, active = true): BuildingUnit => ({ id, building_id: "b", code: id, label: null, owner_occupied, sort_order: 0, active });
    const units = [unit("A"), unit("B"), unit("C"), unit("D"), unit("E", true), unit("F", false, false)];
    expect(rentalShare(units, "b")).toBe(0.8);
    expect(rentalShare(units.filter((u) => !u.owner_occupied), "b")).toBe(1);
    expect(rentalShare([unit("A"), unit("B"), unit("C", true)], "b")).toBe(0.666667);
    const s = ccaSchedule(cls, [project("toit", 2025, 20_000)], [], 2025, 0.8);
    expect(s[1]).toEqual({ year: 2025, opening: 96_000, cost: 20_000, additions: 16_000, base: 104_000, max: 4160, claimed: null, closing: 112_000 });
  });
});

describe("mortgage rates", () => {
  const r = (start_date: string, rate: number, loan = "PR1"): MortgageRate =>
    ({ id: start_date + loan, building_id: "b", loan, start_date, prime_rate: null, discount: null, rate, payment: null, frequency: null, note: null });
  it("the rate on a day is the last one started", () => {
    const rates = [r("2024-01-01", 5), r("2024-06-05", 4.75), r("2024-03-01", 9, "PR2")];
    expect(rateOn(rates, "PR1", "2024-06-04")?.rate).toBe(5);
    expect(rateOn(rates, "PR1", "2024-06-05")?.rate).toBe(4.75);
    expect(rateOn(rates, "PR1", "2023-12-31")).toBeNull();
  });
});

describe("the mortgage in the books", () => {
  it("gives each year's interest, capital repaid and balance", () => {
    const books = [...accounts, acc("2300", "passif"), acc("5100", "depense", true)];
    const e = (entry_date: string, lines: JournalEntry["lines"]): JournalEntry =>
      ({ id: entry_date, building_id: "b", entry_date, description: "x", source: "bank", source_ref: null, lines, reverses_id: null, note: null });
    const entries = [e("2024-01-01", [{ account_id: "a1310", debit: 1000, credit: 0 }, { account_id: "a2300", debit: 0, credit: 1000 }]),
      e("2024-02-01", [{ account_id: "a2300", debit: 100, credit: 0 }, { account_id: "a5100", debit: 20, credit: 0 }, { account_id: "a1110", debit: 0, credit: 120 }]),
      e("2025-02-01", [{ account_id: "a2300", debit: 150, credit: 0 }, { account_id: "a5100", debit: 15.5, credit: 0 }, { account_id: "a1110", debit: 0, credit: 165.5 }])];
    expect(mortgageYears(entries, books, "b")).toEqual([
      { year: 2024, interest: 20, repaid: 100, borrowed: 1000, balance: 900 }, { year: 2025, interest: 15.5, repaid: 150, borrowed: 0, balance: 750 }]);
  });
});

describe("tracking of the works", () => {
  const project = (id: string, extra: Partial<CapitalProject> = {}): CapitalProject =>
    ({ id, building_id: "b", name: id, contractor: null, status: "en_cours", classification: "capital", cca_class: "cl1", fiscal_year: 2025, account: "1310",
      budget: null, cost: null, start_date: null, end_date: null, note: null, ...extra });
  // The contractor's bill: the work (capital) with its 10 % fee and the taxes, and a temporary repair (current) for other works
  const works = bill({ id: "f2", number: "024-231", project_id: "balcons", lines: [
    { description: "Réfection des balcons", quantity: 1, unit_price: 1000, gst: true, qst: true, account: "1310" },
    { description: "Frais de gestion 10 %", quantity: 1, unit_price: 100, gst: true, qst: true, account: "1310", fee: true },
    { description: "Réparation temporaire", quantity: 1, unit_price: 50, gst: false, qst: false, account: "5200", project_id: "fondations", allocation: "all" },
  ] });
  // A permit, a cost that comes with the works, booked as an expense
  const permit = bill({ id: "f3", number: "P-1", issued_on: "2025-02-01", lines: [
    { description: "Permis", quantity: 1, unit_price: 300, gst: false, qst: false, account: "5300", project_id: "balcons", cost_kind: "accessoire" }] });
  const other = bill({ id: "f4" }); // no works: left out

  it("gives one row per bill and works, split by kind and by capital or current, adding up to the bill", () => {
    const rows = projectExpenses([works, permit, other, bill({ id: "f5", project_id: "balcons", deleted_at: "2025-05-01" })], [supplier], accounts);
    expect(rows.map((r) => [r.bill.id, r.project_id, r.kind, r.capital, r.description, r.ht, r.fee, r.taxes, r.total])).toEqual([
      ["f3", "balcons", "accessoire", false, "Permis", 300, 0, 0, 300],
      ["f2", "balcons", "travaux", true, "Réfection des balcons", 1000, 100, 164.73, 1264.73],
      ["f2", "fondations", "travaux", false, "Réparation temporaire", 50, 0, 0, 50],
    ]);
    expect(rows[0].supplier).toBe("Plomberie Fictive");
    expect(rows.filter((r) => r.bill.id === "f2").reduce((s, r) => s + r.total, 0)).toBeCloseTo(works.total, 2);
    expect(expenseTotals(rows)).toEqual({ ht: 1350, fee: 100, taxes: 164.73, total: 1614.73, capital: 1264.73, current: 350, count: 2 });
  });
  it("counts a project's lines, and only its capital lines in the DPA", () => {
    const balcons = project("balcons"), bills = [works, permit];
    expect(projectCost(balcons, bills)).toBe(1564.73);
    expect(projectCost(balcons, bills, accounts)).toBe(1264.73);
    expect(projectCost(project("fondations"), bills)).toBe(50);
    expect(projectCost(project("balcons", { cost: 2000 }), bills, accounts)).toBe(2000); // given by hand
    const cls: CcaClass = { id: "c1", building_id: "b", code: "cl1", label: "Classe 1", rate: 0.04, start_year: 2025, opening_ucc: 0, claims: {}, note: null };
    expect(ccaSchedule(cls, [balcons], bills, 2025, 1, accounts)[0].cost).toBe(1264.73);
    expect(ccaSchedule(cls, [balcons], bills, 2025)[0].cost).toBe(1564.73);
  });
});
