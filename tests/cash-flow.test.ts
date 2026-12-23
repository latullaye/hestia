// The cash flow statement: three sections that always add up to what the current account moved by. Fictional figures.
import { describe, expect, it } from "vitest";
import { cashFlow } from "../supabase/functions/_shared/cash-flow.ts";
import { balanceSheet, cents, type JournalEntry, type LedgerAccount } from "../supabase/functions/_shared/ledger.ts";

const acc = (code: string, kind: LedgerAccount["kind"]): LedgerAccount => ({ id: `a${code}`, code, name: `Compte ${code}`, kind, parent_id: null, allocatable: false, active: true });
const accounts = [acc("1110", "actif"), acc("1200", "actif"), acc("1310", "actif"), acc("1350", "actif"), acc("1399", "actif"), acc("2100", "passif"), acc("2210", "passif"),
  acc("2250", "passif"), acc("3200", "capitaux"), acc("3220", "capitaux"), acc("3900", "capitaux"), acc("4100", "revenu"), acc("5100", "depense"), acc("5400", "depense")];
// the loan's account is numbered like a short-term one: its bank account is what makes it a loan
const bank = (kind: "courant" | "pret", code: string) => ({ id: kind, building_id: "b", code: kind, label: kind, kind, ledger_account_id: `a${code}`, active: true });
const banks = [bank("courant", "1110"), bank("pret", "2250")];
let n = 0;
// { code: amount }: a debit when positive, a credit when negative
const e = (entry_date: string, moves: Record<string, number>, extra: Partial<JournalEntry> = {}): JournalEntry => ({ id: `e${++n}`, building_id: "b", entry_date, description: `Écriture ${n}`, source: "bank", source_ref: null,
  lines: Object.entries(moves).map(([c, v]) => ({ account_id: `a${c}`, debit: Math.max(v, 0), credit: Math.max(-v, 0) })), reverses_id: null, note: null, ...extra });
const opening = e("2024-01-01", { 1110: 5_000, 1310: 400_000, 2250: -300_000, 3200: -105_000 }, { source: "opening" });
const run = (entries: JournalEntry[], extra: object = {}) => {
  const all = [opening, ...entries], f = cashFlow({ building_id: "b", entries: all, accounts, bills: [], banks, payments: [], ...extra }, 2025);
  // whatever the entries: the sections make the change in cash, and the closing cash is the balance sheet's
  expect(cents(f.operating.total) + cents(f.investing.total) + cents(f.financing.total)).toBe(cents(f.change));
  expect(f.closing).toBe(balanceSheet(all, accounts, "2025-12-31", "2025-01-01", "b").assets.find((t) => t.account.code === "1110")!.balance);
  return f;
};
const codes = (rows: { account: LedgerAccount; amount: number }[]) => rows.map((r) => [r.account.code, r.amount]);
const bill = (lines: [string, number][]) => ({ id: "bill", building_id: "b", supplier_id: "s", number: "1", issued_on: "2025-01-01", due_on: null, project_id: null, subtotal: 0, gst: 0, qst: 0, total: 0, mode: "accrual" as const,
  entry_id: null, document_url: null, note: null, lines: lines.map(([account, unit_price]) => ({ description: "x", quantity: 1, unit_price, gst: false, qst: false, account })) });
const pays = (entry_id: string) => ({ id: "p", bill_id: "bill", paid_on: "2025-01-01", amount: 1, method: "eft" as const, bank_transaction_id: null, entry_id, note: null });

