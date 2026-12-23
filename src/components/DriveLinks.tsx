// Where a document is in the owner's Google Drive: open the file, open its folder. A document that is not there yet says
// so, and its links can be pasted from Drive.
import { FolderOpen, HardDrive, Pencil } from "lucide-react";
import { useState } from "react";
import { type BooksDocument, driveFileUrl, driveFolderUrl, driveId } from "@shared/documents.ts";
import { store } from "../lib/store";
import { Field, Sheet, toast } from "./ui";

// Two small icons, for a list
export function DriveIcons({ d }: { d: BooksDocument }) {
  const file = driveFileUrl(d), folder = driveFolderUrl(d);
  return (
    <>
      {file && <a className="icon-btn" href={file} target="_blank" rel="noreferrer" title="Ouvrir dans Google Drive" aria-label={`Ouvrir ${d.title} dans Google Drive`}><HardDrive /></a>}
      {folder && <a className="icon-btn" href={folder} target="_blank" rel="noreferrer" title="Ouvrir le dossier Google Drive" aria-label={`Ouvrir le dossier Google Drive de ${d.title}`}><FolderOpen /></a>}
    </>
  );
}

// The buttons of the document's own page
export function DriveButtons({ d }: { d: BooksDocument }) {
  const [editing, setEditing] = useState(false);
  const file = driveFileUrl(d), folder = driveFolderUrl(d);
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      {file && <a className="btn small" href={file} target="_blank" rel="noreferrer"><HardDrive />Ouvrir dans Drive</a>}
      {folder && <a className="btn small" href={folder} target="_blank" rel="noreferrer"><FolderOpen />Dossier Drive</a>}
      {!file && <span className="small" style={{ color: "var(--warn)" }}>Pas encore dans Google Drive</span>}
      <button className="btn small" onClick={() => setEditing(true)}><Pencil />{file ? "Changer les liens" : "Relier à Drive"}</button>
      {editing && <DriveSheet d={d} onClose={() => setEditing(false)} />}
    </div>
  );
}

function DriveSheet({ d, onClose }: { d: BooksDocument; onClose: () => void }) {
  const [file, setFile] = useState(driveFileUrl(d) ?? ""), [folder, setFolder] = useState(driveFolderUrl(d) ?? ""), [error, setError] = useState("");
  const save = () => {
    const fileId = driveId(file, "file"), folderId = driveId(folder, "folder");
    if (file.trim() && !fileId) return setError("Le lien du document n'est pas celui d'un fichier Google Drive.");
    if (folder.trim() && !folderId) return setError("Le lien du dossier n'est pas celui d'un dossier Google Drive.");
    store.put("documents", { id: d.id, drive_file_id: fileId, drive_folder_id: folderId });
    toast("Liens Google Drive enregistrés");
    onClose();
  };
  return (
    <Sheet title="Cette pièce dans Google Drive" onClose={onClose} footer={<button className="btn primary grow" onClick={save}>Enregistrer</button>}>
      <Field label="Lien du document" hint="Dans Drive : clic droit sur le fichier, Partager, Copier le lien.">
        <input className="input" inputMode="url" value={file} onChange={(e) => setFile(e.target.value)} placeholder="https://drive.google.com/file/d/…" /></Field>
      <Field label="Lien du dossier" hint="Le dossier où se trouve le fichier.">
        <input className="input" inputMode="url" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" /></Field>
      {error && <span className="small" role="alert" style={{ color: "var(--danger)" }}>{error}</span>}
    </Sheet>
  );
}
