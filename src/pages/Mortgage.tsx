// Immeuble › Hypothèque: the rates over time and, read from the books, the interest, the capital repaid and the balance
// of each year (_shared/bills.ts). Beside them, the same three figures as the loan's statements give them: a gap says
// a payment is missing from the books or was classed wrong.
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { type MortgageRate, MORTGAGE_ACCOUNTS, mortgageYears, rateOn, statementYears } from "@shared/bills.ts";
import { Empty, Field, Sheet, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const FREQ = { hebdomadaire: "Chaque semaine", aux_deux_semaines: "Aux deux semaines", mensuel: "Chaque mois" } as const;
const pctOf = (x: number) => `${x.toLocaleString("fr-CA", { maximumFractionDigits: 3 })} %`; // already a percent
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

export function MortgageView({ buildingId }: { buildingId: string }) {
  const rates = useTable("mortgage_rates").filter((r) => r.building_id === buildingId).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const accounts = useTable("ledger_accounts"), entries = useTable("journal_entries");
  const loansAt = useTable("bank_accounts").filter((b) => b.building_id === buildingId && b.kind === "pret");
  const all = useTable("bank_transactions");
  const { tz } = useHousehold(), today = useToday(tz);
  const [rate, setRate] = useState<Partial<MortgageRate> | null>(null);
  const books = useMemo(() => mortgageYears(entries, accounts, buildingId), [entries, accounts, buildingId]);
  const bank = useMemo(() => statementYears(all.filter((t) => !t.deleted_at && loansAt.some((b) => b.id === t.bank_account_id))), [all, loansAt]);
  const loans = [...new Set(rates.map((r) => r.loan))];
  const last = books[books.length - 1];

  return (
    <>
      <div className="stat-row">
        {last && <div className="card stat"><span className="small muted">Solde au 31 décembre {last.year}</span>
          <b className="num big"><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.loan, au: `${last.year}-12-31` })}>{money(last.balance)}</Drill></b></div>}
        {loans.map((loan) => {
          const now = rateOn(rates, loan, today);
          return (
            <div key={loan} className="card stat"><span className="small muted">Taux en vigueur · {loan}</span>
              <b className="num big">{now ? pctOf(now.rate) : "Aucun"}</b>
              {now && <span className="small muted">depuis le {now.start_date}{now.payment ? ` · versement ${money(now.payment)}` : ""}</span>}</div>
          );
        })}
      </div>

      <div className="card flush books-table">
        <table>
          <thead><tr><th className="left">Année</th><th>Intérêts</th><th>au relevé</th><th>Capital remboursé</th><th>au relevé</th><th>Solde au 31 déc.</th><th>au relevé</th></tr></thead>
          <tbody>{books.map((m) => {
            const y = booksPath.year(m.year), s = bank.get(m.year);
            const cell = (v: number | null | undefined, ref: number) => v == null ? <span className="muted">—</span>
              : near(v, ref) ? <span className="muted">{money(v)}</span> : <span className="tag danger" title={`Écart ${money(v - ref)}`}>{money(v)}</span>;
            return (
              <tr key={m.year}>
                <td className="left" data-label="Année">{m.year}</td>
                <td data-label="Intérêts"><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.interest, ...y })}>{money(m.interest)}</Drill></td>
                <td data-label="Au relevé">{cell(s?.interest, m.interest)}</td>
                <td data-label="Capital remboursé"><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.loan, ...y })}>{money(m.repaid)}</Drill></td>
                <td data-label="Au relevé">{cell(s?.capital, m.repaid)}</td>
                <td data-label="Solde"><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.loan, au: y.au })}>{money(m.balance)}</Drill></td>
                <td data-label="Au relevé">{cell(s?.balance, m.balance)}</td>
              </tr>
            );
          })}</tbody>
        </table>
        {!books.length && <Empty>Aucun mouvement sur les comptes de l'hypothèque.</Empty>}
      </div>
      <p className="small muted">Intérêts et capital lus dans les livres (comptes {MORTGAGE_ACCOUNTS.interest} et {MORTGAGE_ACCOUNTS.loan}) ; « au relevé » : ce que disent les
        relevés du prêt ({loansAt.map((b) => b.code).join(", ") || "aucun compte de prêt"}). Un montant encadré diffère des livres.</p>

      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><b className="grow">Historique des taux</b>
          <button className="btn small" onClick={() => setRate({ building_id: buildingId, loan: loans[0] ?? "PR1", start_date: today, rate: rates[0]?.rate ?? 5 })}><Plus />Taux</button></div>
        <div className="list flush">
          {rates.map((r) => (
            <button key={r.id} onClick={() => setRate(r)}>
              <span className="grow small">{r.start_date} · {r.loan}{r.prime_rate != null ? ` · préférentiel ${pctOf(r.prime_rate)}${r.discount ? ` − ${pctOf(r.discount)}` : ""}` : ""}
                {r.payment ? ` · versement ${money(r.payment)}` : ""}</span>
              <span className="num">{pctOf(r.rate)}</span>
            </button>
          ))}
          {!rates.length && <Empty>Aucun taux.</Empty>}
        </div>
      </div>
      {rate && <RateSheet rate={rate} onClose={() => setRate(null)} />}
    </>
  );
}

function RateSheet({ rate, onClose }: { rate: Partial<MortgageRate>; onClose: () => void }) {
  const [f, setF] = useState<Partial<MortgageRate>>(rate);
  const num = (v: string) => (v === "" ? null : Number(v));
  const asPct = (x: number | null | undefined) => (x == null ? "" : String(x));
  const fromPct = (v: string) => (v === "" ? null : Math.round(Number(v) * 10_000) / 10_000);
  const ok = !!f.loan?.trim() && !!f.start_date && f.rate != null && f.rate >= 0;
  const save = () => { store.put("mortgage_rates", { ...f, loan: f.loan!.trim(), note: f.note?.trim() || null } as MortgageRate); toast("Taux enregistré"); onClose(); };
  return (
    <Sheet title={f.id ? `Taux du ${f.start_date}` : "Nouveau taux"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("mortgage_rates", f.id!); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>
      </>}>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Prêt"><input className="input" style={{ width: 100 }} value={f.loan ?? ""} onChange={(e) => setF({ ...f, loan: e.target.value })} /></Field>
        <Field label="Depuis le"><input type="date" className="input" value={f.start_date ?? ""} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Taux (%)"><input type="number" step="0.001" className="input" style={{ width: 110 }} value={asPct(f.rate)} onChange={(e) => setF({ ...f, rate: fromPct(e.target.value) ?? undefined })} /></Field>
        <Field label="Préférentiel (%)"><input type="number" step="0.001" className="input" style={{ width: 110 }} value={asPct(f.prime_rate)} onChange={(e) => setF({ ...f, prime_rate: fromPct(e.target.value) })} /></Field>
        <Field label="Escompte (%)"><input type="number" step="0.001" className="input" style={{ width: 110 }} value={asPct(f.discount)} onChange={(e) => setF({ ...f, discount: fromPct(e.target.value) })} /></Field>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Versement ($)"><input type="number" step="0.01" className="input" style={{ width: 130 }} value={f.payment ?? ""} onChange={(e) => setF({ ...f, payment: num(e.target.value) })} /></Field>
        <Field label="Fréquence"><select className="input" value={f.frequency ?? ""} onChange={(e) => setF({ ...f, frequency: (e.target.value || null) as MortgageRate["frequency"] })}>
          <option value="">Non précisée</option>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}
