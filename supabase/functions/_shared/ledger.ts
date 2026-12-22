// The building's books: the rules of an entry and the reports, shared by the app (offline), Claude's tools and the tests.
// An entry is one row whose lines are in `lines` (supabase/migrations/20261220120000_books_foundations.sql). The database
// checks the same rules (private.v_journal_entry): checkEntry says no first, at once and offline, in the same words.
// Amounts are in dollars with cents; every sum goes through cents (integers) so that 0.1 + 0.2 stays 0.30.

export type AccountKind = "actif" | "passif" | "capitaux" | "revenu" | "depense";
// owner_id: the co-owner an equity account belongs to (their down payment, their contributions); null: shared
export type LedgerAccount = { id: string; code: string; name: string; kind: AccountKind; parent_id: string | null; allocatable: boolean; active: boolean; owner_id?: string | null };
export type BuildingUnit = { id: string; building_id: string; code: string; label: string | null; owner_occupied: boolean; sort_order: number; active: boolean };
export type Share = { unit_id: string; percent: number };
export type Allocation = Share & { amount: number };
// key_id: the named key the allocation was drawn from, when it was (the allocation is a copy: changing the key later
// does not change the line)
export type EntryLine = { account_id: string; debit: number; credit: number; memo?: string | null; allocation?: Allocation[] | null; key_id?: string | null };
export type JournalEntry = {
  id: string; building_id: string; entry_date: string; description: string; source: string; source_ref: string | null;
  lines: EntryLine[]; reverses_id: string | null; note: string | null; deleted_at?: string | null;
};
export type FiscalPeriod = { id: string; start_date: string; end_date: string; closed_at: string | null; deleted_at?: string | null };

export const cents = (x: number) => Math.round(x * 100);
export const dollars = (c: number) => c / 100;
const isCents = (x: number) => Number.isFinite(x) && Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;

// Splits an amount between units by their percents, to the cent: each gets its share rounded down, then the cents left go
// to the largest remainders (ties: in the order given). The amounts always add up to the amount.
export function allocate(amount: number, shares: Share[]): Allocation[] {
  const total = cents(amount);
  if (!shares.length) return [];
  const sumPct = shares.reduce((s, x) => s + x.percent, 0);
  const raw = shares.map((s) => (total * s.percent) / sumPct);
  const base = raw.map((r) => Math.floor(r + 1e-9));
  let left = total - base.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => ({ i, rem: r - base[i] })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const o of order) { if (left <= 0) break; base[o.i] += 1; left -= 1; }
  return shares.map((s, i) => ({ unit_id: s.unit_id, percent: s.percent, amount: dollars(base[i]) }));
}

// Equal shares between units, the percents to four decimals, the rest on the first (100 / 3 = 33.3334 + 33.3333 + 33.3333)
export function equalShares(unitIds: string[]): Share[] {
  if (!unitIds.length) return [];
  const each = Math.floor(1_000_000 / unitIds.length) / 10_000;
  const first = Math.round((100 - each * (unitIds.length - 1)) * 10_000) / 10_000;
  return unitIds.map((unit_id, i) => ({ unit_id, percent: i === 0 ? first : each }));
}

// Shares drawn from weights (square feet, a count): percents to four decimals adding up to exactly 100, the last
// ten-thousandths to the largest remainders. Zero or negative weights are left out.
export function sharesFromWeights(weights: { unit_id: string; weight: number }[]): (Share & { weight: number })[] {
  const rows = weights.filter((w) => w.weight > 0 && Number.isFinite(w.weight));
  const sum = rows.reduce((s, w) => s + w.weight, 0);
  if (!rows.length) return [];
  const raw = rows.map((w) => (w.weight / sum) * 1_000_000);
  const base = raw.map((r) => Math.floor(r + 1e-9));
  let left = 1_000_000 - base.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => ({ i, rem: r - base[i] })).sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const o of order) { if (left <= 0) break; base[o.i] += 1; left -= 1; }
  return rows.map((w, i) => ({ unit_id: w.unit_id, percent: base[i] / 10_000, weight: w.weight }));
}

// ---------- Allocation keys ----------
// A named way of sharing a cost between the units (supabase/migrations/20261221090000_books_allocation_keys.sql)
export type KeyShare = Share & { weight?: number | null };
export type AllocationKey = { id: string; building_id: string; name: string; shares: KeyShare[]; basis: string | null; sort_order: number; deleted_at?: string | null };

