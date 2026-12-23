// The files of a bill, a TAL paper or a lease: listed, opened at a click, and one more added (sent to the private
// bucket, src/lib/documents.ts). Sending needs the network; opening a file seen before does not.
import { Paperclip } from "lucide-react";
import { useState } from "react";
import type { DocumentKind } from "@shared/documents.ts";
import { Drill, booksPath } from "../lib/books-nav";
import { addDocument, sizeText } from "../lib/documents";
import { useSyncStatus, useTable } from "../lib/hooks";
import { store } from "../lib/store";
import { DriveIcons } from "./DriveLinks";
import { confirmDialog, toast } from "./ui";

type Link = { bill_id: string } | { tal_document_id: string } | { lease_id: string };

export function Attachments({ buildingId, kind, link, title, date }: { buildingId: string; kind: DocumentKind; link: Link; title: string; date?: string | null }) {
  const [key, value] = Object.entries(link)[0] as [keyof Link & string, string];
  const docs = useTable("documents").filter((d) => !d.deleted_at && (d as unknown as Record<string, unknown>)[key] === value);
  const { online, demo } = useSyncStatus();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const add = async (files: FileList | null) => {
    setError("");
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) await addDocument(f, { building_id: buildingId, kind, title: files.length > 1 ? `${title} · ${f.name}` : title, doc_date: date ?? null, ...link });
      toast(files.length > 1 ? "Pièces jointes" : "Pièce jointe");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async (id: string, name: string) => {
    if (await confirmDialog({ title: "Retirer cette pièce ?", ok: "Retirer", danger: true, changes: [{ label: "Pièce", from: name, to: "Retirée" }],
      note: "Elle reste au journal des modifications." })) store.remove("documents", id);
  };
  return (
    <div className="col" style={{ gap: 6, alignItems: "stretch" }}>
      <span className="label">Pièces</span>
      {docs.map((d) => (
        <div key={d.id} className="row" style={{ gap: 8 }}>
          <Paperclip /><span className="grow"><Drill to={booksPath.document(d.id)}>{d.file_name}</Drill></span>
          <span className="small muted">{d.uploaded_at ? sizeText(d.size) : "à envoyer"}</span>
          <DriveIcons d={d} />
          <button className="btn small" onClick={() => void remove(d.id, d.file_name)}>Retirer</button>
        </div>
      ))}
      <label className="btn small" style={{ alignSelf: "flex-start" }} aria-disabled={busy || (!online && !demo)}>
        <Paperclip />{busy ? "Envoi…" : "Joindre un fichier"}
        <input type="file" accept="application/pdf,image/*,.pdf,.eml,.docx,.xlsx" multiple hidden disabled={busy || (!online && !demo)} onChange={(e) => void add(e.target.files)} />
      </label>
      {!online && !demo && <span className="tiny muted">Hors ligne : joindre un fichier attend le réseau.</span>}
      {error && <span className="small" style={{ color: "var(--danger)" }}>{error}</span>}
    </div>
  );
}
