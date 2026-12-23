// Suppliers and their bills, works and the capital cost allowance (DPA), the mortgage's rates. Pure: the app offline,
// Claude's tools, the tests. A bill is one row with its lines (like an entry); its taxes are computed here, line by line.
// The building is not registered for GST/QST: the taxes stay in the cost, on the line's own account.
import { type RuleAllocation, sharesFor } from "./bank.ts";
import { type Allocation, type AllocationKey, type BuildingUnit, type EntryLine, type JournalEntry, type LedgerAccount, allocate, cents, dollars, equalShares } from "./ledger.ts";

export const GST_RATE = 0.05;
export const QST_RATE = 0.09975;
export const PAYABLE = "2100"; // accounts payable
export const JOINT_CONTRIBUTIONS = "3220"; // paid by the owners themselves: no cash moves

export type Supplier = { id: string; building_id: string; name: string; contact: string | null; phone: string | null; email: string | null; address: string | null;
  bank_pattern: string | null; default_account: string | null; has_bills: boolean; active: boolean; note: string | null; deleted_at?: string | null };
// A line may name its own works (project_id, else the bill's), say whether it is the work itself or a cost that comes with
// it (cost_kind: permits, plans, an appraisal), and be the contractor's management fee (fee): the tracking of the works
// (projectExpenses) reads them. Whether it is a capital expense or a current one is its account's kind, never stored.
export type CostKind = "travaux" | "accessoire";
export type BillLine = { description: string; quantity: number; unit_price: number; gst: boolean; qst: boolean; gst_rate?: number; qst_rate?: number;
  account: string; allocation?: RuleAllocation; project_id?: string | null; cost_kind?: CostKind; fee?: boolean };
export type Bill = {
  id: string; building_id: string; supplier_id: string; number: string | null; issued_on: string; due_on: string | null; project_id: string | null;
  lines: BillLine[]; subtotal: number; gst: number; qst: number; total: number; mode: "accrual" | "cash"; entry_id: string | null;
  document_url: string | null; note: string | null; deleted_at?: string | null;
};
export type PaymentMethod = "interac" | "check" | "eft" | "cash" | "card" | "other" | "contrib_conjointes";
export type BillPayment = { id: string; bill_id: string; paid_on: string; amount: number; method: PaymentMethod; bank_transaction_id: string | null;
  entry_id: string | null; note: string | null; deleted_at?: string | null };
export type CapitalProject = {
  id: string; building_id: string; name: string; contractor: string | null; status: "en_cours" | "termine" | "annule";
  classification: "reparation" | "amelioration" | "capital"; cca_class: string | null; fiscal_year: number | null; account: string | null;
  budget: number | null; cost: number | null; start_date: string | null; end_date: string | null; note: string | null; deleted_at?: string | null;
};
export type CcaClass = { id: string; building_id: string; code: string; label: string; rate: number; start_year: number; opening_ucc: number;
  claims: Record<string, number>; note: string | null; deleted_at?: string | null };
export type MortgageRate = { id: string; building_id: string; loan: string; start_date: string; prime_rate: number | null; discount: number | null; rate: number;
  payment: number | null; frequency: "hebdomadaire" | "aux_deux_semaines" | "mensuel" | null; note: string | null; deleted_at?: string | null };

// The DPA classes a rental building meets (the rate is the yearly maximum on the declining balance)
export const CCA_CLASSES = [
  { code: "cl1", label: "Classe 1 : bâtiments (après 1987)", rate: 0.04 },
  { code: "cl3", label: "Classe 3 : bâtiments (avant 1988)", rate: 0.05 },
  { code: "cl6", label: "Classe 6 : bâtiments de bois, clôtures", rate: 0.1 },
  { code: "cl8", label: "Classe 8 : matériel, appareils", rate: 0.2 },
  { code: "cl10", label: "Classe 10 : véhicules", rate: 0.3 },
  { code: "cl17", label: "Classe 17 : stationnement, asphalte", rate: 0.08 },
] as const;

const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);

// ---------- Taxes ----------
export function computeLine(l: Pick<BillLine, "quantity" | "unit_price" | "gst" | "qst" | "gst_rate" | "qst_rate">) {
  const subtotal = cents((Number(l.quantity) || 0) * (Number(l.unit_price) || 0));
  const gst = l.gst ? Math.round(subtotal * (l.gst_rate ?? GST_RATE)) : 0, qst = l.qst ? Math.round(subtotal * (l.qst_rate ?? QST_RATE)) : 0;
  return { subtotal: dollars(subtotal), gst: dollars(gst), qst: dollars(qst), total: dollars(subtotal + gst + qst) };
}
export function computeTotals(lines: BillLine[]) {
  let subtotal = 0, gst = 0, qst = 0;
  for (const l of lines) { const c = computeLine(l); subtotal += cents(c.subtotal); gst += cents(c.gst); qst += cents(c.qst); }
  return { subtotal: dollars(subtotal), gst: dollars(gst), qst: dollars(qst), total: dollars(subtotal + gst + qst) };
}

