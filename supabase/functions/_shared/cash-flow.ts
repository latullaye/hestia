// The cash flow statement of a year (état des flux de trésorerie), indirect method: from the year's result to what the
// building's current account moved by, through operations, investments and financing. Pure: the app, Claude's tools, the tests.
//
// It is read entry by entry. In a balanced entry, what the cash moved by is the opposite of its other lines: each of
// those lines (credit − debit) is a flow, and the three sections always add up to the change in cash, to the cent.
//  - An entry that moves no cash and joins two sections (an owner pays a bill themselves, works billed but not yet
//    paid, depreciation) is no cash flow: it is left out of both sections and listed apart (`nonCash`).
//  - An adjustment between results and equity alone restates what earlier entries said of the same cash (a rent first
//    recorded as a contribution): it is kept, so that the statement agrees with the income statement and the balance sheet.
//  - Paying a supplier for works is an investment, even through accounts payable: the payment's bill says what it was for.
import type { Bill, BillPayment } from "./bills.ts";
import { computeLine } from "./bills.ts";
import type { BankAccount } from "./bank.ts";
import { type JournalEntry, type LedgerAccount, allocate, cents, dollars } from "./ledger.ts";

// The chart's ranges: assets under 1300 are short term (receivables), the others fixed; liabilities under 2300 are short
// term (suppliers, rents paid ahead), the others loans. A loan's own account (bank_accounts, kind « pret ») is always financing.
export const FIXED_ASSETS_FROM = "1300", LOANS_FROM = "2300";

export type FlowSection = "cash" | "operating" | "investing" | "financing";
export function flowSection(a: LedgerAccount, banks: Pick<BankAccount, "kind" | "ledger_account_id">[]): FlowSection {
  const bank = banks.filter((b) => b.ledger_account_id === a.id);
  if (bank.some((b) => b.kind === "courant")) return "cash";
  if (bank.some((b) => b.kind === "pret") || a.kind === "capitaux") return "financing";
  if (a.kind === "actif") return a.code < FIXED_ASSETS_FROM ? "operating" : "investing";
  if (a.kind === "passif") return a.code < LOANS_FROM ? "operating" : "financing";
  return "operating";
}

// for_account: the fixed asset a payment to a supplier was for (the money went through `account`, accounts payable)
export type FlowRow = { account: LedgerAccount; amount: number; for_account?: LedgerAccount };
export type FinancingRow = { account: LedgerAccount; received: number; paid: number }; // paid: negative
export type NonCash = { entry: JournalEntry; amount: number };
export type CashFlow = {
  year: number;
  cash: LedgerAccount[];                                   // the accounts that make up the cash; none: nothing to report
  first: boolean;                                          // the books' first year: its opening balances count as flows
  operating: { revenue: number; expenses: number; net: number; working: FlowRow[]; paidByOwners: number; otherNonCash: number; total: number };
  investing: { rows: FlowRow[]; total: number };
  financing: { rows: FinancingRow[]; total: number };
  opening: number; change: number; closing: number;
  nonCash: NonCash[];
};
type Input = { building_id: string; entries: JournalEntry[]; accounts: LedgerAccount[]; bills: Bill[]; banks: BankAccount[]; payments: BillPayment[] };

