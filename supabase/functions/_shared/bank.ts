// The bank: reading Desjardins' CSV statements, and turning a statement line into an entry by the first rule that
// matches. Pure (the app, offline, and later Claude's tools). Tables: supabase/migrations/20261220190000_books_bank.sql.
// A rule only drafts: the entry is checked (checkEntry) and shown before anything is written.
import { type BuildingUnit, type JournalEntry, type LedgerAccount, type Share, allocate, cents, dollars, equalShares } from "./ledger.ts";

export type BankAccountKind = "courant" | "pret" | "parts";
export type BankAccount = { id: string; building_id: string; code: string; label: string; kind: BankAccountKind; ledger_account_id: string; active: boolean };
export type BankTransaction = {
  id: string; bank_account_id: string; posted_on: string; seq: number | null; description: string; amount: number;
  balance: number | null; interest: number | null; capital: number | null; entry_id: string | null; ignored_at: string | null;
  file: string | null; note: string | null; deleted_at?: string | null;
};
// "all": every unit of the building, equal shares; "rented": those the family does not live in; or explicit shares by unit code
export type RuleAllocation = "all" | "rented" | { unit: string; percent: number }[];
export type RuleTemplate =
  | { kind?: "account"; account: string; allocation?: RuleAllocation }
  | { kind: "mortgage"; interest: string; capital: string; allocation?: RuleAllocation };
export type BankRule = {
  id: string; building_id: string; name: string; pattern: string; match: "contains" | "exact" | "regex";
  template: RuleTemplate; priority: number; active: boolean; deleted_at?: string | null;
};