// Why the database would refuse a key (the same words as private.v_allocation_key), or null
export function checkKey(k: Pick<AllocationKey, "building_id" | "name" | "shares"> & { id?: string; deleted_at?: string | null }, units: BuildingUnit[], keys: AllocationKey[] = []): string | null {
  if (k.deleted_at) return null;
  const name = k.name.trim();
  if (!name || name.length > 60) return "Donne un nom à la clé (60 caractères au plus).";
  if (keys.some((x) => x.id !== k.id && !x.deleted_at && x.building_id === k.building_id && x.name.trim().toLowerCase() === name.toLowerCase())) return `Une clé s'appelle déjà « ${name} ».`;
  if (!Array.isArray(k.shares) || !k.shares.length) return "Une clé de répartition nomme au moins un logement.";
  const mine = new Set(units.filter((u) => u.building_id === k.building_id).map((u) => u.id));
  if (k.shares.some((s) => !mine.has(s.unit_id) || !(s.percent > 0) || (s.weight != null && !(s.weight > 0)))) return "Clé de répartition invalide (logement de cet immeuble, part positive).";
  if (new Set(k.shares.map((s) => s.unit_id)).size !== k.shares.length) return "Un logement apparaît deux fois dans la clé.";
  const pct = k.shares.reduce((s, x) => s + x.percent, 0);
  if (Math.abs(pct - 100) > 0.01) return `La clé fait ${round4(pct)} %, pas 100 %.`;
  return null;
}

export const inClosedPeriod = (date: string, periods: FiscalPeriod[]) =>
  periods.some((p) => p.closed_at && !p.deleted_at && date >= p.start_date && date <= p.end_date);

// Why an entry would be refused (the database's words), or null. `before`: the entry as it was, for a change.
export function checkEntry(
  e: Pick<JournalEntry, "building_id" | "entry_date" | "lines"> & { deleted_at?: string | null },
  ctx: { accounts: Map<string, LedgerAccount>; units: BuildingUnit[]; periods: FiscalPeriod[] },
  before?: Pick<JournalEntry, "entry_date"> | null,
): string | null {
  if (before && inClosedPeriod(before.entry_date, ctx.periods)) {
    return `Exercice fermé : l'écriture du ${before.entry_date} ne peut plus être modifiée. Passe une écriture de correction dans un exercice ouvert.`;
  }
  if (inClosedPeriod(e.entry_date, ctx.periods)) return `Exercice fermé : impossible d'écrire au ${e.entry_date}.`;
  if (e.deleted_at) return null;
  if (!Array.isArray(e.lines) || e.lines.length < 2) return "Une écriture a au moins deux lignes.";
  const units = new Set(ctx.units.filter((u) => u.building_id === e.building_id).map((u) => u.id));
  let debits = 0, credits = 0;
  for (const [k, l] of e.lines.entries()) {
    const i = k + 1, acc = ctx.accounts.get(l.account_id);
    if (!acc) return `Ligne ${i} : compte inconnu.`;
    const d = l.debit || 0, c = l.credit || 0;
    if (d < 0 || c < 0 || !isCents(d) || !isCents(c)) return `Ligne ${i} (${acc.code}) : montant invalide (positif, au cent).`;
    if ((d > 0) === (c > 0)) return `Ligne ${i} (${acc.code}) : soit un débit, soit un crédit.`;
    debits += cents(d); credits += cents(c);
    const al = l.allocation || [];
    if (acc.allocatable) {
      if (!al.length) return `Ligne ${i} (${acc.code}) : dire comment elle se répartit entre les logements.`;
      if (al.some((a) => !units.has(a.unit_id) || !(a.percent > 0) || !(a.amount >= 0) || !isCents(a.amount))) {
        return `Ligne ${i} (${acc.code}) : répartition invalide (logement de cet immeuble, part positive, au cent).`;
      }
      if (new Set(al.map((a) => a.unit_id)).size !== al.length) return `Ligne ${i} (${acc.code}) : un logement apparaît deux fois dans la répartition.`;
      const pct = al.reduce((s, a) => s + a.percent, 0);
      if (Math.abs(pct - 100) > 0.01) return `Ligne ${i} (${acc.code}) : la répartition fait ${round4(pct)} %, pas 100 %.`;
      const sum = al.reduce((s, a) => s + cents(a.amount), 0);
      if (sum !== cents(d + c)) return `Ligne ${i} (${acc.code}) : la répartition fait ${fmt(dollars(sum))} $, la ligne ${fmt(d + c)} $.`;
    } else if (al.length) {
      return `Ligne ${i} (${acc.code}) : ce compte ne se répartit pas entre les logements.`;
    }
  }
  if (debits !== credits) return `Écriture déséquilibrée : débits ${fmt(dollars(debits))} $, crédits ${fmt(dollars(credits))} $.`;
  return null;
}
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;
const fmt = (x: number) => x.toFixed(2);

