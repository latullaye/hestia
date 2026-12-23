// Immeuble › Travaux et DPA: the works (repairs, improvements, capital) and the capital cost allowance (DPA) class by
// class (_shared/bills.ts). The mortgage has its own screen (Mortgage.tsx).
// The DPA claimed is the family's own figure (their tax return): Hestia shows the maximum, it never decides the claim.
import { Plus } from "lucide-react";
import { useState } from "react";
import { type CapitalProject, type CcaClass, CCA_CLASSES, ccaSchedule, projectCost, rentalShare } from "@shared/bills.ts";
import type { LedgerAccount } from "@shared/ledger.ts";
import { AccountPicker, pickable } from "../components/AccountPicker";
import { Empty, Field, Sheet, toast } from "../components/ui";
import { Drill } from "../lib/books-nav";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const KINDS = { reparation: "Réparation (dépense)", amelioration: "Amélioration", capital: "Immobilisation (DPA)" } as const;
const STATUS = { en_cours: "En cours", termine: "Terminé", annule: "Annulé" } as const;
const pct = (x: number) => `${(x * 100).toLocaleString("fr-CA", { maximumFractionDigits: 3 })} %`; // a fraction (the DPA)

export function WorksView({ buildingId }: { buildingId: string }) {
  const projects = useTable("capital_projects").filter((p) => p.building_id === buildingId).sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "") || a.name.localeCompare(b.name));
  const bills = useTable("bills").filter((b) => b.building_id === buildingId);
  const classes = useTable("cca_classes").filter((c) => c.building_id === buildingId).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const share = rentalShare(useTable("building_units"), buildingId), accounts = useTable("ledger_accounts");
  const { tz } = useHousehold(), today = useToday(tz), year = Number(today.slice(0, 4));
  const [project, setProject] = useState<Partial<CapitalProject> | null>(null), [cls, setCls] = useState<Partial<CcaClass> | null>(null);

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
        <span className="small muted">Le coût est celui donné à la main, sinon le total des lignes de factures liées aux travaux (le détail : <Drill to="/immeuble/suivi-travaux">Suivi des travaux</Drill>).
          Seuls les travaux « immobilisation » entrent dans la DPA, pour leurs lignes passées à un compte d'actif.</span>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><b className="grow">Déduction pour amortissement</b>
          <button className="btn small" onClick={() => setCls({ building_id: buildingId, code: "cl1", label: CCA_CLASSES[0].label, rate: CCA_CLASSES[0].rate, start_year: year, opening_ucc: 0, claims: {} })}><Plus />Catégorie</button></div>
        {classes.map((c) => <ClassSchedule key={c.id} cls={c} projects={projects} bills={bills} accounts={accounts} upTo={year} share={share} onEdit={() => setCls(c)} />)}
        {!classes.length && <Empty>Aucune catégorie de DPA.</Empty>}
        {share < 1 && <span className="small muted">Seule la part louée s'amortit : les ajouts comptent {pct(share)} du coût des travaux (les logements loués, à parts égales), et la FNACC
          de départ s'inscrit pour cette part seulement.</span>}
        <span className="small muted">Le maximum suit la règle de la demi-année pour les ajouts. Le soutien à l'investissement accéléré peut permettre davantage la première
          année : inscris ce que vous avez réellement demandé, c'est ce chiffre qui compte. Une DPA ne peut pas créer ni augmenter une perte locative.</span>
      </div>

      {project && <ProjectSheet project={project} onClose={() => setProject(null)} />}
      {cls && <ClassSheet cls={cls} taken={classes.filter((c) => c.id !== cls.id).map((c) => c.code)} onClose={() => setCls(null)} />}
    </>
  );
}

function ClassSchedule({ cls, projects, bills, accounts, upTo, share, onEdit }: { cls: CcaClass; projects: CapitalProject[]; bills: Parameters<typeof ccaSchedule>[2];
  accounts: LedgerAccount[]; upTo: number; share: number; onEdit: () => void }) {
  const years = ccaSchedule(cls, projects, bills, upTo, share, accounts);
  const claim = (year: number, v: string) => {
    const claims = { ...cls.claims };
    if (v === "") delete claims[String(year)]; else claims[String(year)] = Math.round(Number(v) * 100) / 100;
    store.put("cca_classes", { id: cls.id, claims });
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      <button className="tap" style={{ textAlign: "left" }} onClick={onEdit}><b>{cls.label}</b> <span className="small muted">· taux {pct(cls.rate)}</span></button>
      <div style={{ overflowX: "auto" }}>
        <table className="small num cca-table" style={{ width: "100%", borderCollapse: "collapse", whiteSpace: "nowrap" }}>
          <thead><tr style={{ textAlign: "right" }}><th style={{ textAlign: "left" }}>Année</th><th>FNACC au début</th><th>Ajouts</th><th>Maximum</th><th>Demandée</th><th>FNACC à la fin</th></tr></thead>
          <tbody>{years.map((y) => (
            <tr key={y.year} style={{ textAlign: "right" }}>
              <td style={{ textAlign: "left" }}>{y.year}</td><td>{money(y.opening)}</td><td title={y.cost !== y.additions ? `Coût des travaux : ${money(y.cost)}` : undefined}>{y.additions ? money(y.additions) : ""}</td><td>{money(y.max)}</td>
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
  const accounts = pickable(useTable("ledger_accounts"), [project.account]).filter((a) => a.kind === "actif" || a.kind === "depense");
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
      <Field label="Compte"><AccountPicker accounts={accounts} value={f.account ?? ""} onChange={(v) => setF({ ...f, account: v || null })} extra={[{ value: "", label: "Aucun" }]} /></Field>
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
