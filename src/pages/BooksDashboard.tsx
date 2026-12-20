// Immeuble › Tableau de bord, as the former app opened: the building drawn with each unit's month, then the figures one
// looks at first (bank, lines to class, bills to pay, rent owed, the year's result, the mortgage), what is coming due, and
// the latest lines of the statements. Every figure leads to what makes it up.
import { useMemo } from "react";
import { billState, mortgageYears } from "@shared/bills.ts";
import { incomeStatement, trialBalance } from "@shared/ledger.ts";
import { monthOf, tenantLedger } from "@shared/rent.ts";
import { openDeadlines } from "@shared/tal.ts";
import { BuildingPlan } from "../components/BuildingPlan";
import { Empty } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { useHousehold, useTable, useToday } from "../lib/hooks";

export function Dashboard({ buildingId }: { buildingId: string }) {
  const { tz } = useHousehold(), today = useToday(tz), year = Number(today.slice(0, 4));
  const building = useTable("buildings").find((b) => b.id === buildingId);
  const units = useTable("building_units").filter((u) => u.building_id === buildingId && u.active);
  const accounts = useTable("ledger_accounts"), all = useTable("journal_entries");
  const entries = useMemo(() => all.filter((e) => e.building_id === buildingId), [all, buildingId]);
  const banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId && b.active);
  const lines = useTable("bank_transactions").filter((t) => !t.deleted_at && banks.some((b) => b.id === t.bank_account_id));
  const bills = useTable("bills").filter((b) => b.building_id === buildingId && !b.deleted_at), payments = useTable("bill_payments"), suppliers = useTable("suppliers");
  const leases = useTable("leases").filter((l) => l.building_id === buildingId && !l.deleted_at);
  const cases = useTable("tal_cases").filter((c) => c.building_id === buildingId), parties = useTable("tal_parties"), papers = useTable("tal_documents"), reminders = useTable("tal_reminders");

  const order = (a: { posted_on: string; seq: number | null }, b: { posted_on: string; seq: number | null }) => b.posted_on.localeCompare(a.posted_on) || (b.seq ?? 0) - (a.seq ?? 0);
  // Each current account: its last statement balance, and the books' balance of its ledger account on that day (a gap
  // means a line missing from the books, or classed twice)
  const current = banks.filter((b) => b.kind === "courant").map((b) => {
    const last = lines.filter((t) => t.bank_account_id === b.id && t.balance != null).sort(order)[0];
    const books = trialBalance(entries, accounts.filter((a) => a.id === b.ledger_account_id), { to: last?.posted_on ?? today, building_id: buildingId })[0]?.balance ?? 0;
    return { bank: b, last, books };
  });
  const todo = lines.filter((t) => !t.entry_id && !t.ignored_at);
  const open = bills.map((b) => ({ b, s: billState(b, payments) })).filter((x) => x.s.state === "a_payer" || x.s.state === "partielle");
  const from = building?.rent_tracking_from ? monthOf(building.rent_tracking_from) : null;
  const owed = useMemo(() => units.filter((u) => !u.owner_occupied).map((u) => tenantLedger(u.id, leases, entries, accounts, monthOf(today), undefined, from).balance)
    .reduce((s, x) => s + Math.max(0, x), 0), [units, leases, entries, accounts, today, from]);
  const result = useMemo(() => incomeStatement(entries, accounts, units, { from: `${year}-01-01`, to: today, building_id: buildingId }).totals, [entries, accounts, units, year, today, buildingId]);
  const mortgage = useMemo(() => mortgageYears(entries, accounts, buildingId), [entries, accounts, buildingId]).at(-1);
  const due = [
    ...openDeadlines(cases, parties, papers, reminders, today).map((d) => ({ due: d.due, what: `TAL · ${d.label}`, late: d.state === "en_retard", to: "/immeuble/tal" })),
    ...open.filter((x) => x.b.due_on).map((x) => ({ due: x.b.due_on!, what: `Facture ${suppliers.find((s) => s.id === x.b.supplier_id)?.name ?? ""} · ${money(x.s.left)}`,
      late: x.b.due_on! < today, to: booksPath.bill(x.b.id) })),
  ].sort((a, b) => a.due.localeCompare(b.due)).slice(0, 8);
  const recent = [...lines].sort(order).slice(0, 8);
  const bankCode = (id: string) => banks.find((b) => b.id === id)?.code ?? "";

  return (
    <>
      <div className="dash-top">
      <BuildingPlan buildingId={buildingId} />
      <div className="stat-row">
        {current.map(({ bank, last, books }) => {
          const ledger = accounts.find((a) => a.id === bank.ledger_account_id);
          const gap = last ? Math.round((last.balance! - books) * 100) / 100 : 0;
          return (
            <div key={bank.id} className="card stat"><span className="small muted">{bank.label || bank.code}{last ? ` au ${last.posted_on}` : ""}</span>
              {last ? <b className="num big"><Drill to={booksPath.bankLine(last.id)}>{money(last.balance!)}</Drill></b> : <span className="small muted">Aucun solde lu au relevé</span>}
              {ledger && <span className="small muted">aux livres <Drill to={booksPath.ledger({ compte: ledger.code, au: last?.posted_on ?? today })}>{money(books)}</Drill>
                {last && Math.abs(gap) > 0.004 && <span className="tag danger" style={{ marginLeft: 6 }}>écart {money(gap)}</span>}</span>}
            </div>
          );
        })}
        <div className="card stat"><span className="small muted">Lignes à classer</span>
          <b className="num big"><Drill to="/immeuble/banque">{todo.length}</Drill></b></div>
        <div className="card stat"><span className="small muted">Factures à payer</span>
          <b className="num big"><Drill to="/immeuble/factures">{money(open.reduce((s, x) => s + x.s.left, 0))}</Drill></b>
          <span className="small muted">{plural(open.length, "facture")}</span></div>
        <div className="card stat"><span className="small muted">Loyers dus</span>
          <b className="num big" style={owed > 0.004 ? { color: "var(--danger)" } : undefined}><Drill to="/immeuble/baux">{money(owed)}</Drill></b></div>
        <div className="card stat"><span className="small muted">Résultat {year} à ce jour</span>
          <b className="num big"><Drill to={booksPath.report(year)}>{money(result.net)}</Drill></b>
          <span className="small muted">revenus {money(result.revenue)} · dépenses {money(result.expenses)}</span></div>
        {mortgage && <div className="card stat"><span className="small muted">Hypothèque au 31 déc. {mortgage.year}</span>
          <b className="num big"><Drill to="/immeuble/hypotheque">{money(mortgage.balance)}</Drill></b></div>}
      </div>
      </div>

      <div className="dash-cols">
        <div className="card flush list">
          <div className="head"><b>Prochaines échéances</b></div>
          {due.map((d, i) => (
            <div key={i} className="row" style={{ gap: 10 }}>
              <span className="num small" style={d.late ? { color: "var(--danger)" } : undefined}>{d.due}</span>
              <span className="grow"><Drill to={d.to}>{d.what}</Drill></span>
              {d.late && <span className="tag danger">En retard</span>}
            </div>
          ))}
          {!due.length && <Empty>Rien d'attendu.</Empty>}
        </div>
        <div className="card flush books-table">
          <table>
            <thead><tr><th>Date</th><th>Compte</th><th className="left">Description</th><th>Montant</th></tr></thead>
            <tbody>{recent.map((t) => (
              <tr key={t.id}>
                <td data-label="Date" className="num">{t.posted_on}</td>
                <td data-label="Compte" className="left">{bankCode(t.bank_account_id)}</td>
                <td data-label="Description" className="left"><Drill to={booksPath.bankLine(t.id)}>{t.description}</Drill>
                  {!t.entry_id && !t.ignored_at && <span className="tag warn" style={{ marginLeft: 6 }}>À classer</span>}</td>
                <td data-label="Montant" className="num">{money(t.amount)}</td>
              </tr>
            ))}</tbody>
          </table>
          {!recent.length && <Empty>Aucune ligne de relevé.</Empty>}
        </div>
      </div>
    </>
  );
}
