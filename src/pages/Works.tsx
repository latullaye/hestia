// Immeuble › Travaux: the works (repairs, improvements, capital), the capital cost allowance (DPA) class by class, and
// the mortgage: its rates over time and, read from the books, the interest and capital of each year (_shared/bills.ts).
// The DPA claimed is the family's own figure (their tax return): Hestia shows the maximum, it never decides the claim.
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { type CapitalProject, type CcaClass, type MortgageRate, CCA_CLASSES, MORTGAGE_ACCOUNTS, ccaSchedule, mortgageYears, projectCost, rateOn } from "@shared/bills.ts";
import { Empty, Field, Sheet, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const KINDS = { reparation: "Réparation (dépense)", amelioration: "Amélioration", capital: "Immobilisation (DPA)" } as const;
const STATUS = { en_cours: "En cours", termine: "Terminé", annule: "Annulé" } as const;
const FREQ = { hebdomadaire: "Chaque semaine", aux_deux_semaines: "Aux deux semaines", mensuel: "Chaque mois" } as const;
const pct = (x: number) => `${(x * 100).toLocaleString("fr-CA", { maximumFractionDigits: 3 })} %`; // a fraction (the DPA)
const pctOf = (x: number) => `${x.toLocaleString("fr-CA", { maximumFractionDigits: 3 })} %`; // already a percent (the mortgage)

export function WorksView({ buildingId }: { buildingId: string }) {
  const projects = useTable("capital_projects").filter((p) => p.building_id === buildingId).sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "") || a.name.localeCompare(b.name));
  const bills = useTable("bills").filter((b) => b.building_id === buildingId);
  const classes = useTable("cca_classes").filter((c) => c.building_id === buildingId).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const rates = useTable("mortgage_rates").filter((r) => r.building_id === buildingId).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const accounts = useTable("ledger_accounts"), entries = useTable("journal_entries");
  const { tz } = useHousehold(), today = useToday(tz), year = Number(today.slice(0, 4));
  const [project, setProject] = useState<Partial<CapitalProject> | null>(null), [cls, setCls] = useState<Partial<CcaClass> | null>(null);
  const [rate, setRate] = useState<Partial<MortgageRate> | null>(null);
  const mortgage = useMemo(() => mortgageYears(entries, accounts, buildingId), [entries, accounts, buildingId]);
  const loans = [...new Set(rates.map((r) => r.loan))];

  return (
    <>
      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><b className="grow">Travaux</b>
          <button className="btn small" onClick={() => setProject({ building_id: buildingId, status: "en_cours", classification: "reparation", fiscal_year: year })}><Plus />Ajouter</button></div>
        <div className="list flush">
          {projects.map((p) => (
            <button key={p.id} onClick={() => setProject(p)}>
              <span className="col grow" style={{ alignItems: "flex-start", gap: 2 }}>
                <span>{p.name}</span>
                <span className="small muted">{KINDS[p.classification]}{p.cca_class ? ` · ${p.cca_class}` : ""}{p.fiscal_year ? ` · ${p.fiscal_year}` : ""} · {STATUS[p.status]}</span>
              </span>
              <span className="num">{money(projectCost(p, bills))}</span>
            </button>
          ))}
          {!projects.length && <Empty>Aucuns travaux.</Empty>}
        </div>
        <span className="small muted">Le coût est celui donné à la main, sinon le total des factures liées aux travaux. Seuls les travaux « immobilisation » entrent dans la DPA.</span>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><b className="grow">Déduction pour amortissement</b>
          <button className="btn small" onClick={() => setCls({ building_id: buildingId, code: "cl1", label: CCA_CLASSES[0].label, rate: CCA_CLASSES[0].rate, start_year: year, opening_ucc: 0, claims: {} })}><Plus />Catégorie</button></div>
        {classes.map((c) => <ClassSchedule key={c.id} cls={c} projects={projects} bills={bills} upTo={year} onEdit={() => setCls(c)} />)}
        {!classes.length && <Empty>Aucune catégorie de DPA.</Empty>}
        <span className="small muted">Le maximum suit la règle de la demi-année pour les ajouts. Le soutien à l'investissement accéléré peut permettre davantage la première
          année : inscris ce que vous avez réellement demandé, c'est ce chiffre qui compte. Une DPA ne peut pas créer ni augmenter une perte locative.</span>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><b className="grow">Hypothèque</b>
          <button className="btn small" onClick={() => setRate({ building_id: buildingId, loan: loans[0] ?? "PR1", start_date: today, rate: rates[0]?.rate ?? 5 })}><Plus />Taux</button></div>
        {loans.map((loan) => {
          const now = rateOn(rates, loan, today);
          return <span key={loan}>{loan} : {now ? <><b className="num">{pctOf(now.rate)}</b> depuis le {now.start_date}{now.payment ? ` · versement ${money(now.payment)}` : ""}</> : "aucun taux en vigueur"}</span>;
        })}
        {mortgage.length > 0 && (<div style={{ overflowX: "auto" }}>
          <table className="small num" style={{ width: "100%", borderCollapse: "collapse", whiteSpace: "nowrap" }}>
            <thead><tr style={{ textAlign: "right" }}><th style={{ textAlign: "left" }}>Année</th><th>Intérêts</th><th>Capital remboursé</th><th>Solde au 31 déc.</th></tr></thead>
            <tbody>{mortgage.map((m) => {
              const y = booksPath.year(m.year);
              return <tr key={m.year} style={{ textAlign: "right" }}><td style={{ textAlign: "left" }}>{m.year}</td>
                <td><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.interest, ...y })}>{money(m.interest)}</Drill></td>
                <td><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.loan, ...y })}>{money(m.repaid)}</Drill></td>
                <td><Drill to={booksPath.ledger({ compte: MORTGAGE_ACCOUNTS.loan, au: y.au })}>{money(m.balance)}</Drill></td></tr>;
            })}</tbody>
          </table></div>
        )}
        <span className="small muted">Intérêts et capital lus dans les livres (comptes 5100 et 2300).</span>
        <div className="list flush">
          {rates.map((r) => (
            <button key={r.id} onClick={() => setRate(r)}>
              <span className="grow small">{r.start_date} · {r.loan}{r.prime_rate != null ? ` · préférentiel ${pctOf(r.prime_rate)}${r.discount ? ` − ${pctOf(r.discount)}` : ""}` : ""}</span>
              <span className="num">{pctOf(r.rate)}</span>
            </button>
          ))}
        </div>
      </div>
      {project && <ProjectSheet project={project} onClose={() => setProject(null)} />}
      {cls && <ClassSheet cls={cls} taken={classes.filter((c) => c.id !== cls.id).map((c) => c.code)} onClose={() => setCls(null)} />}
      {rate && <RateSheet rate={rate} onClose={() => setRate(null)} />}
    </>
  );
}