// ---------- Entries ----------
type Ctx = { accounts: LedgerAccount[]; units: BuildingUnit[]; keys?: AllocationKey[] };
type Group = { account: LedgerAccount; total: number; perUnit: Map<string, number>; memo: string[] }; // cents

// The bill's lines grouped by account, each line split between its units (taxes included)
function groups(bill: Bill, ctx: Ctx): Group[] | string {
  const out = new Map<string, Group>();
  for (const [i, l] of bill.lines.entries()) {
    const acc = ctx.accounts.find((a) => a.code === l.account);
    if (!acc) return `Ligne ${i + 1} : compte ${l.account} inconnu.`;
    const amount = computeLine(l).total;
    const g = out.get(acc.id) ?? { account: acc, total: 0, perUnit: new Map<string, number>(), memo: [] as string[] };
    g.total += cents(amount); g.memo.push(l.description);
    if (acc.allocatable) {
      const shares = sharesFor(l.allocation, ctx.units, bill.building_id, ctx.keys);
      if (typeof shares === "string") return `Ligne ${i + 1} : ${shares}`;
      if (!shares.length) return `Ligne ${i + 1} : aucun logement à qui la répartir.`;
      for (const a of allocate(amount, shares)) g.perUnit.set(a.unit_id, (g.perUnit.get(a.unit_id) ?? 0) + cents(a.amount));
    }
    out.set(acc.id, g);
  }
  return [...out.values()];
}

// Amounts by unit (cents) as an allocation: zero shares left out, percents to four decimals adding up to 100
function asAllocation(perUnit: Map<string, number>, total: number): Allocation[] {
  const rows = [...perUnit].filter(([, c]) => c > 0);
  if (!rows.length || total <= 0) return [];
  const pct = rows.map(([, c]) => Math.round((c / total) * 1_000_000) / 10_000);
  pct[0] = Math.round((100 - pct.slice(1).reduce((s, x) => s + x, 0)) * 10_000) / 10_000;
  return rows.map(([unit_id, c], i) => ({ unit_id, percent: pct[i], amount: dollars(c) }));
}

// Scales a group to an amount (a part payment of a cash bill): its units' shares kept, to the cent
function scaled(g: Group, amount: number): EntryLine {
  const line: EntryLine = { account_id: g.account.id, debit: dollars(amount), credit: 0, memo: g.memo.join(" · ").slice(0, 200) };
  if (!g.account.allocatable) return line;
  const full = asAllocation(g.perUnit, g.total);
  return { ...line, allocation: amount === g.total ? full : allocate(dollars(amount), full.map(({ unit_id, percent }) => ({ unit_id, percent }))) };
}

const draft = (bill: Bill, entry_date: string, description: string, source_ref: string, lines: EntryLine[]): Omit<JournalEntry, "id"> =>
  ({ building_id: bill.building_id, entry_date, description, source: "bill", source_ref, lines, reverses_id: null, note: null });

// An accrual bill, recorded on its date: its expenses (or the asset of works) against accounts payable
export function billEntry(bill: Bill, supplier: Supplier | undefined, ctx: Ctx): Omit<JournalEntry, "id"> | { error: string } {
  const gs = groups(bill, ctx);
  if (typeof gs === "string") return { error: gs };
  const payable = ctx.accounts.find((a) => a.code === PAYABLE);
  if (!payable) return { error: `Compte ${PAYABLE} (fournisseurs) introuvable.` };
  const total = gs.reduce((s, g) => s + g.total, 0);
  return draft(bill, bill.issued_on, `Facture ${bill.number ?? ""} ${supplier?.name ?? ""}`.replace(/\s+/g, " ").trim(), `bill:${bill.id}`,
    [...gs.map((g) => scaled(g, g.total)), { account_id: payable.id, debit: 0, credit: dollars(total) }]);
}