// ---------- Reports ----------
// Natural sign of an account: what it holds is positive (assets and expenses on the debit side, the rest on the credit side)
export const debitNatured = (k: AccountKind) => k === "actif" || k === "depense";

type Range = { from?: string | null; to?: string | null; building_id?: string | null };
const live = (entries: JournalEntry[], r: Range) =>
  entries.filter((e) => !e.deleted_at && (!r.building_id || e.building_id === r.building_id)
    && (!r.from || e.entry_date >= r.from) && (!r.to || e.entry_date <= r.to));

export type TrialRow = { account: LedgerAccount; debit: number; credit: number; balance: number };
// Each account's debits, credits and natural balance over the range; accounts without movement left out
export function trialBalance(entries: JournalEntry[], accounts: LedgerAccount[], r: Range = {}): TrialRow[] {
  const sums = new Map<string, { d: number; c: number }>();
  for (const e of live(entries, r)) for (const l of e.lines) {
    const s = sums.get(l.account_id) ?? { d: 0, c: 0 };
    s.d += cents(l.debit || 0); s.c += cents(l.credit || 0);
    sums.set(l.account_id, s);
  }
  return accounts.filter((a) => sums.has(a.id)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => {
    const s = sums.get(a.id)!;
    return { account: a, debit: dollars(s.d), credit: dollars(s.c), balance: dollars(debitNatured(a.kind) ? s.d - s.c : s.c - s.d) };
  });
}

export type IncomeRow = { account: LedgerAccount; total: number; deductible: number; personal: number; byUnit: Record<string, number> };
export type IncomeStatement = { revenue: IncomeRow[]; expenses: IncomeRow[]; totals: { revenue: number; expenses: number; net: number;
  revenueDeductible: number; expensesDeductible: number; netDeductible: number } };
// Income and expenses over the range, each split by unit; the part allocated to the units where the family lives is
// "personal" (not deductible), the rest deductible. Amounts in their natural sign (an income is positive).
export function incomeStatement(entries: JournalEntry[], accounts: LedgerAccount[], units: BuildingUnit[], r: Range = {}): IncomeStatement {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const personalUnits = new Set(units.filter((u) => u.owner_occupied).map((u) => u.id));
  const rows = new Map<string, { total: number; personal: number; byUnit: Map<string, number> }>();
  for (const e of live(entries, r)) for (const l of e.lines) {
    const a = byId.get(l.account_id);
    if (!a || (a.kind !== "revenu" && a.kind !== "depense")) continue;
    const sign = (cents(l.debit || 0) > 0 ? 1 : -1) * (debitNatured(a.kind) ? 1 : -1);
    const row = rows.get(a.id) ?? { total: 0, personal: 0, byUnit: new Map() };
    row.total += sign * cents((l.debit || 0) + (l.credit || 0));
    for (const al of l.allocation || []) {
      const v = sign * cents(al.amount);
      row.byUnit.set(al.unit_id, (row.byUnit.get(al.unit_id) ?? 0) + v);
      if (personalUnits.has(al.unit_id)) row.personal += v;
    }
    rows.set(a.id, row);
  }
  const make = (kind: AccountKind) => accounts.filter((a) => a.kind === kind && rows.has(a.id)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => {
    const x = rows.get(a.id)!;
    return { account: a, total: dollars(x.total), personal: dollars(x.personal), deductible: dollars(x.total - x.personal),
      byUnit: Object.fromEntries([...x.byUnit].map(([k, v]) => [k, dollars(v)])) };
  });
  const revenue = make("revenu"), expenses = make("depense");
  const sum = (xs: IncomeRow[], f: (x: IncomeRow) => number) => dollars(xs.reduce((s, x) => s + cents(f(x)), 0));
  const rt = sum(revenue, (x) => x.total), et = sum(expenses, (x) => x.total);
  const rd = sum(revenue, (x) => x.deductible), ed = sum(expenses, (x) => x.deductible);
  return { revenue, expenses, totals: { revenue: rt, expenses: et, net: dollars(cents(rt) - cents(et)),
    revenueDeductible: rd, expensesDeductible: ed, netDeductible: dollars(cents(rd) - cents(ed)) } };
}