export function cashFlow(b: Input, year: number): CashFlow {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const banks = b.banks.filter((x) => x.building_id === b.building_id && !(x as { deleted_at?: string | null }).deleted_at);
  const byId = new Map(b.accounts.map((a) => [a.id, a])), byCode = new Map(b.accounts.map((a) => [a.code, a]));
  const section = new Map(b.accounts.map((a) => [a.id, flowSection(a, banks)]));
  const all = b.entries.filter((e) => !e.deleted_at && e.building_id === b.building_id && e.entry_date <= to);
  const entryOf = new Map(all.map((e) => [e.id, e]));
  const billOf = new Map(b.payments.filter((p) => !p.deleted_at && p.entry_id).map((p) => [p.entry_id!, b.bills.find((x) => x.id === p.bill_id && !x.deleted_at)]));

  let opening = 0, change = 0, revenue = 0, expenses = 0, paidByOwners = 0, otherNonCash = 0;
  const working = new Map<string, number>(), investing = new Map<string, { account: LedgerAccount; for_account?: LedgerAccount; v: number }>();
  const financing = new Map<string, { received: number; paid: number }>(), nonCash: NonCash[] = [];
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const invest = (account: LedgerAccount, v: number, for_account?: LedgerAccount) => {
    const k = `${account.id}:${for_account?.id ?? ""}`, row = investing.get(k) ?? { account, for_account, v: 0 };
    row.v += v; investing.set(k, row);
  };

  for (const e of all) {
    const lines = e.lines.flatMap((l) => {
      const account = byId.get(l.account_id);
      return account ? [{ account, s: section.get(account.id)!, v: cents(l.credit || 0) - cents(l.debit || 0) }] : [];
    });
    const cash = -lines.filter((l) => l.s === "cash").reduce((s, l) => s + l.v, 0);
    if (e.entry_date < from) { opening += cash; continue; }
    change += cash;
    const sum = (f: (l: (typeof lines)[number]) => boolean) => lines.filter(f).reduce((s, l) => s + l.v, 0);
    const isResult = (l: (typeof lines)[number]) => l.account.kind === "revenu" || l.account.kind === "depense";
    revenue += sum((l) => l.account.kind === "revenu"); expenses -= sum((l) => l.account.kind === "depense");

    if (!lines.some((l) => l.s === "cash") && !restates(e, lines, entryOf)) {
      const op = sum((l) => l.s === "operating"), inv = sum((l) => l.s === "investing"), fin = sum((l) => l.s === "financing");
      if (op || inv || fin) {
        nonCash.push({ entry: e, amount: dollars(Math.max(Math.abs(op), Math.abs(inv), Math.abs(fin))) });
        // The entry's effect on operations must come to nothing. Its short-term accounts give back all but what offsets
        // its own results (a bill for works and a repair: the repair stays owed); what is left of the results is adjusted.
        const r = sum(isResult), short = lines.filter((l) => l.s === "operating" && !isResult(l)), w = short.reduce((s, l) => s + l.v, 0);
        const keep = r * w < 0 ? Math.sign(w) * Math.min(Math.abs(w), Math.abs(r)) : 0;
        let give = w - keep;
        for (const l of short) {
          const back = Math.sign(l.v) === Math.sign(give) ? Math.sign(give) * Math.min(Math.abs(give), Math.abs(l.v)) : 0;
          give -= back; add(working, l.account.id, l.v - back);
        }
        // interest added to a loan is no owner's money: only equity makes it theirs
        if (sum((l) => l.account.kind === "capitaux")) paidByOwners += -r - keep; else otherNonCash += -r - keep;
        continue;
      }
    }

    // The capital part of the bill this entry pays, by fixed asset
    const bill = billOf.get(e.id);
    const parts = new Map<string, number>();
    for (const l of bill?.lines ?? []) add(parts, l.account, cents(computeLine(l).total));
    const billTotal = [...parts.values()].reduce((s, v) => s + v, 0);
    for (const l of lines) {
      if (l.s === "cash" || isResult(l)) continue;
      if (l.s === "investing") invest(l.account, l.v);
      else if (l.s === "financing") {
        // an adjustment corrects what was put in; it is not money taken out
        const row = financing.get(l.account.id) ?? { received: 0, paid: 0 };
        if (l.v > 0 || e.source === "adjustment") row.received += l.v; else row.paid += l.v;
        financing.set(l.account.id, row);
      } else if (l.account.kind === "passif" && l.v < 0 && billTotal > 0 && bill?.mode !== "cash") { // a cash bill's: what was paid beyond it
        const split = allocate(dollars(-l.v), [...parts].map(([code, v]) => ({ unit_id: code, percent: (v / billTotal) * 100 })));
        for (const p of split) {
          const target = byCode.get(p.unit_id);
          if (target && section.get(target.id) === "investing") invest(l.account, -cents(p.amount), target);
          else add(working, l.account.id, -cents(p.amount));
        }
      } else add(working, l.account.id, l.v);
    }
  }

  const code = (x: { account: LedgerAccount }, y: { account: LedgerAccount }) => x.account.code.localeCompare(y.account.code);
  const net = revenue - expenses;
  const workingRows = [...working].filter(([, v]) => v).map(([id, v]) => ({ account: byId.get(id)!, amount: dollars(v) })).sort(code);
  const investingRows = [...investing.values()].filter((x) => x.v).map(({ v, account, for_account }) => ({ account, ...(for_account ? { for_account } : {}), amount: dollars(v) })).sort(code);
  const financingRows = [...financing].filter(([, x]) => x.received || x.paid).map(([id, x]) => ({ account: byId.get(id)!, received: dollars(x.received), paid: dollars(x.paid) })).sort(code);
  const total = (xs: number[]) => xs.reduce((s, x) => s + cents(x), 0);
  return {
    year, cash: b.accounts.filter((a) => section.get(a.id) === "cash").sort((x, y) => x.code.localeCompare(y.code)),
    first: !all.some((e) => e.entry_date < from),
    operating: { revenue: dollars(revenue), expenses: dollars(expenses), net: dollars(net), working: workingRows, paidByOwners: dollars(paidByOwners), otherNonCash: dollars(otherNonCash),
      total: dollars(net + total(workingRows.map((x) => x.amount)) + paidByOwners + otherNonCash) },
    investing: { rows: investingRows, total: dollars(total(investingRows.map((x) => x.amount))) },
    financing: { rows: financingRows, total: dollars(total(financingRows.flatMap((x) => [x.received, x.paid]))) },
    opening: dollars(opening), change: dollars(change), closing: dollars(opening + change),
    nonCash: nonCash.sort((x, y) => x.entry.entry_date.localeCompare(y.entry.entry_date)),
  };
}

// An adjustment between results and equity alone. Reversing an entry that was no cash flow is none either.
function restates(e: JournalEntry, lines: { account: LedgerAccount }[], entryOf: Map<string, JournalEntry>): boolean {
  if (e.source !== "adjustment" || (e.reverses_id && entryOf.get(e.reverses_id)?.source !== "adjustment")) return false;
  return lines.every((l) => ["revenu", "depense", "capitaux"].includes(l.account.kind));
}

// What a row is called, the same words on the screen and for Claude
export const flowLabel = (r: FlowRow) => r.for_account ? `${r.for_account.name}, versé au fournisseur` : r.account.name;
export const financingLabels = (a: LedgerAccount) => a.kind === "capitaux" ? ["apports", "retraits"] : ["emprunts", "remboursements"];
