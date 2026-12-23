// Immeuble › Configuration › Pièces: the documents copied to Google Drive by themselves (supabase/functions/drive).
// Set once: the family's Google Drive linked, and one folder per kind of document; the server does the rest.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type DocumentKind, KINDS, driveFolderUrl, driveId } from "@shared/documents.ts";
import { plural } from "../lib/domain";
import { useSyncStatus, useTable } from "../lib/hooks";
import { store } from "../lib/store";
import { callFunction } from "../lib/supabase";
import { Field, Sheet, confirmDialog, toast } from "./ui";

type Status = { client: boolean; linked: boolean; error: string | null };
type Run = { copied: number; found: number; failed: number; busy?: boolean };
const KEYS = Object.keys(KINDS) as DocumentKind[];

export function DriveSync({ buildingId, missing }: { buildingId: string; missing: number }) {
  const building = useTable("buildings").find((b) => b.id === buildingId), { demo } = useSyncStatus();
  const [status, setStatus] = useState<Status | null>(null), [busy, setBusy] = useState(false), [editing, setEditing] = useState(false);
  const [params, setParams] = useSearchParams();
  const load = () => (demo ? setStatus({ client: true, linked: true, error: null })
    : void callFunction<Status>("drive/status", undefined, "GET").then(setStatus).catch(() => setStatus(null)));
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Back from Google's consent
  useEffect(() => {
    const r = params.get("drive");
    if (!r) return;
    toast(r === "ok" ? "Google Drive est relié" : r === "expire" ? "Lien expiré : recommence" : "Google Drive n'a pas été relié : l'accès demandé doit être coché");
    params.delete("drive"); setParams(params, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const folders = building?.drive_folders ?? {}, unset = KEYS.filter((k) => !folders[k]);
  const act = async (what: () => Promise<void>) => {
    if (demo) return toast("Dans la démo, rien ne part vers Google");
    setBusy(true);
    try { await what(); } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const connect = () => act(async () => { location.href = (await callFunction<{ url: string }>("drive/connect", { back: location.origin + location.pathname })).url; });
  const run = () => act(async () => {
    const r = await callFunction<Run>("drive/run", {});
    toast(r.busy ? "Une copie est déjà en cours" : r.failed ? `${plural(r.failed, "pièce n'a pas pu être copiée", "pièces n'ont pas pu être copiées")}`
      : r.copied + r.found ? `${plural(r.copied + r.found, "pièce est maintenant", "pièces sont maintenant")} dans Google Drive` : "Rien à copier");
    load();
  });
  const disconnect = async () => {
    if (!(await confirmDialog({ title: "Délier Google Drive ?", ok: "Délier", danger: true, changes: [{ label: "Nouvelles pièces", from: "Copiées seules", to: "À copier à la main" }],
      note: "Ce qui est déjà dans Drive y reste." }))) return;
    await act(async () => { await callFunction("drive/disconnect", {}); load(); });
  };

  return (
    <div className="card col" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="grow"><b>Copie vers Google Drive</b><div className="small muted">{!status ? "État inconnu (hors ligne ?)." : status.linked ? "Reliée : chaque nouvelle pièce est copiée dans son dossier."
          : status.client ? "Pas encore reliée." : "Il manque l'identifiant OAuth de Google (docs/SETUP.md, « Google Drive »)."}</div></span>
        {status?.linked && missing > 0 && <button className="btn small primary" disabled={busy} onClick={run}>{busy ? "Copie en cours…" : "Copier maintenant"}</button>}
        {status?.client && (status.linked ? <button className="btn small" disabled={busy} onClick={disconnect}>Délier</button>
          : <button className="btn small primary" disabled={busy} onClick={connect}>Relier</button>)}
      </div>
      {status?.error && <><span className="small" style={{ color: "var(--danger)" }}>Dernière copie : {status.error}</span>
        {status.linked && <span><button className="btn small" disabled={busy} onClick={connect}>Relier de nouveau</button></span>}</>}
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="grow small" style={unset.length ? { color: "var(--warn)" } : undefined}>{unset.length
          ? `Dossier à choisir : ${unset.map((k) => KINDS[k].toLowerCase()).join(", ")}` : "Un dossier est choisi pour chaque sorte de pièce."}</span>
        <button className="btn small" onClick={() => setEditing(true)}>Choisir les dossiers</button>
      </div>
      {editing && <FoldersSheet buildingId={buildingId} folders={folders} onClose={() => setEditing(false)} />}
    </div>
  );
}

const HINTS: Record<DocumentKind, string> = {
  releve: "Rangés par année.", facture: "Rangées par année, puis par fournisseur.", tal: "Avec les autres papiers du même dossier, sinon par année et par logement.",
  bail: "Avec les autres baux du logement, sinon dans son dossier.", autre: "Directement dans ce dossier.",
};
const LABELS: Record<DocumentKind, string> = { releve: "Relevés", facture: "Factures", tal: "Papiers du TAL", bail: "Baux", autre: "Autres pièces" };

function FoldersSheet({ buildingId, folders, onClose }: { buildingId: string; folders: Partial<Record<DocumentKind, string>>; onClose: () => void }) {
  const [urls, setUrls] = useState(() => Object.fromEntries(KEYS.map((k) => [k, driveFolderUrl({ drive_folder_id: folders[k] ?? null }) ?? ""])) as Record<DocumentKind, string>);
  const [error, setError] = useState("");
  const save = () => {
    const next: Partial<Record<DocumentKind, string>> = {};
    for (const k of KEYS) {
      if (!urls[k].trim()) continue;
      const id = driveId(urls[k], "folder");
      if (!id) return setError(`${LABELS[k]} : ce lien n'est pas celui d'un dossier Google Drive.`);
      next[k] = id;
    }
    store.put("buildings", { id: buildingId, drive_folders: next });
    toast("Dossiers enregistrés");
    onClose();
  };
  return (
    <Sheet title="Dossiers Google Drive" onClose={onClose} footer={<button className="btn primary grow" onClick={save}>Enregistrer</button>}>
      <p className="small muted">Dans Drive : clic droit sur le dossier, Partager, Copier le lien. Hestia s'y range comme toi : elle reprend les sous-dossiers qui existent et crée ceux qui manquent.</p>
      {KEYS.map((k) => (
        <Field key={k} label={LABELS[k]} hint={HINTS[k]}>
          <input className="input" inputMode="url" value={urls[k]} onChange={(e) => setUrls({ ...urls, [k]: e.target.value })} placeholder="https://drive.google.com/drive/folders/…" /></Field>
      ))}
      {error && <span className="small" role="alert" style={{ color: "var(--danger)" }}>{error}</span>}
    </Sheet>
  );
}