// A payment's entry. The money leaves the bank (its ledger account), or, paid by the owners themselves, goes to their
// contributions. Accrual: accounts payable is settled. Cash: the expenses are recorded now, in proportion to what is paid,
// up to what was left (`paidBefore`: the bill's other payments). What is paid beyond the bill is no expense: the supplier
// owes it back, so it sits in accounts payable, as an accrual bill paid twice would leave it.
export function paymentEntry(bill: Bill, p: Pick<BillPayment, "id" | "paid_on" | "amount" | "method">, supplier: Supplier | undefined, bankAccountId: string | null,
  ctx: Ctx, paidBefore = 0): Omit<JournalEntry, "id"> | { error: string } {
  const from = p.method === "contrib_conjointes" ? ctx.accounts.find((a) => a.code === JOINT_CONTRIBUTIONS) : ctx.accounts.find((a) => a.id === bankAccountId);
  if (!from) return { error: p.method === "contrib_conjointes" ? `Compte ${JOINT_CONTRIBUTIONS} introuvable.` : "Choisis le compte d'où part le paiement." };
  const amount = cents(p.amount), what = `Paiement facture ${bill.number ?? ""} ${supplier?.name ?? ""}`.replace(/\s+/g, " ").trim();
  if (amount <= 0) return { error: "Le montant doit être positif." };
  if (bill.mode === "accrual") {
    const payable = ctx.accounts.find((a) => a.code === PAYABLE);
    if (!payable) return { error: `Compte ${PAYABLE} (fournisseurs) introuvable.` };
    return draft(bill, p.paid_on, what, `bill-payment:${p.id}`, [{ account_id: payable.id, debit: dollars(amount), credit: 0 }, { account_id: from.id, debit: 0, credit: dollars(amount) }]);
  }
  const gs = groups(bill, ctx);
  if (typeof gs === "string") return { error: gs };
  const total = gs.reduce((s, g) => s + g.total, 0);
  if (total <= 0) return { error: "La facture n'a pas de montant." };
  // the payment split between the accounts like the bill (largest remainders, to the cent)
  const due = Math.min(amount, Math.max(0, total - cents(paidBefore))), over = amount - due;
  const payable = over ? ctx.accounts.find((a) => a.code === PAYABLE) : undefined;
  if (over && !payable) return { error: `Compte ${PAYABLE} (fournisseurs) introuvable.` };
  const parts = allocate(dollars(due), gs.map((g, i) => ({ unit_id: String(i), percent: (g.total / total) * 100 })));
  const lines = gs.map((g, i) => scaled(g, cents(parts[i].amount))).filter((l) => l.debit > 0);
  return draft(bill, p.paid_on, what, `bill-payment:${p.id}`, [...lines,
    ...(payable ? [{ account_id: payable.id, debit: dollars(over), credit: 0, memo: "Payé en trop, à récupérer du fournisseur" }] : []), { account_id: from.id, debit: 0, credit: dollars(amount) }]);
}

export type BillState = { paid: number; left: number; state: "a_payer" | "partielle" | "payee" | "trop_payee" };
export function billState(bill: Bill, payments: BillPayment[]): BillState {
  const paid = live(payments).filter((p) => p.bill_id === bill.id).reduce((s, p) => s + cents(p.amount), 0), total = cents(bill.total);
  return { paid: dollars(paid), left: dollars(total - paid), state: paid === 0 && total > 0 ? "a_payer" : paid < total ? "partielle" : paid === total ? "payee" : "trop_payee" };
}

// The supplier whose withdrawals a statement line reads like
export function supplierFor(description: string, suppliers: Supplier[]): Supplier | null {
  const d = description.toUpperCase();
  return live(suppliers).filter((s) => s.active && s.bank_pattern).find((s) =>
    s.bank_pattern!.split("|").map((p) => p.trim().toUpperCase()).some((p) => p && d.includes(p))) ?? null;
}

// ---------- Works and DPA ----------
// The works a line belongs to: its own, else its bill's
export const lineProject = (bill: Pick<Bill, "project_id">, line: Pick<BillLine, "project_id">): string | null => line.project_id || bill.project_id || null;
// A capital expense: a line booked to an asset account (the works go into the building's cost); otherwise a current one
const isCapital = (code: string, accounts: LedgerAccount[]) => accounts.find((a) => a.code === code)?.kind === "actif";

// What a project cost: given by hand, or the total of the lines that name it (all of them, or only the capital ones)
export function projectCost(p: CapitalProject, bills: Bill[], capitalOnly?: LedgerAccount[]): number {
  if (p.cost != null) return p.cost;
  let total = 0;
  for (const b of live(bills)) for (const l of b.lines)
    if (lineProject(b, l) === p.id && (!capitalOnly || isCapital(l.account, capitalOnly))) total += cents(computeLine(l).total);
  return dollars(total);
}

