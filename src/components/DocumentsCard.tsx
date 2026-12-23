// Immeuble › Configuration › the documents kept in Hestia: how many, how much room they take (the free plan holds 1 Go), and
// those taken over from Brique that wait for their file. Choosing the folder the export script filled sends each file
// whose content matches a waiting row, and only those. Below, every document with its links to Google Drive; those that
// are not there yet come first.
import { FileUp } from "lucide-react";
import { useState } from "react";
import { KINDS } from "@shared/documents.ts";
import { Drill, booksPath } from "../lib/books-nav";
import { sendWaiting, sizeText } from "../lib/documents";
import { plural } from "../lib/domain";
import { useSyncStatus, useTable } from "../lib/hooks";
import { DriveIcons } from "./DriveLinks";
import { DriveSync } from "./DriveSync";
import { Field, toast } from "./ui";

const QUOTA = 1_073_741_824;

export function DocumentsCard({ buildingId }: { buildingId: string }) {
  const docs = useTable("documents").filter((d) => d.building_id === buildingId && !d.deleted_at);
  const { online } = useSyncStatus();
  const [busy, setBusy] = useState<string | null>(null), [report, setReport] = useState("");
  const kept = docs.filter((d) => d.uploaded_at), waiting = docs.filter((d) => !d.uploaded_at);
  const used = kept.reduce((s, d) => s + d.size, 0);
  const byKind = Object.entries(KINDS).map(([k, label]) => [label, kept.filter((d) => d.kind === k).length] as const).filter(([, n]) => n);
  const missing = docs.filter((d) => !d.drive_file_id).length;
  // Those still waiting for their file too: their link to Drive does not depend on it
  const listed = [...docs].sort((a, z) => Number(!!a.drive_file_id) - Number(!!z.drive_file_id) || (z.doc_date ?? "").localeCompare(a.doc_date ?? ""));
  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    let sent = 0, other = 0, failed = 0;
    const list = Array.from(files);
    for (const [i, f] of list.entries()) {
      setBusy(`Fichier ${i + 1} sur ${list.length}…`);
      try { if (await sendWaiting(f, waiting)) sent++; else other++; } catch { failed++; }
    }
    setBusy(null);
    setReport([plural(sent, "pièce envoyée", "pièces envoyées"), other && `${plural(other, "fichier")} sans pièce en attente (déjà là, ou pas de Brique)`,
      failed && `${plural(failed, "envoi raté", "envois ratés")} : réessaie`].filter(Boolean).join(" · "));
    if (sent) toast(plural(sent, "pièce envoyée", "pièces envoyées"));
  };
  return (
    <>
      <div className="section-title"><h2>Pièces</h2></div>
      <div className="card col" style={{ gap: 8 }}>
        <span>{plural(kept.length, "pièce gardée", "pièces gardées")} · {sizeText(used)} sur 1 Go{used > QUOTA * 0.8 ? " : bientôt plein" : ""}</span>
        {!!byKind.length && <span className="small muted">{byKind.map(([label, n]) => `${label} ${n}`).join(" · ")}</span>}
        {!!waiting.length && <>
          <span className="small" style={{ color: "var(--warn)" }}>{plural(waiting.length, "pièce reprise de Brique attend", "pièces reprises de Brique attendent")} son fichier
            ({sizeText(waiting.reduce((s, d) => s + d.size, 0))}).</span>
          <Field label="Choisir les fichiers du dossier « Pièces » de l'export" hint="Tous à la fois (Ctrl+A dans le dossier) : seuls ceux qui correspondent à une pièce en attente sont envoyés.">
            <input type="file" multiple className="input" disabled={!!busy || !online} onChange={(e) => void send(e.target.files)} /></Field>
          {!online && <span className="tiny muted">Hors ligne : l'envoi attend le réseau.</span>}
        </>}
        {busy && <span className="small muted" role="status"><FileUp /> {busy}</span>}
        {report && <span className="small">{report}</span>}
        {!!docs.length && <span className="small" style={missing ? { color: "var(--warn)" } : undefined}>
          {missing ? `${plural(missing, "pièce n'est pas encore", "pièces ne sont pas encore")} dans Google Drive` : "Toutes les pièces sont aussi dans Google Drive"}</span>}
      </div>
      <DriveSync buildingId={buildingId} missing={kept.filter((d) => !d.drive_file_id).length} />
      {!!listed.length && (
        <div className="card flush list">
          {listed.map((d) => (
            <div key={d.id} className="row" style={{ gap: 10 }}>
              <span className="small muted" style={{ minWidth: 92 }}>{d.doc_date ?? KINDS[d.kind]}</span>
              <span className="grow"><Drill to={booksPath.document(d.id)}>{d.title}</Drill></span>
              {d.drive_file_id ? <DriveIcons d={d} /> : <span className="small" style={{ color: "var(--warn)" }}>{d.uploaded_at ? "Pas dans Drive" : "Attend son fichier"}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
