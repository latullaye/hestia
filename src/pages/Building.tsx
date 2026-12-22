// The building's books: its screens, and on a computer its tabs (src/lib/books-nav.tsx). The overview takes over the
// former app's data and checks, year by year, that the books say what it said. Adults signed in with both factors only
// (docs/IMMEUBLE.md).
import { FileUp, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BooksTabs } from "../components/BooksTabs";
import { Empty, Field, Segmented, SyncPill, confirmDialog, toast } from "../components/ui";
import { BOOKS_TABS, Drill, booksPath } from "../lib/books-nav";
import { BankView } from "./Bank";
import { DocumentView } from "./DocumentView";
import { EntryEditor } from "./EntryEditor";
import { EntryView, JournalView, LedgerView, TrialView } from "./Ledger";
import { BillsView } from "./Bills";
import { LeasesView } from "./Leases";
import { ReportsView } from "./Reports";
import { BooksHistoryView } from "./BooksHistory";
import { TalView } from "./Tal";
import { WorksView } from "./Works";
import { WorksTrackingView } from "./WorksTracking";
import { MortgageView } from "./Mortgage";
import { ConfigView } from "./BooksConfig";
import { Dashboard } from "./BooksDashboard";
import { type BriqueExport, type References, compareYears, MORE, importExport, money, readExport, refusals, useTwoFactors } from "../lib/building";
import { plural } from "../lib/domain";
import { useSyncStatus, useTable } from "../lib/hooks";
import { useLogAccess } from "../lib/log-access";
import { useSession } from "../lib/session";

type Section = "apercu" | "journal" | "grand-livre" | "balance" | "banque" | "hypotheque" | "baux" | "factures" | "travaux" | "suivi-travaux" | "tal" | "rapports" | "historique" | "configuration"
  | "ecriture" | "saisie" | "piece";
const SECTIONS = new Set<string>(["journal", "grand-livre", "balance", "banque", "hypotheque", "baux", "factures", "travaux", "suivi-travaux", "tal", "rapports", "historique", "configuration", "ecriture", "saisie", "piece"]);

export function Building() {
  const { isAdult } = useSession(), twoFactors = useTwoFactors(), navigate = useNavigate();
  const [first, id] = (useParams()["*"] ?? "").split("/");
  const tab = (SECTIONS.has(first) ? first : "apercu") as Section;
  useLogAccess("immeuble", tab === "apercu" ? null : tab);
  const buildings = [...useTable("buildings")].sort((a, b) => a.name.localeCompare(b.name));
  if (!isAdult) return <div className="page"><Empty>Réservé aux adultes.</Empty></div>;
  const view = (b: string) => {
    switch (tab) {
      case "journal": return <JournalView key={b} buildingId={b} />;
      case "grand-livre": return <LedgerView key={b} buildingId={b} />;
      case "balance": return <TrialView key={b} buildingId={b} />;
      case "banque": return <BankView key={b} buildingId={b} />;
      case "baux": return <LeasesView key={b} buildingId={b} />;
      case "factures": return <BillsView key={b} buildingId={b} />;
      case "travaux": return <WorksView key={b} buildingId={b} />;
      case "suivi-travaux": return <WorksTrackingView key={b} buildingId={b} />;
      case "tal": return <TalView key={b} buildingId={b} />;
      case "rapports": return <ReportsView key={b} buildingId={b} />;
      case "hypotheque": return <MortgageView key={b} buildingId={b} />;
      case "configuration": return <ConfigView key={b} buildingId={b} />;
      default: return <Dashboard key={b} buildingId={b} />;
    }
  };
  return (
    <div className="page desk-wide books">
      {twoFactors && buildings.length > 0 && <BooksTabs />}
      <div className="top"><h1 className="grow">Immeuble</h1><SyncPill /></div>
      {twoFactors === false ? (
        <div className="card col" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8 }}><ShieldCheck /><b>La comptabilité demande la double authentification</b></div>
          <p className="small muted">Active-la dans Réglages › Sécurité, puis reconnecte-toi avec ton code : les données de l'immeuble
            ne sont envoyées qu'à une session ouverte avec les deux facteurs.</p>
          <Link className="btn primary" to="/settings">Ouvrir les réglages</Link>
        </div>
      ) : twoFactors === null ? null : buildings.length ? (
        <>
          <div className="tabs-scroll books-seg"><Segmented value={tab === "ecriture" || tab === "saisie" ? "journal" : tab === "piece" ? "banque" : tab} onChange={(t) => navigate(t === "apercu" ? "/immeuble" : `/immeuble/${t}`)}
            options={BOOKS_TABS.map((t) => ({ value: (t.to.split("/")[2] ?? "apercu") as Section, label: t.label }))} /></div>
          {tab === "ecriture" ? <EntryView id={id ?? ""} /> : tab === "historique" ? <BooksHistoryView /> : tab === "piece" ? <DocumentView id={id ?? ""} /> : tab === "saisie" ? <EntryEditor buildingId={buildings[0].id} /> : buildings.map((b) => view(b.id))}
        </>
      ) : (
        <ImportCard />
      )}
    </div>
  );
}

