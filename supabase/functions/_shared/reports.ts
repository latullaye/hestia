// The building's reports for a year: the rental income as the tax return wants it (the family's own unit apart, the
// DPA, which may not create a loss), the balance sheet, the analysis (value, equity, return, what living there costs),
// and the general ledger as a CSV for the archives. Pure: the app, Claude's tools, the tests.
import { type BuildingUnit, type IncomeStatement, type JournalEntry, type LedgerAccount, balanceSheet, cents, dollars, incomeStatement } from "./ledger.ts";
import type { BankAccount } from "./bank.ts";
import { type Bill, type BillPayment, type CapitalProject, type CcaClass, ccaSchedule, mortgageYears, rentalShare } from "./bills.ts";

export type PropertyValuation = { id: string; building_id: string; kind: "externe" | "municipale" | "autre"; valued_on: string; value: number;
  source_date: string | null; appraiser: string | null; note: string | null; deleted_at?: string | null };
export type OwnerRent = { id: string; building_id: string; unit_id: string; start_date: string; end_date: string | null; monthly_rent: number; note: string | null; deleted_at?: string | null };

const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);

export type Books = { building_id: string; entries: JournalEntry[]; accounts: LedgerAccount[]; units: BuildingUnit[];
  cca: CcaClass[]; projects: CapitalProject[]; bills: Bill[]; valuations: PropertyValuation[]; ownerRents: OwnerRent[];
  banks: BankAccount[]; payments: BillPayment[] }; // which accounts are cash, and what each payment was for (cash-flow.ts)

export type RentalYear = {
  year: number; statement: IncomeStatement;
  netBeforeCca: number;                                   // the deductible part: the family's unit left out
  cca: { code: string; label: string; max: number; claimed: number | null }[];
  ccaClaimed: number; ccaMax: number; ccaLimit: number;    // the limit: the DPA may not create or increase a rental loss
  netAfterCca: number;
  units: { unit: BuildingUnit; revenue: number; expenses: number; net: number }[];
};
export function rentalYear(b: Books, year: number): RentalYear {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const units = b.units.filter((u) => u.building_id === b.building_id).sort((x, y) => x.sort_order - y.sort_order);
  const statement = incomeStatement(b.entries, b.accounts, units, { from, to, building_id: b.building_id });
  const share = rentalShare(b.units, b.building_id);
  const cca = live(b.cca).filter((c) => c.building_id === b.building_id && c.start_year <= year).map((c) => {
    const y = ccaSchedule(c, b.projects, b.bills, year, share, b.accounts).find((r) => r.year === year);
    return { code: c.code, label: c.label, max: y?.max ?? 0, claimed: y?.claimed ?? null };
  });
  const ccaClaimed = dollars(cca.reduce((s, c) => s + cents(c.claimed ?? 0), 0)), ccaMax = dollars(cca.reduce((s, c) => s + cents(c.max), 0));
  const netBeforeCca = statement.totals.netDeductible, ccaLimit = Math.max(0, netBeforeCca);
  const per = (u: BuildingUnit, rows: IncomeStatement["revenue"]) => dollars(rows.reduce((s, r) => s + cents(r.byUnit[u.id] ?? 0), 0));
  return {
    year, statement, netBeforeCca, cca, ccaClaimed, ccaMax, ccaLimit, netAfterCca: dollars(cents(netBeforeCca) - cents(ccaClaimed)),
    units: units.map((u) => {
      const revenue = per(u, statement.revenue), expenses = per(u, statement.expenses);
      return { unit: u, revenue, expenses, net: dollars(cents(revenue) - cents(expenses)) };
    }),
  };
}

// What the family's unit would have been rented for, over the year (its economic rent), month by month
export function ownerRentFor(rents: OwnerRent[], unitId: string, year: number): number {
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const day = `${year}-${String(m).padStart(2, "0")}-01`;
    const r = live(rents).filter((x) => x.unit_id === unitId && x.start_date <= day && (!x.end_date || x.end_date >= day))
      .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
    if (r) total += cents(r.monthly_rent);
  }
  return dollars(total);
}

export type Analysis = {
  value: PropertyValuation | null; debt: number; equity: number | null;
  returnOnValue: number | null;                           // the deductible result before DPA, over the value
  owner: { unit: BuildingUnit; cost: number; economicRent: number }[]; // what living there cost (its share of the expenses, less its revenue) against its rent
};
export function analysis(b: Books, year: number, r: RentalYear = rentalYear(b, year)): Analysis {
  const end = `${year}-12-31`;
  const value = live(b.valuations).filter((v) => v.building_id === b.building_id && v.valued_on <= end).sort((x, y) => y.valued_on.localeCompare(x.valued_on))[0] ?? null;
  const debt = mortgageYears(b.entries, b.accounts, b.building_id).filter((m) => m.year <= year).at(-1)?.balance ?? 0;
  return {
    value, debt, equity: value ? dollars(cents(value.value) - cents(debt)) : null,
    returnOnValue: value ? Math.round((r.netBeforeCca / value.value) * 10_000) / 10_000 : null,
    owner: r.units.filter((u) => u.unit.owner_occupied).map((u) => ({ unit: u.unit, cost: dollars(cents(u.expenses) - cents(u.revenue)), economicRent: ownerRentFor(b.ownerRents, u.unit.id, year) })),
  };
}

export function yearBalance(b: Books, year: number) {
  return balanceSheet(b.entries, b.accounts, `${year}-12-31`, `${year}-01-01`, b.building_id);
}

// The general ledger as a CSV (one row per line, its split by unit in one column), for the archives
const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const amount = (x: number) => (x ? x.toFixed(2).replace(".", ",") : "");
export function journalCsv(b: Pick<Books, "building_id" | "entries" | "accounts" | "units">, from: string, to: string): string {
  const acc = new Map(b.accounts.map((a) => [a.id, a])), unit = new Map(b.units.map((u) => [u.id, u.code]));
  const rows = [["date", "écriture", "description", "source", "compte", "nom du compte", "débit", "crédit", "mémo", "répartition"]];
  const entries = live(b.entries).filter((e) => e.building_id === b.building_id && e.entry_date >= from && e.entry_date <= to)
    .sort((x, y) => x.entry_date.localeCompare(y.entry_date) || x.id.localeCompare(y.id));
  for (const e of entries) for (const l of e.lines) {
    const a = acc.get(l.account_id);
    rows.push([e.entry_date, e.id, e.description, e.source, a?.code ?? "?", a?.name ?? "", amount(l.debit), amount(l.credit), l.memo ?? "",
      (l.allocation ?? []).map((x) => `${unit.get(x.unit_id) ?? "?"} ${amount(x.amount)}`).join(" | ")]);
  }
  return "\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\r\n"); // the BOM and ";": what Excel in French expects
}
