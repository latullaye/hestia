// Immeuble › Suivi des travaux: every bill of the works, one row per bill and works, as the family kept it in a
// spreadsheet (invoice, date, supplier, description, works, kind, capital or current, before taxes, management fee,
// taxes, total), with each project's capital and current totals. Read from the bills' lines (_shared/bills.ts,
// projectExpenses): a line names its works, its kind and whether it is the fee; its account says capital or current.
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type Bill, type ProjectExpense, expenseTotals, projectExpenses } from "@shared/bills.ts";
import { Empty } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { useHousehold, useToday } from "../lib/hooks";
import { type Col, SortHead, useColumns } from "../lib/table";
import { BillSheet, blank, useBills } from "./Bills";

const KIND = { travaux: "Travaux", accessoire: "Coût accessoire" } as const;
const CLASS = { capital: "Dépense en capital", courante: "Dépense courante" } as const;
const SHORT = { capital: "Capital", courante: "Courante" } as const; // in the rows, where the heading says the rest

export function WorksTrackingView({ buildingId }: { buildingId: string }) {
  const b = useBills(buildingId), { tz } = useHousehold(), today = useToday(tz);
  const [params, setParams] = useSearchParams();
  const projet = params.get("projet") ?? "", annee = params.get("annee") ?? "", classe = params.get("classe") ?? "";
  const set = (o: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: true });
  };
  const [bill, setBill] = useState<Partial<Bill> | null>(null);

  const all = useMemo(() => projectExpenses(b.bills, b.suppliers, b.accounts), [b.bills, b.suppliers, b.accounts]);
  const years = useMemo(() => [...new Set(all.map((r) => r.bill.issued_on.slice(0, 4)))].sort().reverse(), [all]);
  const name = (id: string) => b.projects.find((p) => p.id === id)?.name ?? "(travaux retirés)";
  // The year and the class narrow everything; the works only narrow the detail, so the summary still compares them
  const scoped = all.filter((r) => (!annee || r.bill.issued_on.startsWith(annee)) && (!classe || (classe === "capital") === r.capital));
  const list = projet ? scoped.filter((r) => r.project_id === projet) : scoped;

  // Columns that would stay empty are left out (the fee, the taxes kept in one amount, the works when one is chosen)
  const hasFee = list.some((r) => r.fee), hasTaxes = list.some((r) => r.taxes);
  const cols: Col<ProjectExpense>[] = ([
    { key: "facture", label: "Facture", value: (r) => r.bill.number, className: "left" },
    { key: "date", label: "Date", kind: "date", value: (r) => r.bill.issued_on },
    { key: "fournisseur", label: "Fournisseur", value: (r) => r.supplier, className: "left" },
    { key: "desc", label: "Description", value: (r) => r.description, className: "left" },
    { key: "projet", label: "Travaux", value: (r) => name(r.project_id), className: "left" },
    // The kind goes with the class (one column fewer on a laptop): "Courante, coût accessoire"
    { key: "classe", label: "Classification", value: (r) => `${r.capital ? SHORT.capital : SHORT.courante}${r.kind === "accessoire" ? `, ${KIND.accessoire.toLowerCase()}` : ""}`, className: "left" },
    { key: "ht", label: "Avant taxes", kind: "number", value: (r) => r.ht },
    { key: "frais", label: "Frais gestion", kind: "number", value: (r) => r.fee },
    { key: "taxes", label: "Taxes", kind: "number", value: (r) => r.taxes },
    { key: "montant", label: "Montant", kind: "number", value: (r) => r.total },
  ] as Col<ProjectExpense>[]).filter((c) => (c.key !== "frais" || hasFee) && (c.key !== "taxes" || hasTaxes) && (c.key !== "projet" || !projet));
  const shown = new Set(cols.map((c) => c.key)), before = cols.findIndex((c) => c.key === "ht");
  const t = useColumns(list, cols);
  const sum = expenseTotals(t.rows);

  const byProject = useMemo(() => {
    const ids = [...new Set(scoped.map((r) => r.project_id))];
    return ids.map((id) => ({ id, project: b.projects.find((p) => p.id === id), first: scoped.find((r) => r.project_id === id)!.bill.issued_on,
      totals: expenseTotals(scoped.filter((r) => r.project_id === id)) })).sort((x, y) => x.first.localeCompare(y.first));
  }, [scoped, b.projects]);
  const overall = expenseTotals(scoped);

  return (
    <>
      <div className="filters">
        <label className="filter"><span>Année</span><select className="input" value={annee} onChange={(e) => set({ annee: e.target.value })}>
          <option value="">Toutes</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label className="filter"><span>Travaux</span><select className="input" value={projet} onChange={(e) => set({ projet: e.target.value })}>
          <option value="">Tous</option>{[...b.projects].sort((x, y) => x.name.localeCompare(y.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="filter"><span>Classification</span><select className="input" value={classe} onChange={(e) => set({ classe: e.target.value })}>
          <option value="">Toutes</option><option value="capital">{CLASS.capital}</option><option value="courante">{CLASS.courante}</option></select></label>
        <span className="grow" />
        <button className="btn primary" disabled={!b.suppliers.length} onClick={() => setBill(blank(buildingId, today, projet || null))}><Plus />Facture</button>
      </div>

      {byProject.length > 0 && (
        <div className="card flush scroll-x">
          <table className="dense">
            <thead><tr><th className="left">Travaux</th><th>Dépense en capital</th><th>Dépense courante</th><th>Total</th><th>Factures</th></tr></thead>
            <tbody>{byProject.map(({ id, project, totals }) => (
              <tr key={id} className={projet === id ? "on" : undefined}>
                <td className="left">
                  <button className="link" aria-pressed={projet === id} onClick={() => set({ projet: projet === id ? "" : id })}>{project?.name ?? "(travaux retirés)"}</button>
                  {project?.cost != null && <span className="tiny muted"> · coût inscrit à la main : {money(project.cost)}</span>}
                </td>
                <td>{totals.capital ? money(totals.capital) : ""}</td><td>{totals.current ? money(totals.current) : ""}</td><td><b>{money(totals.total)}</b></td>
                <td>{totals.count}</td>
              </tr>
            ))}</tbody>
            {byProject.length > 1 && <tfoot><tr className="sum"><td className="left">Total</td><td>{money(overall.capital)}</td><td>{money(overall.current)}</td>
              <td>{money(overall.total)}</td><td>{overall.count}</td></tr></tfoot>}
          </table>
        </div>
      )}

      <p className="tiny muted">{plural(t.rows.length, "ligne")}{projet ? ` · ${name(projet)}` : ""}{t.filtered && <> · <button className="link" onClick={t.clear}>effacer les filtres des colonnes</button></>}</p>
      <div className="card flush scroll-x">
        <table className="dense works">
          <SortHead cols={cols} t={t} />
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.key}>
                <td className="left"><Drill to={booksPath.bill(r.bill.id)}>{r.bill.number || "(sans numéro)"}</Drill></td>
                <td>{r.bill.issued_on}</td>
                <td className="left wrap">{r.supplier}</td>
                <td className="left wrap">{r.description}</td>
                {shown.has("projet") && <td className="left wrap">{name(r.project_id)}</td>}
                <td className="left"><span className={`tag${r.capital ? " accent" : ""}`} title={`${r.capital ? CLASS.capital : CLASS.courante}, compte ${r.accounts.join(", ")}`}>{r.capital ? SHORT.capital : SHORT.courante}</span>
                  {r.kind === "accessoire" && <div className="tiny muted">{KIND.accessoire}</div>}</td>
                <td>{money(r.ht)}</td>{hasFee && <td>{r.fee ? money(r.fee) : ""}</td>}{hasTaxes && <td>{r.taxes ? money(r.taxes) : ""}</td>}
                <td><Drill to={booksPath.bill(r.bill.id)}>{money(r.total)}</Drill></td>
              </tr>
            ))}
          </tbody>
          {t.rows.length > 0 && <tfoot>
            <tr className="sum"><td className="left" colSpan={before}><span className="stay">Total</span></td><td>{money(sum.ht)}</td>{hasFee && <td>{money(sum.fee)}</td>}{hasTaxes && <td>{money(sum.taxes)}</td>}<td>{money(sum.total)}</td></tr>
            <tr><td className="left muted" colSpan={cols.length - 1}><span className="stay">dont dépenses en capital</span></td><td>{money(sum.capital)}</td></tr>
            <tr><td className="left muted" colSpan={cols.length - 1}><span className="stay">dont dépenses courantes</span></td><td>{money(sum.current)}</td></tr>
          </tfoot>}
        </table>
        {!t.rows.length && <Empty>{all.length ? "Aucune ligne pour ces filtres." : "Aucune facture liée à des travaux. Dans une facture, choisis ses travaux (ou ceux d'une ligne)."}</Empty>}
      </div>
      <p className="small muted">Une ligne passée à un compte d'actif est une dépense en capital (elle entre dans le coût de l'immeuble, et dans la DPA si les travaux
        sont une immobilisation) ; à un compte de dépense, elle est courante. Dans une facture, chaque ligne peut nommer ses propres travaux, être un coût
        accessoire (permis, plans, évaluation) ou les frais de gestion de l'entrepreneur.</p>
      {bill && <BillSheet bill={bill} b={b} today={today} onClose={() => setBill(null)} />}
    </>
  );
}