// The former app's figures, year by year, beside the books' (Configuration › Reprise de Brique)
export function BriqueCheck({ id }: { id: string }) {
  const building = useTable("buildings").find((b) => b.id === id)!;
  const units = useTable("building_units").filter((u) => u.building_id === id).sort((a, b) => a.sort_order - b.sort_order);
  const accounts = useTable("ledger_accounts"), all = useTable("journal_entries");
  const entries = useMemo(() => all.filter((e) => e.building_id === id), [all, id]);
  const dates = entries.map((e) => e.entry_date).sort();
  const brique = (building.reference_figures as References | null | undefined)?.brique;
  const years = useMemo(() => (brique ? compareYears(entries, accounts, units, brique.controls, id) : []), [entries, accounts, units, brique, id]);
  const gaps = years.reduce((s, y) => s + y.gaps.length, 0);

  return (
    <>
      <span className="small muted">
        {plural(entries.length, "écriture")}{dates.length ? ` du ${dates[0]} au ${dates[dates.length - 1]}` : ""} · {plural(accounts.length, "compte")}
      </span>

      {brique && (
        <>
          <div className="section-title"><h2 className="grow">Comme dans Brique ?</h2>
            <span className={`tag ${gaps ? "danger" : "accent"}`}>{gaps ? plural(gaps, "écart") : "Identique au cent près"}</span></div>
          <div className="card flush books-table">
            <table>
              <thead><tr><th>Année</th><th>Revenus</th><th>Dépenses</th><th>Résultat</th><th>Dépenses de la famille</th><th>Bilan</th><th>Écarts</th></tr></thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.year}>
                    <td data-label="Année"><b><Drill to={booksPath.balance({ annee: y.year })}>{y.year}</Drill></b></td>
                    <td data-label="Revenus"><Drill to={booksPath.report(y.year)}>{money(y.revenue)}</Drill></td>
                    <td data-label="Dépenses"><Drill to={booksPath.report(y.year)}>{money(y.expenses)}</Drill></td>
                    <td data-label="Résultat"><Drill to={booksPath.report(y.year)}>{money(y.net)}</Drill></td>
                    <td data-label="Dépenses de la famille">{money(y.personalExpenses)}</td>
                    <td data-label="Bilan">{y.balanced ? "Équilibré" : <span className="tag danger">Déséquilibré</span>}</td>
                    <td data-label="Écarts">{y.gaps.length ? <span className="tag danger">{y.gaps.length}</span> : "Aucun"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny muted">Chiffres de Brique exportés le {brique.exported_at?.slice(0, 10) ?? "?"}, repris le {brique.imported_at?.slice(0, 10) ?? "?"}.
            Les dépenses de la famille sont la part de son logement : elles ne sont pas déductibles.</p>
          {years.filter((y) => y.gaps.length).map((y) => (
            <div key={y.year} className="card flush list">
              <div className="head"><b>{y.year} : ce qui diffère</b></div>
              {y.gaps.map((g, k) => (
                <div key={k} className="row" style={{ gap: 10 }}>
                  <span className="grow">{g.what}</span>
                  <span className="col" style={{ alignItems: "flex-end", gap: 0 }}>
                    <span className="small">Hestia {money(g.books)}</span><span className="small muted">Brique {money(g.other)}</span>
                  </span>
                </div>
              ))}
            </div>
          ))}
          {!!brique.anomalies?.length && (
            <>
              <div className="section-title"><h2>À revoir</h2></div>
              <div className="card flush list">
                {brique.anomalies.map((a, k) => (
                  <div key={k} className="col" style={{ gap: 2, alignItems: "stretch" }}>
                    <span>{a.detail}</span>
                    <span className="small muted">{[a.date, a.entry != null && `écriture ${a.entry} de Brique`, a.account && `compte ${a.account}`].filter(Boolean).join(" · ")}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <ImportCard again />
    </>
  );
}

function ImportCard({ again }: { again?: boolean }) {
  const periods = useTable("fiscal_periods"), status = useSyncStatus(), existing = useTable("journal_entries"), { demo } = useSession();
  const [file, setFile] = useState<{ data: BriqueExport } | { error: string } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [open, setOpen] = useState(!again);
  const data = file && "data" in file ? file.data : null;
  const refused = useMemo(() => (data ? refusals(data, periods) : []), [data, periods]);
  // Entries taken over earlier that the new file no longer has: left as they are, but said
  const gone = useMemo(() => {
    if (!data) return 0;
    const ids = new Set(data.entries.map((e) => e.id));
    return existing.filter((e) => e.source_ref?.startsWith("brique:") && !ids.has(e.id)).length;
  }, [data, existing]);

  if (!open) return <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}><FileUp />Nouvel export de Brique</button>;

  const pick = async (f: File | undefined) => { setFile(f ? readExport(await f.text()) : null); };
  const go = async () => {
    if (!data) return;
    const dates = data.entries.map((e) => e.entry_date).sort();
    const ok = await confirmDialog({
      title: again ? "Reprendre de nouveau les données de Brique ?" : "Reprendre les données de Brique ?", ok: "Reprendre",
      changes: [
        { label: "Logements", to: String(data.units.length) }, { label: "Comptes", to: String(data.accounts.length) },
        { label: "Écritures", to: `${data.entries.length}, du ${dates[0]} au ${dates[dates.length - 1]}` },
        ...(data.bank_transactions ? [{ label: "Lignes de relevés", to: String(data.bank_transactions.length) }, { label: "Règles", to: String(data.bank_rules?.length ?? 0) }] : []),
        ...MORE.filter(([t]) => data[t]?.length).map(([t, label]) => ({ label, to: String(data[t]!.length) })),
      ],
      note: again ? "Les écritures déjà reprises reprennent la version de Brique : une correction faite depuis dans Hestia serait remplacée." : undefined,
    });
    if (!ok) return;
    try {
      await importExport(data, setStep);
      toast("Données de Brique reprises");
      setFile(null); setOpen(!again);
    } catch (e) {
      toast(`Reprise interrompue. ${(e as Error).message}`);
    } finally {
      setStep(null);
    }
  };

  return (
    <div className="card col" style={{ gap: 10 }}>
      <b>{again ? "Reprendre de nouveau les données de Brique" : "Reprendre les données de Brique"}</b>
      <p className="small muted">Le fichier se prépare sur le portable, à partir de la base de Brique (script <code>brique-export.py</code>).
        Il est lu ici, dans le navigateur, puis envoyé tel quel à la base de Hestia. Reprendre deux fois met à jour, sans doublon.</p>
      <Field label="Fichier d'export (JSON)"><input type="file" accept=".json,application/json" className="input" onChange={(e) => void pick(e.target.files?.[0])} /></Field>
      {file && "error" in file && <p className="small" style={{ color: "var(--danger)" }}>{file.error}</p>}
      {data && (
        <>
          <span className="small">{plural(data.units.length, "logement")} · {plural(data.accounts.length, "compte")} · {plural(data.entries.length, "écriture")}
            {data.bank_transactions ? ` · ${plural(data.bank_transactions.length, "ligne de relevé", "lignes de relevés")} · ${plural(data.bank_rules?.length ?? 0, "règle")}` : ""}
            {MORE.filter(([t]) => data[t]?.length).map(([t, label]) => ` · ${label.toLowerCase()} : ${data[t]!.length}`).join("")} · exporté le {data.exported_at.slice(0, 10)}</span>
          {!!data.anomalies.length && <span className="small muted">{plural(data.anomalies.length, "point")} à revoir, signalé{data.anomalies.length > 1 ? "s" : ""} par l'export : {data.anomalies.map((a) => a.detail).join(" ")}</span>}
          {!!gone && <span className="small muted">{plural(gone, "écriture reprise", "écritures reprises")} plus tôt ne {gone > 1 ? "sont" : "est"} plus dans ce fichier : elle{gone > 1 ? "s restent" : " reste"} dans Hestia.</span>}
          {refused.length > 0 ? (
            <div className="col" style={{ gap: 4 }}>
              <span className="small" style={{ color: "var(--danger)" }}>{plural(refused.length, "écriture")} ne passe{refused.length > 1 ? "nt" : ""} pas les règles de Hestia : rien n'est envoyé.</span>
              {refused.slice(0, 10).map((r) => <span key={r.entry.id} className="small muted">{r.entry.entry_date} · {r.entry.description} : {r.why}</span>)}
            </div>
          ) : (
            <button className="btn primary" disabled={!!step || !status.online || demo} onClick={() => void go()}>
              {demo ? "Démo : rien n'est envoyé" : step ?? (status.online ? `Reprendre ${plural(data.entries.length, "écriture")}` : "Hors ligne : la reprise attend le réseau")}
            </button>
          )}
        </>
      )}
      {again && !data && <button className="btn" onClick={() => setOpen(false)}>Fermer</button>}
    </div>
  );
}