// The tracking of the works, as the family kept it in a spreadsheet: one row per bill and works, split when the same bill
// holds the work and a cost that comes with it, or a capital part and a current one. The amounts: before taxes (the
// management fee apart), the fee, the taxes, the total; the rows of a bill add up to its total.
export type ProjectExpense = {
  key: string; bill: Bill; supplier: string; project_id: string; kind: CostKind; capital: boolean; description: string; accounts: string[];
  ht: number; fee: number; taxes: number; total: number;
};
export function projectExpenses(bills: Bill[], suppliers: Pick<Supplier, "id" | "name">[], accounts: LedgerAccount[]): ProjectExpense[] {
  const out: ProjectExpense[] = [];
  for (const b of live(bills)) {
    const rows = new Map<string, ProjectExpense & { words: string[] }>();
    for (const l of b.lines) {
      const project_id = lineProject(b, l);
      if (!project_id) continue;
      const kind: CostKind = l.cost_kind ?? "travaux", capital = isCapital(l.account, accounts), key = `${b.id}:${project_id}:${kind}:${capital ? "k" : "c"}`;
      const r = rows.get(key) ?? { key, bill: b, supplier: suppliers.find((s) => s.id === b.supplier_id)?.name ?? "", project_id, kind, capital, description: "",
        accounts: [], ht: 0, fee: 0, taxes: 0, total: 0, words: [] };
      const c = computeLine(l);
      if (l.fee) r.fee += cents(c.subtotal); else r.ht += cents(c.subtotal);
      r.taxes += cents(c.gst) + cents(c.qst); r.total += cents(c.total);
      if (!r.accounts.includes(l.account)) r.accounts.push(l.account);
      if (!l.fee && l.description.trim() && !r.words.includes(l.description.trim())) r.words.push(l.description.trim());
      rows.set(key, r);
    }
    for (const { words, ...r } of rows.values())
      out.push({ ...r, description: words.join(" · "), ht: dollars(r.ht), fee: dollars(r.fee), taxes: dollars(r.taxes), total: dollars(r.total) });
  }
  return out.sort((x, y) => x.bill.issued_on.localeCompare(y.bill.issued_on) || (x.bill.number ?? "").localeCompare(y.bill.number ?? "") || x.key.localeCompare(y.key));
}

// The rows added up: in all, and the capital part and the current part
export type ExpenseTotals = { ht: number; fee: number; taxes: number; total: number; capital: number; current: number; count: number };
export function expenseTotals(rows: ProjectExpense[]): ExpenseTotals {
  let ht = 0, fee = 0, taxes = 0, capital = 0, current = 0;
  for (const r of rows) { ht += cents(r.ht); fee += cents(r.fee); taxes += cents(r.taxes); if (r.capital) capital += cents(r.total); else current += cents(r.total); }
  return { ht: dollars(ht), fee: dollars(fee), taxes: dollars(taxes), total: dollars(capital + current), capital: dollars(capital), current: dollars(current),
    count: new Set(rows.map((r) => r.bill.id)).size };
}

// The part of the building that is rented, as a fraction: only that part of a cost is depreciable, the units where the
// family lives being personal. The same split as an expense shared "between all the units" (equal shares, the active
// units), so the DPA and the deductible expenses agree: 4 units rented out of 5 = 0.8.
export function rentalShare(units: BuildingUnit[], building_id: string): number {
  const mine = units.filter((u) => u.building_id === building_id && u.active).sort((a, b) => a.sort_order - b.sort_order);
  if (!mine.length) return 1;
  const shares = equalShares(mine.map((u) => u.id)), rented = new Set(mine.filter((u) => !u.owner_occupied).map((u) => u.id));
  return Math.round(shares.filter((s) => rented.has(s.unit_id)).reduce((s, x) => s + x.percent, 0) * 10_000) / 1_000_000;
}

