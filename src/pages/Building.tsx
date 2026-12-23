// The building's books: its screens, and on a computer its tabs (src/lib/books-nav.tsx). Adults signed in
// with both factors only (docs/IMMEUBLE.md).
import { ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BooksTabs } from "../components/BooksTabs";
import { Empty, Field, SyncPill, confirmDialog, toast } from "../components/ui";
import { BOOKS_GROUPS } from "../lib/books-nav";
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
import { type BriqueExport, MORE, importExport, readExport, refusals, useTwoFactors } from "../lib/building";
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
          <select className="input books-nav" aria-label="Écran de l'immeuble" value={tab === "apercu" ? "/immeuble" : `/immeuble/${tab === "ecriture" || tab === "saisie" ? "journal" : tab === "piece" ? "banque" : tab}`}
            onChange={(e) => navigate(e.target.value)}>
            {BOOKS_GROUPS.map((g) => {
              const items = g.items.map((i) => <option key={i.to} value={i.to}>{i.label}</option>);
              return g.title ? <optgroup key={g.title} label={g.title}>{items}</optgroup> : items;
            })}
          </select>
          {tab === "ecriture" ? <EntryView id={id ?? ""} /> : tab === "historique" ? <BooksHistoryView /> : tab === "piece" ? <DocumentView id={id ?? ""} /> : tab === "saisie" ? <EntryEditor buildingId={buildings[0].id} /> : buildings.map((b) => view(b.id))}
        </>
      ) : (
        <ImportCard />
      )}
    </div>
  );
}

// Before the first building: the former app's data, from the file its export script writes. Once a building is there, this
// card is gone for good: taking the data over again would undo the corrections made in Hestia since.
function ImportCard() {
  const periods = useTable("fiscal_periods"), status = useSyncStatus(), { demo } = useSession();
  const [file, setFile] = useState<{ data: BriqueExport } | { error: string } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const data = file && "data" in file ? file.data : null;
  const refused = useMemo(() => (data ? refusals(data, periods) : []), [data, periods]);

  const pick = async (f: File | undefined) => { setFile(f ? readExport(await f.text()) : null); };
  const go = async () => {
    if (!data) return;
    const dates = data.entries.map((e) => e.entry_date).sort();
    const ok = await confirmDialog({
      title: "Reprendre les données de Brique ?", ok: "Reprendre",
      changes: [
        { label: "Logements", to: String(data.units.length) }, { label: "Comptes", to: String(data.accounts.length) },
        { label: "Écritures", to: `${data.entries.length}, du ${dates[0]} au ${dates[dates.length - 1]}` },
        ...(data.bank_transactions ? [{ label: "Lignes de relevés", to: String(data.bank_transactions.length) }, { label: "Règles", to: String(data.bank_rules?.length ?? 0) }] : []),
        ...MORE.filter(([t]) => data[t]?.length).map(([t, label]) => ({ label, to: String(data[t]!.length) })),
      ],
    });
    if (!ok) return;
    try {
      await importExport(data, setStep);
      toast("Données de Brique reprises");
      setFile(null);
    } catch (e) {
      toast(`Reprise interrompue. ${(e as Error).message}`);
    } finally {
      setStep(null);
    }
  };

  return (
    <div className="card col" style={{ gap: 10 }}>
      <b>Reprendre les données de Brique</b>
      <p className="small muted">Le fichier se prépare sur le portable, à partir de la base de Brique (script <code>brique-export.py</code>).
        Il est lu ici, dans le navigateur, puis envoyé tel quel à la base de Hestia.</p>
      <Field label="Fichier d'export (JSON)"><input type="file" accept=".json,application/json" className="input" onChange={(e) => void pick(e.target.files?.[0])} /></Field>
      {file && "error" in file && <p className="small" style={{ color: "var(--danger)" }}>{file.error}</p>}
      {data && (
        <>
          <span className="small">{plural(data.units.length, "logement")} · {plural(data.accounts.length, "compte")} · {plural(data.entries.length, "écriture")}
            {data.bank_transactions ? ` · ${plural(data.bank_transactions.length, "ligne de relevé", "lignes de relevés")} · ${plural(data.bank_rules?.length ?? 0, "règle")}` : ""}
            {MORE.filter(([t]) => data[t]?.length).map(([t, label]) => ` · ${label.toLowerCase()} : ${data[t]!.length}`).join("")} · exporté le {data.exported_at.slice(0, 10)}</span>
          {!!data.anomalies.length && <span className="small muted">{plural(data.anomalies.length, "point")} à revoir, signalé{data.anomalies.length > 1 ? "s" : ""} par l'export : {data.anomalies.map((a) => a.detail).join(" ")}</span>}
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
    </div>
  );
}