function ClassSchedule({ cls, projects, bills, upTo, onEdit }: { cls: CcaClass; projects: CapitalProject[]; bills: Parameters<typeof ccaSchedule>[2]; upTo: number; onEdit: () => void }) {
  const years = ccaSchedule(cls, projects, bills, upTo);
  const claim = (year: number, v: string) => {
    const claims = { ...cls.claims };
    if (v === "") delete claims[String(year)]; else claims[String(year)] = Math.round(Number(v) * 100) / 100;
    store.put("cca_classes", { id: cls.id, claims });
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      <button className="tap" style={{ textAlign: "left" }} onClick={onEdit}><b>{cls.label}</b> <span className="small muted">· taux {pct(cls.rate)}</span></button>
      <div style={{ overflowX: "auto" }}>
        <table className="small num" style={{ width: "100%", borderCollapse: "collapse", whiteSpace: "nowrap" }}>
          <thead><tr style={{ textAlign: "right" }}><th style={{ textAlign: "left" }}>Année</th><th>FNACC au début</th><th>Ajouts</th><th>Maximum</th><th>Demandée</th><th>FNACC à la fin</th></tr></thead>
          <tbody>{years.map((y) => (
            <tr key={y.year} style={{ textAlign: "right" }}>
              <td style={{ textAlign: "left" }}>{y.year}</td><td>{money(y.opening)}</td><td>{y.additions ? money(y.additions) : ""}</td><td>{money(y.max)}</td>
              <td><input type="number" step="0.01" inputMode="decimal" className="input" style={{ width: 110, textAlign: "right" }} aria-label={`DPA demandée en ${y.year}`}
                defaultValue={y.claimed ?? ""} onBlur={(e) => { if (e.target.value !== String(y.claimed ?? "")) claim(y.year, e.target.value); }} /></td>
              <td>{money(y.closing)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {years.some((y) => y.claimed != null && y.claimed > y.max + 0.004) && <span className="small" style={{ color: "var(--warn)" }}>Une année demande plus que le maximum calculé : vérifie avec la déclaration (soutien accéléré, ajout mal daté).</span>}
    </div>
  );
}

function ProjectSheet({ project, onClose }: { project: Partial<CapitalProject>; onClose: () => void }) {
  const [f, setF] = useState<Partial<CapitalProject>>(project);
  const num = (v: string) => (v === "" ? null : Number(v));
  const save = () => {
    store.put("capital_projects", { ...f, name: f.name!.trim(), contractor: f.contractor?.trim() || null, note: f.note?.trim() || null,
      cca_class: f.classification === "capital" ? f.cca_class || null : null } as CapitalProject);
    toast(f.id ? "Travaux modifiés" : "Travaux ajoutés"); onClose();
  };
  return (
    <Sheet title={f.id ? f.name! : "Nouveaux travaux"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("capital_projects", f.id!); toast("Travaux retirés"); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!f.name?.trim()} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Nom"><input className="input" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Entrepreneur"><input className="input" value={f.contractor ?? ""} onChange={(e) => setF({ ...f, contractor: e.target.value })} /></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Nature"><select className="input" value={f.classification} onChange={(e) => setF({ ...f, classification: e.target.value as CapitalProject["classification"] })}>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="État"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as CapitalProject["status"] })}>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>
      {f.classification === "capital" && <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Catégorie de DPA"><select className="input" value={f.cca_class ?? ""} onChange={(e) => setF({ ...f, cca_class: e.target.value || null })}>
          <option value="">À décider</option>{CCA_CLASSES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></Field>
        <Field label="Année de mise en service"><input type="number" className="input" style={{ width: 100 }} value={f.fiscal_year ?? ""} onChange={(e) => setF({ ...f, fiscal_year: num(e.target.value) })} /></Field>
      </div>}
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Début"><input type="date" className="input" value={f.start_date ?? ""} onChange={(e) => setF({ ...f, start_date: e.target.value || null })} /></Field>
        <Field label="Fin"><input type="date" className="input" value={f.end_date ?? ""} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></Field>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Budget ($)"><input type="number" step="0.01" className="input" style={{ width: 130 }} value={f.budget ?? ""} onChange={(e) => setF({ ...f, budget: num(e.target.value) })} /></Field>
        <Field label="Coût réel ($)" hint="Vide : le total des factures liées."><input type="number" step="0.01" className="input" style={{ width: 130 }} value={f.cost ?? ""} onChange={(e) => setF({ ...f, cost: num(e.target.value) })} /></Field>
      </div>
      <Field label="Compte"><input className="input" style={{ width: 100 }} value={f.account ?? ""} onChange={(e) => setF({ ...f, account: e.target.value || null })} placeholder="1360" /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}

function ClassSheet({ cls, taken, onClose }: { cls: Partial<CcaClass>; taken: string[]; onClose: () => void }) {
  const [f, setF] = useState<Partial<CcaClass>>(cls);
  const ok = !!f.code && !taken.includes(f.code) && f.rate! > 0 && f.rate! <= 1 && !!f.start_year;
  const save = () => { store.put("cca_classes", { ...f, label: f.label?.trim() || f.code, note: f.note?.trim() || null } as CcaClass); toast("Catégorie enregistrée"); onClose(); };
  return (
    <Sheet title={f.id ? f.label! : "Nouvelle catégorie"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("cca_classes", f.id!); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Catégorie"><select className="input" value={f.code} onChange={(e) => { const c = CCA_CLASSES.find((x) => x.code === e.target.value)!; setF({ ...f, code: c.code, label: c.label, rate: c.rate }); }}>
        {CCA_CLASSES.map((c) => <option key={c.code} value={c.code} disabled={taken.includes(c.code)}>{c.label}</option>)}</select></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Taux (%)"><input type="number" step="0.5" className="input" style={{ width: 100 }} value={f.rate == null ? "" : Math.round(f.rate * 10_000) / 100} onChange={(e) => setF({ ...f, rate: Math.round(Number(e.target.value) * 100) / 10_000 })} /></Field>
        <Field label="Première année"><input type="number" className="input" style={{ width: 100 }} value={f.start_year ?? ""} onChange={(e) => setF({ ...f, start_year: Number(e.target.value) })} /></Field>
        <Field label="FNACC au début ($)"><input type="number" step="0.01" className="input" style={{ width: 140 }} value={f.opening_ucc ?? 0} onChange={(e) => setF({ ...f, opening_ucc: Number(e.target.value) || 0 })} /></Field>
      </div>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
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