// ---------- Desjardins' CSV ----------
// No header. 14 columns: caisse, folio, account type (EOP, PR1…), date (AAAA/MM/JJ), line number, description, cheque,
// withdrawal, deposit, interest, capital paid, advance, repayment (the capital part of a loan payment), balance.
// Some files carry 8: caisse, folio, type, date, number, description, signed amount, balance.
export type StatementLine = {
  account: string; posted_on: string; seq: number | null; description: string; amount: number;
  balance: number | null; interest: number | null; capital: number | null;
};

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
const num = (s: string | undefined) => {
  const t = (s ?? "").trim().replace(/\s/g, "").replace(",", ".");
  return t ? Number(t) : null;
};
const iso = (d: string) => { const m = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(d.trim()); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const toCents = (x: number) => dollars(cents(x));

export function parseDesjardinsCsv(text: string): { lines: StatementLine[]; skipped: number } {
  const lines: StatementLine[] = [];
  let skipped = 0;
  for (const r of csvRows(text.replace(/^\uFEFF/, ""))) {
    const date = iso(r[3] ?? ""), account = (r[2] ?? "").trim();
    if (!date || !account || (r.length !== 14 && r.length !== 8)) { skipped++; continue; }
    const seq = num(r[4]), description = (r[5] ?? "").trim();
    let amount: number | null, balance: number | null, interest: number | null = null, capital: number | null = null;
    if (r.length === 8) { amount = num(r[6]); balance = num(r[7]); }
    else {
      balance = num(r[13]);
      const out = num(r[7]) ?? 0, inn = num(r[8]) ?? 0;
      const paid = (num(r[10]) ?? 0) + (num(r[12]) ?? 0), advance = num(r[11]) ?? 0;
      interest = num(r[9]);
      capital = paid ? toCents(paid) : null;
      amount = out || inn ? inn - out : advance - paid;
    }
    if (amount == null || !Number.isFinite(amount)) { skipped++; continue; }
    lines.push({ account, posted_on: date, seq, description, amount: toCents(amount), balance: balance == null ? null : toCents(balance),
      interest: interest == null ? null : toCents(Math.abs(interest)), capital });
  }
  return { lines, skipped };
}

// ---------- Rules ----------
export function matchRule(description: string, rules: BankRule[]): BankRule | null {
  const d = description.toUpperCase();
  const live = rules.filter((r) => r.active && !r.deleted_at).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  for (const r of live) {
    const p = r.pattern.toUpperCase();
    if (r.match === "contains" ? d.includes(p) : r.match === "exact" ? d === p : (() => { try { return new RegExp(r.pattern, "i").test(description); } catch { return false; } })()) return r;
  }
  return null;
}

export function sharesFor(spec: RuleAllocation | undefined, units: BuildingUnit[], building_id: string): Share[] | string {
  const mine = units.filter((u) => u.building_id === building_id && u.active).sort((a, b) => a.sort_order - b.sort_order);
  if (!spec || spec === "all") return equalShares(mine.map((u) => u.id));
  if (spec === "rented") return equalShares(mine.filter((u) => !u.owner_occupied).map((u) => u.id));
  const out: Share[] = [];
  for (const s of spec) {
    const u = mine.find((x) => x.code.toLowerCase() === s.unit.toLowerCase());
    if (!u) return `Logement inconnu dans la règle : ${s.unit}.`;
    out.push({ unit_id: u.id, percent: s.percent });
  }
  return out;
}

export type Draft = { entry: Omit<JournalEntry, "id">; links: string[] };
type DraftCtx = { bank: BankAccount; banks: BankAccount[]; accounts: LedgerAccount[]; units: BuildingUnit[]; transactions: BankTransaction[] };

// The entry a line would make with this template: the line's amount between the template's account and the bank's.
// A mortgage payment takes its interest and capital from the loan's line of the same day, which it records too.
export function draftEntry(tx: BankTransaction, template: RuleTemplate, ctx: DraftCtx): Draft | { error: string } {
  const byCode = new Map(ctx.accounts.map((a) => [a.code, a])), amount = Math.abs(tx.amount), out = tx.amount < 0;
  const bankAccount = ctx.accounts.find((a) => a.id === ctx.bank.ledger_account_id);
  if (!bankAccount) return { error: `Le compte ${ctx.bank.code} n'est relié à aucun compte du grand livre.` };
  const b = ctx.bank.building_id;
  const line = (acc: LedgerAccount, value: number, debit: boolean, spec?: RuleAllocation) => {
    const base = { account_id: acc.id, debit: debit ? value : 0, credit: debit ? 0 : value };
    if (!acc.allocatable) return base;
    const shares = sharesFor(spec, ctx.units, b);
    if (typeof shares === "string") throw new Error(shares);
    return { ...base, allocation: allocate(value, shares) };
  };
  const entry = (lines: JournalEntry["lines"]): Omit<JournalEntry, "id"> =>
    ({ building_id: b, entry_date: tx.posted_on, description: tx.description, source: "bank", source_ref: `bank:${tx.id}`, lines, reverses_id: null, note: null });
  try {
    if (template.kind === "mortgage") {
      const interest = byCode.get(template.interest), capital = byCode.get(template.capital);
      if (!interest || !capital) return { error: "Règle hypothécaire : compte inconnu." };
      const loans = new Set(ctx.banks.filter((x) => x.kind === "pret" && x.building_id === b).map((x) => x.id));
      const loan = ctx.transactions.find((t) => loans.has(t.bank_account_id) && !t.deleted_at && !t.entry_id && !t.ignored_at && t.posted_on === tx.posted_on
        && cents(t.interest ?? 0) + cents(t.capital ?? 0) === cents(amount));
      if (!loan) return { error: "Paiement hypothécaire : aucune ligne du prêt le même jour pour séparer les intérêts du capital. Importe le relevé du prêt, ou classe-la à la main." };
      const lines = [
        ...(loan.interest ? [line(interest, loan.interest, true, template.allocation)] : []),
        ...(loan.capital ? [line(capital, loan.capital, true)] : []),
        line(bankAccount, amount, false),
      ];
      return { entry: entry(lines), links: [tx.id, loan.id] };
    }
    const acc = byCode.get(template.account);
    if (!acc) return { error: `Compte inconnu dans la règle : ${template.account}.` };
    return { entry: entry([line(acc, amount, out, template.allocation), line(bankAccount, amount, !out)]), links: [tx.id] };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// What the rule says, in words: "5500 Entretien, réparti entre tous les logements"
export function describeTemplate(t: RuleTemplate, accounts: LedgerAccount[]): string {
  const name = (code: string) => { const a = accounts.find((x) => x.code === code); return a ? `${a.code} ${a.name}` : code; };
  const split = (s?: RuleAllocation) => !s || s === "all" ? "entre tous les logements" : s === "rented" ? "entre les logements loués"
    : s.map((x) => `${x.unit} ${x.percent} %`).join(", ");
  if (t.kind === "mortgage") return `Hypothèque : intérêts ${name(t.interest)} (${split(t.allocation)}), capital ${name(t.capital)}`;
  const acc = accounts.find((x) => x.code === t.account);
  return acc?.allocatable ? `${name(t.account)}, ${split(t.allocation)}` : name(t.account);
}
