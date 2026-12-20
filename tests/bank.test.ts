// The bank: Desjardins' CSV read as the statement shows it, rules by priority, entries drafted to the cent (a fictional building).
import { describe, expect, it } from "vitest";
import { type BankAccount, type BankRule, type BankTransaction, draftEntry, matchRule, parseDesjardinsCsv } from "../supabase/functions/_shared/bank.ts";
import { type BuildingUnit, type LedgerAccount, checkEntry } from "../supabase/functions/_shared/ledger.ts";

const acc = (code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount => ({ id: `a${code}`, code, name: code, kind, parent_id: null, allocatable, active: true });
const accounts = [acc("1110", "actif"), acc("1210", "actif", true), acc("2300", "passif"), acc("3200", "capitaux"), acc("5100", "depense", true), acc("5500", "depense", true)];
const unit = (code: string, sort: number, owner = false): BuildingUnit => ({ id: `u${code}`, building_id: "b", code, label: null, owner_occupied: owner, sort_order: sort, active: true });
const units = [unit("A", 1), unit("B", 2), unit("C", 3, true)];
const bank: BankAccount = { id: "eop", building_id: "b", code: "EOP", label: "Compte courant", kind: "courant", ledger_account_id: "a1110", active: true };
const loan: BankAccount = { id: "pr1", building_id: "b", code: "PR1", label: "Prêt", kind: "pret", ledger_account_id: "a2300", active: true };
const tx = (id: string, extra: Partial<BankTransaction>): BankTransaction => ({ id, bank_account_id: "eop", posted_on: "2025-07-16", seq: 1, description: "x", amount: 0,
  balance: null, interest: null, capital: null, entry_id: null, ignored_at: null, file: null, note: null, ...extra });
const rule = (name: string, pattern: string, template: BankRule["template"], priority = 100, match: BankRule["match"] = "contains"): BankRule =>
  ({ id: name, building_id: "b", name, pattern, match, template, priority, active: true });
const ctx = (transactions: BankTransaction[]) => ({ bank, banks: [bank, loan], accounts, units, transactions });
const check = (e: Parameters<typeof checkEntry>[0]) => checkEntry(e, { accounts: new Map(accounts.map((a) => [a.id, a])), units, periods: [] });

describe("Desjardins' CSV", () => {
  it("reads the 14 columns: withdrawals, deposits, and a loan's interest and capital", () => {
    const csv = [
      '"Caisse fictive","000001","EOP","2025/07/16",00004,"Paiement hypothécaire","",1200.50,,,,,,9800.00',
      '"Caisse fictive","000001","EOP","2025/07/17",00001,"Virement Interac, loyer","",,1100.00,,,,,10900.00',
      '"Caisse fictive","000001","PR1","2025/07/16",00002,"Remboursement","",,,450.25,,,750.25,199000.00',
      '"Caisse fictive","000001","EOP","date",00001,"Ligne illisible","",,,,,,,0',
    ].join("\r\n");
    const { lines, skipped } = parseDesjardinsCsv(csv);
    expect(skipped).toBe(1);
    expect(lines.map((l) => [l.account, l.posted_on, l.seq, l.amount, l.interest, l.capital])).toEqual([
      ["EOP", "2025-07-16", 4, -1200.5, null, null], ["EOP", "2025-07-17", 1, 1100, null, null], ["PR1", "2025-07-16", 2, -750.25, 450.25, 750.25]]);
  });
  it("reads the 8 columns, a signed amount", () => {
    const { lines } = parseDesjardinsCsv('"Caisse fictive","000001","EOP","2025/04/09",00006,"Virement ""spécial""",-1362.34,4749.88\n');
    expect(lines[0]).toMatchObject({ description: 'Virement "spécial"', amount: -1362.34, balance: 4749.88 });
  });
});

describe("the rules", () => {
  const rules = [rule("Tout virement", "^VIREMENT", { account: "3200" }, 50, "regex"), rule("Loyer A", "LOYER A", { account: "1210", allocation: [{ unit: "A", percent: 100 }] }, 10)];
  it("take the first that matches, by priority, case ignored", () => {
    expect(matchRule("Virement loyer a", rules)?.name).toBe("Loyer A");
    expect(matchRule("virement entre comptes", rules)?.name).toBe("Tout virement");
    expect(matchRule("Épicerie", rules)).toBeNull();
  });
  it("draft an expense split between the rented units, to the cent, and the bank's side", () => {
    const d = draftEntry(tx("t1", { amount: -100.01 }), { account: "5500", allocation: "rented" }, ctx([]));
    if ("error" in d) throw new Error(d.error);
    expect(d.entry.lines).toEqual([
      { account_id: "a5500", debit: 100.01, credit: 0, allocation: [{ unit_id: "uA", percent: 50, amount: 50.01 }, { unit_id: "uB", percent: 50, amount: 50 }] },
      { account_id: "a1110", debit: 0, credit: 100.01 }]);
    expect(check(d.entry)).toBeNull();
    expect(d.links).toEqual(["t1"]);
  });
  it("credit a deposit, and refuse a unit the building does not have", () => {
    const d = draftEntry(tx("t2", { amount: 1100 }), { account: "1210", allocation: [{ unit: "A", percent: 100 }] }, ctx([]));
    if ("error" in d) throw new Error(d.error);
    expect(d.entry.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a1210", 0, 1100], ["a1110", 1100, 0]]);
    expect(draftEntry(tx("t3", { amount: 5 }), { account: "1210", allocation: [{ unit: "Z", percent: 100 }] }, ctx([]))).toEqual({ error: "Logement inconnu dans la règle : Z." });
  });
  it("split a mortgage payment with the loan's line of the same day, and record both", () => {
    const pay = tx("t4", { amount: -1200.5 }), pr = tx("t5", { bank_account_id: "pr1", amount: -750.25, interest: 450.25, capital: 750.25 });
    const template = { kind: "mortgage" as const, interest: "5100", capital: "2300", allocation: "all" as const };
    const d = draftEntry(pay, template, ctx([pay, pr]));
    if ("error" in d) throw new Error(d.error);
    expect(d.entry.lines.map((l) => [l.account_id, l.debit, l.credit])).toEqual([["a5100", 450.25, 0], ["a2300", 750.25, 0], ["a1110", 0, 1200.5]]);
    expect(check(d.entry)).toBeNull();
    expect(d.links).toEqual(["t4", "t5"]);
    expect(draftEntry(pay, template, ctx([pay]))).toHaveProperty("error");
  });
});
