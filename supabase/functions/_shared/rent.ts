// Renting: tenants, leases, and what each unit owes. Nothing about payments is stored apart from the books: each month
// of a lease is due, and the rent the bank received for the unit (an entry from a statement line crediting the rent
// accounts for that unit) pays the oldest months first. Pure (the app offline, Claude's tools, the tests).
import { type BuildingUnit, type EntryLine, type JournalEntry, type LedgerAccount, cents, dollars } from "./ledger.ts";

export type Tenant = { id: string; building_id: string; name: string; phone: string | null; email: string | null; bank_pattern: string | null;
  active: boolean; note: string | null; deleted_at?: string | null };
export type LeaseKind = "initial" | "renouvellement" | "cession" | "nouveau";
export type Lease = {
  id: string; building_id: string; unit_id: string; tenant_ids: string[]; start_date: string; end_date: string | null; monthly_rent: number;
  kind: LeaseKind; previous_id: string | null; terminated_on: string | null; termination_reason: string | null; conditions: string | null;
  note: string | null; deleted_at?: string | null;
};
// The accounts renting uses, by code (the chart of the building)
export type RentAccounts = { receivable: string; prepaid: string; revenue: string; discount: string };
export const RENT_ACCOUNTS: RentAccounts = { receivable: "1210", prepaid: "2210", revenue: "4100", discount: "4150" };

export const monthOf = (day: string) => day.slice(0, 7);
export const firstDay = (month: string) => `${month}-01`;
export function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
export function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);

// The last day a lease runs: the day it was terminated, or its end
export const leaseEnd = (l: Lease) => l.terminated_on ?? l.end_date;
export type LeaseState = "futur" | "actif" | "termine";
export function leaseState(l: Lease, today: string): LeaseState {
  if (l.start_date > today) return "futur";
  const end = leaseEnd(l);
  return end && end < today ? "termine" : "actif";
}
const runs = (l: Lease, day: string) => l.start_date <= day && (!leaseEnd(l) || leaseEnd(l)! >= day);

// The lease of a unit on a day (the latest started, if two overlap)
export function leaseOn(leases: Lease[], unitId: string, day: string): Lease | null {
  return live(leases).filter((l) => l.unit_id === unitId && runs(l, day)).sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;
}

// The months a unit's leases make due, up to a month: a month is owed by the lease in force on its first day, or, if
// none, by a lease that starts during it. A whole month each time, like the lease says.
export type DueMonth = { month: string; lease: Lease; due: number };
export function dueMonths(leases: Lease[], unitId: string, upTo: string): DueMonth[] {
  const mine = live(leases).filter((l) => l.unit_id === unitId).sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (!mine.length) return [];
  const out: DueMonth[] = [];
  for (let m = monthOf(mine[0].start_date); m <= upTo; m = nextMonth(m)) {
    const lease = leaseOn(mine, unitId, firstDay(m)) ?? mine.filter((l) => monthOf(l.start_date) === m).at(-1) ?? null;
    if (lease) out.push({ month: m, lease, due: lease.monthly_rent });
    else if (!mine.some((l) => l.start_date > lastDay(m))) break; // nothing after: the unit is no longer rented
  }
  return out;
}