// cost: what the year's works cost in all; additions: the rented part of it, what enters the class
export type CcaYear = { year: number; opening: number; cost: number; additions: number; base: number; max: number; claimed: number | null; closing: number };
// A class's schedule, year by year: additions are the rented part (`share`, rentalShare) of the capital projects of the
// class put in that year; the year's maximum is the rate on the opening balance plus half the additions (the half-year
// rule). The opening balance is already the rented part (the family's figure). The claim is the family's (their tax
// return): it lowers the balance; a year not claimed keeps it. The accelerated investment incentive, when it applies,
// allows more in the first year: the claim written down is what counts. Given the accounts, only the capital lines of a
// project's bills count (a permit or a temporary repair booked as an expense is already deducted).
export function ccaSchedule(cls: CcaClass, projects: CapitalProject[], bills: Bill[], upTo: number, share = 1, accounts?: LedgerAccount[]): CcaYear[] {
  const costs = new Map<number, number>();
  for (const p of live(projects)) if (p.classification === "capital" && p.status !== "annule" && p.cca_class === cls.code && p.fiscal_year)
    costs.set(p.fiscal_year, (costs.get(p.fiscal_year) ?? 0) + cents(projectCost(p, bills, accounts)));
  const out: CcaYear[] = [];
  let opening = cents(cls.opening_ucc);
  for (let y = cls.start_year; y <= upTo; y++) {
    const cost = costs.get(y) ?? 0, add = Math.round(cost * share), base = opening + Math.round(add / 2), max = Math.max(0, Math.round(base * cls.rate));
    const c = cls.claims[String(y)], claimed = c == null ? null : cents(c);
    const closing = opening + add - (claimed ?? 0);
    out.push({ year: y, opening: dollars(opening), cost: dollars(cost), additions: dollars(add), base: dollars(base), max: dollars(max),
      claimed: claimed == null ? null : dollars(claimed), closing: dollars(closing) });
    opening = closing;
  }
  return out;
}

// ---------- Mortgage ----------
export function rateOn(rates: MortgageRate[], loan: string, day: string): MortgageRate | null {
  return live(rates).filter((r) => r.loan === loan && r.start_date <= day).sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;
}

export const MORTGAGE_ACCOUNTS = { interest: "5100", loan: "2300" };
export type MortgageYear = { year: number; interest: number; repaid: number; borrowed: number; balance: number };
// The mortgage year by year, read from the books: the interest paid, the capital repaid (debits on the loan), what was
// borrowed (credits), and what is owed at the year's end
export function mortgageYears(entries: JournalEntry[], accounts: LedgerAccount[], building_id: string, codes = MORTGAGE_ACCOUNTS): MortgageYear[] {
  const interest = accounts.find((a) => a.code === codes.interest)?.id, loan = accounts.find((a) => a.code === codes.loan)?.id;
  const years = new Map<number, { interest: number; repaid: number; borrowed: number }>();
  for (const e of live(entries)) {
    if (e.building_id !== building_id) continue;
    const y = Number(e.entry_date.slice(0, 4)), r = years.get(y) ?? { interest: 0, repaid: 0, borrowed: 0 };
    for (const l of e.lines) {
      if (l.account_id === interest) r.interest += cents(l.debit || 0) - cents(l.credit || 0);
      if (l.account_id === loan) { r.repaid += cents(l.debit || 0); r.borrowed += cents(l.credit || 0); }
    }
    years.set(y, r);
  }
  let balance = 0;
  return [...years].sort(([a], [b]) => a - b).map(([year, r]) => {
    balance += r.borrowed - r.repaid;
    return { year, interest: dollars(r.interest), repaid: dollars(r.repaid), borrowed: dollars(r.borrowed), balance: dollars(balance) };
  }).filter((y) => y.interest || y.repaid || y.borrowed || y.balance);
}

// What the loans' statements say, year by year: interest and capital paid, the balance at the last line of the year
export function statementYears(lines: { posted_on: string; seq: number | null; interest: number | null; capital: number | null; balance: number | null; bank_account_id: string }[]) {
  const out = new Map<number, { interest: number; capital: number; balance: Map<string, { at: string; value: number }> }>();
  for (const t of lines) {
    const y = Number(t.posted_on.slice(0, 4)), at = `${t.posted_on}#${String(t.seq ?? 0).padStart(6, "0")}`;
    const r = out.get(y) ?? { interest: 0, capital: 0, balance: new Map() };
    r.interest += t.interest ?? 0; r.capital += t.capital ?? 0;
    const last = r.balance.get(t.bank_account_id);
    if (t.balance != null && (!last || at > last.at)) r.balance.set(t.bank_account_id, { at, value: Math.abs(t.balance) });
    out.set(y, r);
  }
  return new Map([...out].map(([y, r]) => [y, { interest: Math.abs(Math.round(r.interest * 100) / 100), capital: Math.abs(Math.round(r.capital * 100) / 100),
    balance: r.balance.size ? Math.round([...r.balance.values()].reduce((s, b) => s + b.value, 0) * 100) / 100 : null }]));
}
