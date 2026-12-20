// Renting: what a unit owes, read from the leases and the rent the bank received (a fictional building).
import { describe, expect, it } from "vitest";
import { type BankAccount, type BankTransaction, draftEntry } from "../supabase/functions/_shared/bank.ts";
import { type BuildingUnit, type JournalEntry, type LedgerAccount, checkEntry } from "../supabase/functions/_shared/ledger.ts";
import { type Lease, accrualEntry, accrualsToMake, dueMonths, leaseOn, leaseState, prepaidToApply, splitRentPayment, tenantFor, tenantLedger } from "../supabase/functions/_shared/rent.ts";

const acc = (code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount => ({ id: `a${code}`, code, name: code, kind, parent_id: null, allocatable, active: true });
const accounts = [acc("1110", "actif"), acc("1210", "actif", true), acc("2210", "passif", true), acc("4100", "revenu", true), acc("4150", "revenu", true)];
const unit = (code: string, owner = false): BuildingUnit => ({ id: `u${code}`, building_id: "b", code, label: null, owner_occupied: owner, sort_order: 0, active: true });
const units = [unit("A"), unit("B"), unit("C", true)];
const lease = (id: string, unit_id: string, start_date: string, end_date: string | null, monthly_rent: number, extra: Partial<Lease> = {}): Lease =>
  ({ id, building_id: "b", unit_id, tenant_ids: [], start_date, end_date, monthly_rent, kind: "initial", previous_id: null, terminated_on: null,
    termination_reason: null, conditions: null, note: null, ...extra });
let n = 0;
const entry = (entry_date: string, source: string, lines: JournalEntry["lines"]): JournalEntry =>
  ({ id: `e${++n}`, building_id: "b", entry_date, description: "x", source, source_ref: null, lines, reverses_id: null, note: null });
const to = (unit_id: string, amount: number) => [{ unit_id, percent: 100, amount }];
const deposit = (date: string, unit_id: string, amount: number, account = "a1210") =>
  entry(date, "bank", [{ account_id: "a1110", debit: amount, credit: 0 }, { account_id: account, debit: 0, credit: amount, allocation: to(unit_id, amount) }]);
const check = (e: Omit<JournalEntry, "id">) => checkEntry(e, { accounts: new Map(accounts.map((a) => [a.id, a])), units, periods: [] });

describe("leases", () => {
  const leases = [lease("l1", "uA", "2025-01-01", "2025-06-30", 1000), lease("l2", "uA", "2025-07-01", "2026-06-30", 1030, { kind: "renouvellement" }),
    lease("l3", "uB", "2025-03-15", null, 900, { terminated_on: "2025-05-31" })];
  it("say which runs on a day, and in what state", () => {
    expect(leaseOn(leases, "uA", "2025-06-30")?.id).toBe("l1");
    expect(leaseOn(leases, "uA", "2025-07-01")?.id).toBe("l2");
    expect([leaseState(leases[1], "2025-06-01"), leaseState(leases[1], "2025-08-01"), leaseState(leases[2], "2025-08-01")]).toEqual(["futur", "actif", "termine"]);
  });
  it("make each month due once, at the rent of the lease in force on its first day (or the one starting during it)", () => {
    expect(dueMonths(leases, "uA", "2025-08").map((m) => [m.month, m.due])).toEqual([
      ["2025-01", 1000], ["2025-02", 1000], ["2025-03", 1000], ["2025-04", 1000], ["2025-05", 1000], ["2025-06", 1000], ["2025-07", 1030], ["2025-08", 1030]]);
    expect(dueMonths(leases, "uB", "2025-12").map((m) => m.month)).toEqual(["2025-03", "2025-04", "2025-05"]); // terminated: nothing after
  });
});

describe("what a unit owes", () => {
  const leases = [lease("l1", "uA", "2025-01-01", null, 1000)];
  it("is the months due less the rent the bank received, the oldest months paid first", () => {
    const entries = [deposit("2025-01-03", "uA", 1000, "a4100"), deposit("2025-02-05", "uA", 600), deposit("2025-03-02", "uA", 1400),
      // neither an accrual nor a credit applied is a payment
      entry("2025-03-01", "rent", [{ account_id: "a1210", debit: 1000, credit: 0, allocation: to("uA", 1000) }, { account_id: "a4100", debit: 0, credit: 1000, allocation: to("uA", 1000) }])];
    const l = tenantLedger("uA", leases, entries, accounts, "2025-04");
    expect(l.months.map((m) => [m.month, m.paid, m.state])).toEqual([["2025-01", 1000, "paye"], ["2025-02", 1000, "paye"], ["2025-03", 1000, "paye"], ["2025-04", 0, "du"]]);
    expect([l.due, l.paid, l.balance]).toEqual([4000, 3000, 1000]);
  });
  it("counts a rent discount like a payment, and a refund against", () => {
    const entries = [deposit("2025-01-03", "uA", 1100, "a2210"),
      entry("2025-01-20", "bank", [{ account_id: "a2210", debit: 100, credit: 0, allocation: to("uA", 100) }, { account_id: "a1110", debit: 0, credit: 100 }]),
      entry("2025-02-01", "manual", [{ account_id: "a4150", debit: 1000, credit: 0, allocation: to("uA", 1000) }, { account_id: "a1210", debit: 0, credit: 1000, allocation: to("uA", 1000) }])];
    expect(tenantLedger("uA", leases, entries, accounts, "2025-02").balance).toBe(0);
  });
});

describe("a rent payment", () => {
  it("keeps what is over by less than a month as a credit, and takes several months at once as rent", () => {
    expect(splitRentPayment(1210, 1000)).toEqual({ rent: 1000, overpayment: 210 });
    expect(splitRentPayment(2000, 1000)).toEqual({ rent: 2000, overpayment: 0 });
    expect(splitRentPayment(800, 1000)).toEqual({ rent: 800, overpayment: 0 });
    expect(splitRentPayment(500, 0)).toEqual({ rent: 500, overpayment: 0 });
  });
  it("is drafted from a statement line: the bank in, the receivable, the rest as paid in advance", () => {
    const bank: BankAccount = { id: "eop", building_id: "b", code: "EOP", label: "", kind: "courant", ledger_account_id: "a1110", active: true };
    const tx: BankTransaction = { id: "t1", bank_account_id: "eop", posted_on: "2025-02-03", seq: 1, description: "VIREMENT FICTIF", amount: 1210, balance: null,
      interest: null, capital: null, entry_id: null, ignored_at: null, file: null, note: null };
    const d = draftEntry(tx, { kind: "rent", unit: "A" }, { bank, banks: [bank], accounts, units, transactions: [tx], leases: [lease("l1", "uA", "2025-01-01", null, 1000)] });
    if ("error" in d) throw new Error(d.error);
    expect(d.entry.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a1110", 1210, 0], ["a1210", 0, 1000], ["a2210", 0, 210]]);
    expect(check(d.entry)).toBeNull();
    expect(draftEntry({ ...tx, amount: -50 }, { kind: "rent", unit: "A" }, { bank, banks: [bank], accounts, units, transactions: [] })).toEqual({ error: "Un remboursement de loyer se classe à la main (Autrement)." });
  });
  it("is recognized by the tenant's words on the statement", () => {
    const t = (id: string, bank_pattern: string | null, active = true) => ({ id, building_id: "b", name: id, phone: null, email: null, bank_pattern, active, note: null });
    expect(tenantFor("Virement Interac de M. FICTIF", [t("x", "AUTRE"), t("y", "fictif|Fict")])?.id).toBe("y");
    expect(tenantFor("Virement FICTIF", [t("y", "FICTIF", false)])).toBeNull();
  });
});

describe("accruals and credits", () => {
  const leases = [lease("l1", "uA", "2025-01-01", null, 1000), lease("l2", "uB", "2025-01-01", null, 800)];
  it("start at the first month accrued, never backwards, and skip what is already there", () => {
    const first = accrualEntry({ month: "2025-03", lease: leases[0], due: 1000 }, units[0], accounts);
    if ("error" in first) throw new Error(first.error);
    expect(check(first)).toBeNull();
    const made = accrualsToMake(units, leases, [{ ...first, id: "acc1" }], accounts, "2025-04");
    expect(made.map((m) => `${m.lease.unit_id} ${m.month}`)).toEqual(["uA 2025-04", "uB 2025-03", "uB 2025-04"]);
    expect(accrualsToMake(units, leases, [], accounts, "2025-04").map((m) => m.month)).toEqual(["2025-04", "2025-04"]); // nothing accrued yet: this month only
    // B's April rent went straight to revenue from the bank: April is not accrued again
    expect(accrualsToMake(units, leases, [{ ...first, id: "acc1" }, deposit("2025-04-02", "uB", 800, "a4100")], accounts, "2025-04").map((m) => `${m.lease.unit_id} ${m.month}`)).toEqual(["uA 2025-04"]);
  });
  it("apply a credit held for a unit to whole months of what it owes", () => {
    const owes = entry("2025-03-01", "rent", [{ account_id: "a1210", debit: 2000, credit: 0, allocation: to("uA", 2000) }, { account_id: "a4100", debit: 0, credit: 2000, allocation: to("uA", 2000) }]);
    const e = prepaidToApply(units[0], leases, [owes, deposit("2025-02-03", "uA", 1500, "a2210")], accounts, "2025-03-01");
    expect(e?.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a2210", 1000, 0], ["a1210", 0, 1000]]);
    expect(prepaidToApply(units[0], leases, [owes, deposit("2025-02-03", "uA", 210, "a2210")], accounts, "2025-03-01")).toBeNull();
  });
});