describe("the cash flow statement", () => {
  it("goes from the result to the change in cash, loans and contributions in and out", () => {
    const f = run([
      e("2025-01-05", { 1110: 1_700, 4100: -1_200, 2210: -500 }), e("2025-02-01", { 5100: 900, 2250: 300, 1110: -1_200 }),
      e("2025-03-01", { 1110: 50_000, 2250: -50_000 }), e("2025-04-01", { 1310: 40_000, 1110: -40_000 }),
      e("2025-05-01", { 1110: 2_000, 3200: -2_000 }), e("2025-06-01", { 3200: 700, 1110: -700 }),
      e("2025-07-01", { 1110: 9_999, 4100: -9_999 }, { deleted_at: "2025-07-02" }), e("2026-01-01", { 1110: 50, 4100: -50 }),
    ]);
    expect(f.operating).toMatchObject({ revenue: 1_200, expenses: 900, net: 300, total: 800 });
    expect(codes(f.operating.working)).toEqual([["2210", 500]]);
    expect(codes(f.investing.rows)).toEqual([["1310", -40_000]]);
    expect(f.financing.rows.map((r) => [r.account.code, r.received, r.paid])).toEqual([["2250", 50_000, -300], ["3200", 2_000, -700]]);
    expect([f.opening, f.change, f.closing, f.first]).toEqual([5_000, 11_800, 16_800, false]);
    expect(f.nonCash).toEqual([]);
  });
  it("leaves out what an owner pays themselves, a deposit included", () => {
    const f = run([e("2025-01-05", { 5400: 80, 3200: -80 }, { source: "bill" }), e("2025-02-05", { 1310: 300, 1200: 2_000, 3200: -2_300 }, { source: "manual" }), e("2025-03-05", { 1110: 2_000, 1200: -2_000 })]);
    expect(f.operating).toMatchObject({ net: -80, paidByOwners: 80, total: 2_000 });
    expect(codes(f.operating.working)).toEqual([["1200", 2_000]]);
    expect([f.investing.rows, f.financing.rows]).toEqual([[], []]);
    expect(f.nonCash.map((x) => x.amount)).toEqual([80, 2_300]);
  });
  it("what is paid beyond a cash bill for works is owed back, not works", () => {
    const paid = e("2025-02-05", { 1350: 8_000, 2100: 500, 1110: -8_500 });
    const f = run([paid], { bills: [{ ...bill([["1350", 8_000]]), mode: "cash" as const }], payments: [pays(paid.id)] });
    expect(f.investing.total).toBe(-8_000);
    expect(f.operating.total).toBe(-500);
  });
  it("counts works when they are paid, through accounts payable too, and the repair on the same bill as operations", () => {
    const owed = e("2025-01-05", { 1350: 8_000, 5400: 2_000, 2100: -10_000 }, { source: "bill" }), paid = e("2025-02-05", { 2100: 5_000, 1110: -5_000 });
    const f = run([owed, paid], { bills: [bill([["1350", 8_000], ["5400", 2_000]])], payments: [pays(paid.id)] });
    expect(f.investing.rows.map((r) => [r.account.code, r.for_account?.code, r.amount])).toEqual([["2100", "1350", -4_000]]);
    expect(f.operating).toMatchObject({ net: -2_000, paidByOwners: 0, otherNonCash: 0, total: -1_000 });
    expect(codes(f.operating.working)).toEqual([["2100", 1_000]]); // 2 000 owed for the repair, 1 000 of it paid
  });
  it("adds depreciation back", () => {
    const f = run([e("2025-12-31", { 5400: 500, 1399: -500 }, { source: "adjustment" })]);
    expect(f.operating).toMatchObject({ net: -500, otherNonCash: 500, paidByOwners: 0, total: 0 });
    expect(f.investing.rows).toEqual([]);
  });
  it("does not call interest added to the loan paid by the owners", () => {
    const f = run([e("2025-06-30", { 5100: 120, 2250: -120 })]);
    expect(f.operating).toMatchObject({ net: -120, otherNonCash: 120, paidByOwners: 0, total: 0 });
    expect(f.financing.rows).toEqual([]);
  });
  it("keeps an adjustment that restates cash already counted, but not a correction of the past nor a reversal", () => {
    // 1 000 came in, first recorded as a joint contribution: 600 of it was rent, the rest Alex's
    const f = run([e("2025-01-05", { 1110: 1_000, 3220: -1_000 }), e("2025-12-31", { 3220: 1_000, 4100: -600, 3200: -400 }, { source: "adjustment" })]);
    expect([f.operating.net, f.operating.total]).toEqual([600, 600]);
    expect(f.financing.rows.map((r) => [r.account.code, r.received, r.paid])).toEqual([["3200", 400, 0]]);
    const past = run([e("2025-01-01", { 1310: 900, 3900: -900 }, { source: "adjustment" })]);
    expect([past.investing.total, past.financing.total, past.nonCash.length]).toEqual([0, 0, 1]);
    const own = e("2025-01-05", { 5400: 80, 3200: -80 }, { source: "bill" });
    const back = run([own, e("2025-02-05", { 5400: -80, 3200: 80 }, { source: "adjustment", reverses_id: own.id })]);
    expect([back.operating.paidByOwners, back.financing.total]).toEqual([0, 0]);
  });
  it("says so when it is the first year, or when no current account is tied to the books", () => {
    const b = { building_id: "b", entries: [opening], accounts, bills: [], banks, payments: [] };
    expect(cashFlow(b, 2024)).toMatchObject({ first: true, opening: 0, change: 5_000, closing: 5_000 });
    expect(cashFlow({ ...b, banks: [] }, 2024).cash).toEqual([]);
  });
});