// What the bank received as rent for a unit: lines of entries that came from a statement (source "bank") on the rent
// accounts (receivable, prepaid, revenue), for that unit's share; a rent discount (debit on the discount account, from
// any source, less a discount taken back) counts like a payment. An accrual (receivable against revenue) or applying a credit is not a payment.
export type RentPayment = { date: string; amount: number; entry_id: string; description: string; discount: boolean };
export function rentPayments(entries: JournalEntry[], accounts: LedgerAccount[], unitId: string, codes: RentAccounts = RENT_ACCOUNTS): RentPayment[] {
  const byId = new Map(accounts.map((a) => [a.id, a.code]));
  const paying = new Set([codes.receivable, codes.prepaid, codes.revenue]);
  const share = (l: EntryLine) => cents(l.allocation?.find((a) => a.unit_id === unitId)?.amount ?? 0);
  const out: RentPayment[] = [];
  for (const e of live(entries)) {
    let paid = 0, off = 0;
    for (const l of e.lines) {
      const code = byId.get(l.account_id) ?? "", s = share(l);
      if (!s) continue;
      if (e.source === "bank" && paying.has(code)) paid += l.credit ? s : -s;
      else if (code === codes.discount) off += l.debit ? s : -s; // a discount, or taking one back
    }
    if (paid) out.push({ date: e.entry_date, amount: dollars(paid), entry_id: e.id, description: e.description, discount: false });
    if (off) out.push({ date: e.entry_date, amount: dollars(off), entry_id: e.id, description: e.description, discount: true });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type MonthState = "paye" | "partiel" | "du" | "a_venir";
export type LedgerMonth = DueMonth & { paid: number; state: MonthState };
export type TenantLedger = { unit_id: string; months: LedgerMonth[]; due: number; paid: number; balance: number; payments: RentPayment[] };

// A unit's account: the months due up to a month, the payments, and what is owed (balance > 0) or held as a credit
// (balance < 0). Payments pay the oldest months first; months after `upTo` are not owed yet. `from` (a month): the
// count starts there, months and payments before it left out (the building's rent_tracking_from).
export function tenantLedger(unitId: string, leases: Lease[], entries: JournalEntry[], accounts: LedgerAccount[], upTo: string,
  codes: RentAccounts = RENT_ACCOUNTS, from?: string | null): TenantLedger {
  const months = dueMonths(leases, unitId, upTo).filter((m) => !from || m.month >= from);
  const payments = rentPayments(entries, accounts, unitId, codes).filter((p) => !from || p.date >= firstDay(from));
  let pool = payments.reduce((s, p) => s + cents(p.amount), 0);
  const paid = pool;
  const out: LedgerMonth[] = months.map((m) => {
    const due = cents(m.due), take = Math.max(0, Math.min(due, pool));
    pool -= take;
    return { ...m, paid: dollars(take), state: take >= due ? "paye" : take > 0 ? "partiel" : "du" };
  });
  const due = months.reduce((s, m) => s + cents(m.due), 0);
  return { unit_id: unitId, months: out, due: dollars(due), paid: dollars(paid), balance: dollars(due - paid), payments };
}

// A rent payment split as the bank received it: the rent, and what is over by less than a month's rent kept as a
// credit (paid in advance). Over by a whole month or more: several months paid at once, all rent.
export function splitRentPayment(amount: number, monthlyRent: number): { rent: number; overpayment: number } {
  const a = cents(Math.abs(amount)), r = cents(monthlyRent);
  if (r <= 0) return { rent: dollars(a), overpayment: 0 };
  const over = a - r;
  return over > 0 && over < r ? { rent: dollars(r), overpayment: dollars(over) } : { rent: dollars(a), overpayment: 0 };
}

// The tenant whose transfers a statement line reads like ("NOM|Prénom": any of the words, case ignored)
export function tenantFor(description: string, tenants: Tenant[]): Tenant | null {
  const d = description.toUpperCase();
  return live(tenants).filter((t) => t.active && t.bank_pattern).find((t) =>
    t.bank_pattern!.split("|").map((p) => p.trim().toUpperCase()).some((p) => p && d.includes(p))) ?? null;
}

// The balance of an account for one unit (debit − credit, in cents)
function unitBalance(entries: JournalEntry[], accountId: string, unitId: string): number {
  let b = 0;
  for (const e of live(entries)) for (const l of e.lines) {
    if (l.account_id !== accountId) continue;
    const s = cents(l.allocation?.find((a) => a.unit_id === unitId)?.amount ?? 0);
    b += l.debit ? s : -s;
  }
  return b;
}

// Accrual months: from the first month the building's rents were accrued (an entry of source "rent" debiting the
// receivable), every month due up to `upTo` that has no accrual yet for its unit. Before that month, the books were
// kept on a cash basis: nothing is accrued backwards. Nor up to the last month a unit's rent went straight to revenue
// from the bank (cash basis): accruing it would count that rent twice.
export const accrualRef = (leaseId: string, month: string) => `rent:${leaseId}:${month}`;
export function accrualsToMake(units: BuildingUnit[], leases: Lease[], entries: JournalEntry[], accounts: LedgerAccount[], upTo: string,
  codes: RentAccounts = RENT_ACCOUNTS): DueMonth[] {
  const receivable = accounts.find((a) => a.code === codes.receivable), revenue = accounts.find((a) => a.code === codes.revenue);
  if (!receivable) return [];
  const accrued = new Set<string>(), cash = new Map<string, string>();
  let since: string | null = null;
  for (const e of live(entries)) {
    const m = monthOf(e.entry_date);
    for (const l of e.lines) for (const a of l.allocation ?? []) {
      if (e.source === "rent" && l.account_id === receivable.id && l.debit) {
        accrued.add(`${a.unit_id}|${m}`);
        if (!since || m < since) since = m;
      }
      if (e.source === "bank" && l.account_id === revenue?.id && l.credit && a.amount && (cash.get(a.unit_id) ?? "") < m) cash.set(a.unit_id, m);
    }
  }
  const from = since ?? upTo;
  return units.filter((u) => u.active && !u.owner_occupied).flatMap((u) =>
    dueMonths(leases, u.id, upTo).filter((m) => m.month >= from && m.month > (cash.get(u.id) ?? "") && m.due > 0 && !accrued.has(`${u.id}|${m.month}`)));
}

const one = (unit_id: string, amount: number) => [{ unit_id, percent: 100, amount }];
export function accrualEntry(m: DueMonth, unit: BuildingUnit, accounts: LedgerAccount[], codes: RentAccounts = RENT_ACCOUNTS): Omit<JournalEntry, "id"> | { error: string } {
  const rec = accounts.find((a) => a.code === codes.receivable), rev = accounts.find((a) => a.code === codes.revenue);
  if (!rec || !rev) return { error: `Comptes ${codes.receivable} et ${codes.revenue} introuvables.` };
  return { building_id: unit.building_id, entry_date: firstDay(m.month), description: `Loyer ${m.month}, logement ${unit.code}`, source: "rent",
    source_ref: accrualRef(m.lease.id, m.month), reverses_id: null, note: null, lines: [
      { account_id: rec.id, debit: m.due, credit: 0, allocation: one(unit.id, m.due) },
      { account_id: rev.id, debit: 0, credit: m.due, allocation: one(unit.id, m.due) }] };
}

// A credit held for a unit (paid in advance) that covers whole months of what it still owes on the receivable:
// those months are settled by the credit (prepaid against receivable), never part of a month.
export function prepaidToApply(unit: BuildingUnit, leases: Lease[], entries: JournalEntry[], accounts: LedgerAccount[], day: string,
  codes: RentAccounts = RENT_ACCOUNTS): Omit<JournalEntry, "id"> | null {
  const rec = accounts.find((a) => a.code === codes.receivable), pre = accounts.find((a) => a.code === codes.prepaid);
  const lease = leaseOn(leases, unit.id, day);
  if (!rec || !pre || !lease || lease.monthly_rent <= 0) return null;
  const credit = -unitBalance(entries, pre.id, unit.id), owed = unitBalance(entries, rec.id, unit.id), rent = cents(lease.monthly_rent);
  const months = Math.floor(Math.min(credit, owed) / rent);
  if (months < 1) return null;
  const amount = dollars(months * rent);
  return { building_id: unit.building_id, entry_date: day, description: `Loyer payé d'avance appliqué, logement ${unit.code}`, source: "rent",
    source_ref: `prepaid:${unit.id}:${day}`, reverses_id: null, note: null, lines: [
      { account_id: pre.id, debit: amount, credit: 0, allocation: one(unit.id, amount) },
      { account_id: rec.id, debit: 0, credit: amount, allocation: one(unit.id, amount) }] };
}
