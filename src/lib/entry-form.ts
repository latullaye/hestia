// The entry editor's logic, apart from the screen (tested in tests/entry-form.test.ts): a form of lines as typed (an
// account's code, amounts as text, a way of sharing) turned into an entry's lines, and back. The allocation is computed
// here, to the cent (allocate), and checked by checkEntry like any other entry.
import { type RuleAllocation, sharesFor } from "@shared/bank.ts";
import { type Allocation, type AllocationKey, type BuildingUnit, type EntryLine, type LedgerAccount, allocate, amountOf, cents, dollars, sharesFromWeights } from "@shared/ledger.ts";

// How a line is shared: a rule's ways (all, rented, a key, percents by unit), or amounts typed unit by unit
export type Split = RuleAllocation | { amounts: { unit: string; amount: number }[] };
export type FormLine = { account: string; debit: string; credit: string; memo: string; split: Split };
export type Ctx = { building_id: string; accounts: LedgerAccount[]; units: BuildingUnit[]; keys: AllocationKey[] };

export const blankLine = (account = "", split: Split = "all"): FormLine => ({ account, debit: "", credit: "", memo: "", split });
const isBlank = (l: FormLine) => !l.account && !l.debit.trim() && !l.credit.trim() && !l.memo.trim();
// "1 262,53" → 1262.53; empty → 0; anything else → NaN
export const parseAmount = (s: string) => (s.trim() ? amountOf(s) ?? NaN : 0);
export const fmtAmount = (x: number) => (x ? x.toFixed(2).replace(".", ",") : "");

export function allocationFor(split: Split, amount: number, ctx: Ctx): { allocation: Allocation[]; key_id?: string } | string {
  if (typeof split === "object" && !Array.isArray(split) && "amounts" in split) {
    const rows = split.amounts.filter((a) => a.amount > 0);
    const byCode = new Map(ctx.units.filter((u) => u.building_id === ctx.building_id).map((u) => [u.code, u.id]));
    if (rows.some((r) => !byCode.has(r.unit))) return "Logement inconnu dans la répartition.";
    const sum = rows.reduce((s, r) => s + cents(r.amount), 0);
    if (sum !== cents(amount)) return `la répartition fait ${fmtAmount(dollars(sum)) || "0,00"} $, la ligne ${fmtAmount(amount) || "0,00"} $.`;
    const shares = sharesFromWeights(rows.map((r) => ({ unit_id: byCode.get(r.unit)!, weight: cents(r.amount) })));
    return { allocation: shares.map((s, i) => ({ unit_id: s.unit_id, percent: s.percent, amount: dollars(cents(rows[i].amount)) })) };
  }
  const shares = sharesFor(split, ctx.units, ctx.building_id, ctx.keys);
  if (typeof shares === "string") return shares;
  if (!shares.length) return "aucun logement à qui la répartir.";
  return { allocation: allocate(amount, shares), ...(typeof split === "object" && !Array.isArray(split) ? { key_id: split.key } : {}) };
}

// The entry's lines, or what is wrong with the form (line numbers counted among the lines kept)
export function buildLines(lines: FormLine[], ctx: Ctx): EntryLine[] | string {
  const out: EntryLine[] = [];
  for (const l of lines.filter((x) => !isBlank(x))) {
    const i = out.length + 1, acc = ctx.accounts.find((a) => a.code === l.account);
    if (!acc) return `Ligne ${i} : choisis le compte.`;
    const d = parseAmount(l.debit), c = parseAmount(l.credit);
    if (Number.isNaN(d) || Number.isNaN(c)) return `Ligne ${i} (${acc.code}) : montant illisible.`;
    const line: EntryLine = { account_id: acc.id, debit: dollars(cents(d)), credit: dollars(cents(c)), ...(l.memo.trim() ? { memo: l.memo.trim() } : {}) };
    if (acc.allocatable && d + c > 0) {
      const a = allocationFor(l.split, dollars(cents(d + c)), ctx);
      if (typeof a === "string") return `Ligne ${i} (${acc.code}) : ${a}`;
      Object.assign(line, a);
    }
    out.push(line);
  }
  return out;
}

export function totals(lines: FormLine[]) {
  let d = 0, c = 0;
  for (const l of lines) { d += cents(parseAmount(l.debit) || 0); c += cents(parseAmount(l.credit) || 0); }
  return { debit: dollars(d), credit: dollars(c), gap: dollars(d - c) };
}

// Back from an entry's line to the way it was shared: its key if the percents are still the key's, a rule's way if it
// gives the same cents, percents by unit if they do, else the amounts themselves
export function splitOf(line: EntryLine, ctx: Ctx): Split {
  const al = line.allocation ?? [];
  if (!al.length) return "all";
  const amount = dollars(cents(line.debit + line.credit));
  const same = (x: Allocation[]) => x.length === al.length && x.every((a) => al.some((b) => b.unit_id === a.unit_id && cents(b.amount) === cents(a.amount) && Math.abs(b.percent - a.percent) < 0.0001));
  const tries: Split[] = [...(line.key_id ? [{ key: line.key_id }] : []), "all", "rented"];
  for (const t of tries) {
    const r = allocationFor(t, amount, ctx);
    if (typeof r !== "string" && same(r.allocation)) return t;
  }
  const code = (id: string) => ctx.units.find((u) => u.id === id)?.code ?? "?";
  // percents typed by hand are round (70 / 30); those drawn from amounts are not, and are shown as the amounts
  const pct = al.map((a) => ({ unit: code(a.unit_id), percent: a.percent }));
  const r = pct.every((p) => Math.abs(p.percent * 100 - Math.round(p.percent * 100)) < 1e-6) ? allocationFor(pct, amount, ctx) : null;
  if (r && typeof r !== "string" && same(r.allocation)) return pct;
  return { amounts: al.map((a) => ({ unit: code(a.unit_id), amount: a.amount })) };
}

export function formLines(lines: EntryLine[], ctx: Ctx, opts: { reverse?: boolean } = {}): FormLine[] {
  return lines.map((l) => {
    const acc = ctx.accounts.find((a) => a.id === l.account_id);
    const [d, c] = opts.reverse ? [l.credit, l.debit] : [l.debit, l.credit];
    return { account: acc?.code ?? "", debit: fmtAmount(d || 0), credit: fmtAmount(c || 0), memo: l.memo ?? "", split: acc?.allocatable ? splitOf(l, ctx) : "all" };
  });
}

// The reversal of an entry's lines: each debit a credit, each allocation kept
export const reversed = (lines: EntryLine[]): EntryLine[] => lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