export type BalanceSheet = {
  assets: TrialRow[]; liabilities: TrialRow[]; equity: TrialRow[];
  retained: number;         // results of the years before the current one (bénéfices non répartis)
  current: number;          // result of the current year, up to the date
  totals: { assets: number; liabilities: number; equity: number }; // equity includes retained and current
  balanced: boolean;        // assets = liabilities + equity: false means the books are wrong somewhere
};
// The balance sheet at a date. Income and expenses are never closed into equity by an entry: the results are derived,
// before the year that holds the date (yearStart) and since.
export function balanceSheet(entries: JournalEntry[], accounts: LedgerAccount[], asOf: string, yearStart: string, building_id?: string | null): BalanceSheet {
  const tb = trialBalance(entries, accounts, { to: asOf, building_id });
  const pick = (k: AccountKind) => tb.filter((t) => t.account.kind === k);
  const resultOf = (r: Range) => {
    const rows = trialBalance(entries, accounts, { ...r, building_id });
    return rows.reduce((s, t) => s + (t.account.kind === "revenu" ? cents(t.balance) : t.account.kind === "depense" ? -cents(t.balance) : 0), 0);
  };
  const dayBefore = new Date(Date.parse(`${yearStart}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const retained = resultOf({ to: dayBefore }), current = resultOf({ from: yearStart, to: asOf });
  const total = (rows: TrialRow[]) => rows.reduce((s, t) => s + cents(t.balance), 0);
  const assets = pick("actif"), liabilities = pick("passif"), equity = pick("capitaux");
  const a = total(assets), l = total(liabilities), q = total(equity) + retained + current;
  return { assets, liabilities, equity, retained: dollars(retained), current: dollars(current),
    totals: { assets: dollars(a), liabilities: dollars(l), equity: dollars(q) }, balanced: a === l + q };
}

// ---------- The equity of each co-owner ----------
// Each owner has their own equity accounts (down payment, contributions); the rest of the equity (joint contributions,
// the results of every year, an account that belongs to no one) is shared equally between the owners, to the cent (the
// odd cent to the owner of the lowest account code). The owners' parts always add up to the total equity.
export type OwnerEquity = { owner_id: string; accounts: TrialRow[]; own: number; shared: number; total: number };
export type EquityByOwner = { owners: OwnerEquity[]; shared: number; total: number };
export function equityByOwner(bs: BalanceSheet, accounts: LedgerAccount[]): EquityByOwner {
  const owners = [...new Set(accounts.filter((a) => a.kind === "capitaux" && a.owner_id && !(a as { deleted_at?: string | null }).deleted_at)
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((a) => a.owner_id!))];
  const total = cents(bs.totals.equity);
  const mine = (o: string) => bs.equity.filter((t) => t.account.owner_id === o);
  const own = owners.map((o) => mine(o).reduce((s, t) => s + cents(t.balance), 0));
  const shared = total - own.reduce((s, x) => s + x, 0);
  const split = allocate(dollars(shared), owners.map((o) => ({ unit_id: o, percent: 1 })));
  return {
    owners: owners.map((o, i) => ({ owner_id: o, accounts: mine(o), own: dollars(own[i]), shared: split[i].amount, total: dollars(own[i] + cents(split[i].amount)) })),
    shared: dollars(shared), total: dollars(total),
  };
}

// ---------- The books against another source's figures (the former app, the accountant) ----------
// What the source said for a year: each account's natural balance at the year end, and the year's income statement,
// with the part of the units where the family lives. A gap keeps both figures: it is shown, never corrected here.
export type Control = {
  year: number; end: string; balances: Record<string, number>;
  revenue: number; expenses: number; personal_revenue: number; personal_expenses: number;
};
export type Gap = { what: string; books: number; other: number };
export type YearCheck = {
  year: number; revenue: number; expenses: number; net: number; personalExpenses: number;
  balanced: boolean; gaps: Gap[];
};

export function compareYears(
  entries: JournalEntry[], accounts: LedgerAccount[], units: BuildingUnit[], controls: Control[], building_id: string,
): YearCheck[] {
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  return [...controls].sort((a, b) => a.year - b.year).map((c) => {
    const from = `${c.year}-01-01`, gaps: Gap[] = [];
    const same = (a: number, b: number) => cents(a) === cents(b);
    const inc = incomeStatement(entries, accounts, units, { from, to: c.end, building_id });
    const personal = (rows: typeof inc.revenue) => rows.reduce((s, r) => s + cents(r.personal), 0) / 100;
    const mine = { revenue: inc.totals.revenue, expenses: inc.totals.expenses, personal_revenue: personal(inc.revenue), personal_expenses: personal(inc.expenses) };
    const LABEL = { revenue: "Revenus de l'année", expenses: "Dépenses de l'année", personal_revenue: "Revenus du logement de la famille", personal_expenses: "Dépenses du logement de la famille" };
    for (const k of Object.keys(LABEL) as (keyof typeof LABEL)[]) if (!same(mine[k], c[k] ?? 0)) gaps.push({ what: LABEL[k], books: mine[k], other: c[k] ?? 0 });
    // Each account's balance at the year end: those the books have, and those only the other source has
    const tb = new Map(trialBalance(entries, accounts, { to: c.end, building_id }).map((t) => [t.account.code, t.balance]));
    for (const code of [...new Set([...tb.keys(), ...Object.keys(c.balances)])].sort()) {
      const books = tb.get(code) ?? 0, other = c.balances[code] ?? 0;
      if (!same(books, other)) gaps.push({ what: `Solde du ${code}${byCode.get(code) ? ` ${byCode.get(code)!.name}` : ""} au ${c.end}`, books, other });
    }
    const bs = balanceSheet(entries, accounts, c.end, from, building_id);
    return { year: c.year, revenue: mine.revenue, expenses: mine.expenses, net: inc.totals.net, personalExpenses: mine.personal_expenses, balanced: bs.balanced, gaps };
  });
}

// ---------- One account, line by line (the general ledger) ----------
// Every line that moves the account over the range, oldest first, with the balance after it in the account's natural
// sign, from the balance carried in before the range. With a unit, only that unit's part of each line counts (a line
// not allocated to it is left out): the books seen from one dwelling. `search` keeps the lines whose entry, memo or
// note holds the words, or whose amount is the number typed (1262.53, 1 262,53).
export type LedgerRow = {
  entry: JournalEntry; line: number; date: string; description: string; memo: string | null;
  debit: number; credit: number; balance: number; others: string[]; // the other accounts of the entry (their ids)
};
export type AccountLedger = { account: LedgerAccount; opening: number; rows: LedgerRow[]; debit: number; credit: number; closing: number };
export const amountOf = (text: string): number | null => {
  const t = text.replace(/[\s\u00a0$]/g, "").replace(",", ".");
  return /^-?\d+(\.\d{1,2})?$/.test(t) ? Math.abs(Number(t)) : null;
};
export function accountLedger(
  entries: JournalEntry[], account: LedgerAccount, r: Range & { unit_id?: string | null; search?: string | null } = {},
): AccountLedger {
  const sign = debitNatured(account.kind) ? 1 : -1;
  const part = (l: EntryLine) => {
    const total = cents((l.debit || 0) + (l.credit || 0));
    if (!r.unit_id) return total;
    const al = (l.allocation || []).find((a) => a.unit_id === r.unit_id);
    return al ? cents(al.amount) : null;
  };
  const all = live(entries, { building_id: r.building_id, to: r.to }).sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.id.localeCompare(b.id));
  const words = (r.search ?? "").trim().toLowerCase(), amount = words ? amountOf(words) : null;
  const rows: LedgerRow[] = [];
  let opening = 0, balance = 0, debit = 0, credit = 0;
  for (const e of all) e.lines.forEach((l, i) => {
    if (l.account_id !== account.id) return;
    const v = part(l);
    if (v == null) return;
    const d = cents(l.debit || 0) > 0 ? v : 0, c = d ? 0 : v;
    if (r.from && e.entry_date < r.from) { opening += sign * (d - c); balance = opening; return; }
    balance += sign * (d - c); // the account's real balance after the line, whatever the search shows
    if (words && !(amount != null ? d === cents(amount) || c === cents(amount)
      : [e.description, l.memo, e.note].some((x) => x?.toLowerCase().includes(words)))) return;
    debit += d; credit += c;
    rows.push({ entry: e, line: i, date: e.entry_date, description: e.description, memo: l.memo ?? null, debit: dollars(d), credit: dollars(c),
      balance: dollars(balance), others: [...new Set(e.lines.filter((x) => x.account_id !== account.id).map((x) => x.account_id))] });
  });
  return { account, opening: dollars(opening), rows, debit: dollars(debit), credit: dollars(credit), closing: dollars(balance) };
}
