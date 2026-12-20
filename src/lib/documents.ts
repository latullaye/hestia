// The building's documents in the app: sending a file to the private bucket (named after its content, so twice is once),
// and getting it back to look at it. A file opened once stays on the device (Cache API), so that a statement opens
// offline too; signing out empties that cache with the rest. Rows go through the store like every other write.
import { useEffect, useState } from "react";
import { BUCKET, type BooksDocument, type DocumentKind, MAX_SIZE, storagePath } from "@shared/documents.ts";
import { store } from "./store";
import { supabase } from "./supabase";
import type { DocumentRow } from "./types";

const CACHE = "hestia-pieces";
const keyOf = (path: string) => `https://pieces.hestia.invalid/${path}`; // a Cache API key, never fetched
const demoFiles = new Map<string, Blob>(); // the demo keeps what it is given in memory

export async function sha256(data: ArrayBuffer): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const mimeOf = (f: File) => f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "application/octet-stream");

async function remember(path: string, blob: Blob) {
  if (store.status.demo) { demoFiles.set(path, blob); return; }
  try { await (await caches.open(CACHE)).put(keyOf(path), new Response(blob, { headers: { "content-type": blob.type } })); } catch { /* no Cache API: it is fetched each time */ }
}
export async function forgetDocuments() { try { await caches.delete(CACHE); } catch { /* nothing kept */ } }

async function send(path: string, file: Blob, mime: string) {
  if (store.status.demo) return;
  if (!navigator.onLine) throw new Error("Envoyer une pièce demande le réseau.");
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: mime, upsert: false });
  // already there: the same content was sent before (from this device or another)
  if (error && !/exist|duplicate|409/i.test(`${error.message} ${(error as { statusCode?: string }).statusCode ?? ""}`)) throw new Error(`La pièce n'a pas pu être envoyée : ${error.message}`);
}

export type NewDocument = { building_id: string; kind: DocumentKind; title: string } & Partial<Pick<BooksDocument,
  "doc_date" | "period_start" | "period_end" | "bill_id" | "tal_document_id" | "lease_id" | "page_count" | "note">>;

// A file added to the books: sent, kept on this device, and its row written. The same file already there (same
// building, same content) is not sent again: its row is returned, with the new link added if it had none.
export async function addDocument(file: File, meta: NewDocument): Promise<DocumentRow> {
  if (file.size > MAX_SIZE) throw new Error("Ce fichier dépasse 50 Mo.");
  if (!file.size) throw new Error("Ce fichier est vide.");
  const buf = await file.arrayBuffer(), sha = await sha256(buf), path = storagePath(meta.building_id, sha), mime = mimeOf(file);
  const same = store.rows("documents").find((d) => d.building_id === meta.building_id && d.sha256 === sha && !d.deleted_at);
  if (same?.uploaded_at) {
    const links = { bill_id: same.bill_id ?? meta.bill_id ?? null, tal_document_id: same.tal_document_id ?? meta.tal_document_id ?? null, lease_id: same.lease_id ?? meta.lease_id ?? null };
    return links.bill_id !== same.bill_id || links.tal_document_id !== same.tal_document_id || links.lease_id !== same.lease_id ? store.put("documents", { id: same.id, ...links }) : same;
  }
  await send(path, new Blob([buf], { type: mime }), mime);
  await remember(path, new Blob([buf], { type: mime }));
  return store.put("documents", { ...(same ? { id: same.id } : {}), file_name: file.name, mime, size: file.size, sha256: sha, storage_path: path,
    uploaded_at: new Date().toISOString(), doc_date: null, period_start: null, period_end: null, bill_id: null, tal_document_id: null, lease_id: null,
    page_count: null, note: null, ...meta } as DocumentRow);
}

// A row waiting for its file (taken over from Brique): the file is checked against the row, then sent
export async function sendWaiting(file: File, rows: DocumentRow[]): Promise<DocumentRow | null> {
  const buf = await file.arrayBuffer(), sha = await sha256(buf);
  const d = rows.find((x) => x.sha256 === sha && !x.uploaded_at && !x.deleted_at);
  if (!d) return null;
  await send(d.storage_path, new Blob([buf], { type: d.mime }), d.mime);
  await remember(d.storage_path, new Blob([buf], { type: d.mime }));
  return store.put("documents", { id: d.id, uploaded_at: new Date().toISOString() });
}

// The file itself: from this device if it was opened before, else from Storage (then kept)
export async function fileOf(d: BooksDocument): Promise<Blob> {
  if (store.status.demo) {
    const b = demoFiles.get(d.storage_path);
    if (b) return b;
    const drawn = demoPdf(d.title, d.page_count ?? 1);
    demoFiles.set(d.storage_path, drawn);
    return drawn;
  }
  try {
    const hit = await (await caches.open(CACHE)).match(keyOf(d.storage_path));
    if (hit) return await hit.blob();
  } catch { /* no Cache API */ }
  if (!d.uploaded_at) throw new Error("Le fichier n'est pas encore dans Hestia : il attend d'être envoyé (Immeuble › Configuration › Pièces).");
  if (!navigator.onLine) throw new Error("Hors ligne : cette pièce n'a pas encore été ouverte sur cet appareil.");
  const { data, error } = await supabase.storage.from(BUCKET).download(d.storage_path);
  if (error || !data) throw new Error("La pièce n'a pas pu être téléchargée.");
  const blob = data.type ? data : new Blob([data], { type: d.mime });
  await remember(d.storage_path, blob);
  return blob;
}

// The demo's documents: a plain PDF of a few pages, drawn here, so that the viewer has something to open
function demoPdf(title: string, pages: number): Blob {
  const ascii = (t: string) => t.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/[()\\]/g, "");
  const objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids: string[] = [];
  for (let p = 1; p <= pages; p++) {
    const text = `BT /F1 20 Tf 60 760 Td (${ascii(title)}) Tj /F1 12 Tf 0 -30 Td (Demonstration : page ${p} de ${pages}) Tj ET`;
    objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length} 0 R >>`);
    kids.push(`${objs.length} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
  let out = "%PDF-1.4\n";
  const at = objs.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: "application/pdf" });
}

// An address for the file while a screen shows it
export function useDocumentUrl(d: BooksDocument | undefined): { url: string | null; error: string | null } {
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    if (!d) return;
    let url: string | null = null, live = true;
    setState({ url: null, error: null });
    fileOf(d).then((b) => { url = URL.createObjectURL(b); if (live) setState({ url, error: null }); else URL.revokeObjectURL(url); },
      (e: Error) => { if (live) setState({ url: null, error: e.message }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [d?.id, d?.uploaded_at]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const sizeText = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
