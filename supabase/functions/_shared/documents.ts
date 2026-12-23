// The building's documents: statements, bills, the TAL's papers (supabase/migrations/20261221100000_books_documents.sql).
// A file is stored once, under its building and its content (sha256), in the private bucket "books". Pure: which
// documents back an entry, which ones belong to a year's archive, and a statement line's page.
import type { BankTransaction } from "./bank.ts";

export type DocumentKind = "releve" | "facture" | "tal" | "bail" | "autre";
export type BooksDocument = {
  id: string; building_id: string; kind: DocumentKind; title: string; file_name: string; mime: string; size: number; sha256: string;
  storage_path: string; uploaded_at: string | null; page_count: number | null; doc_date: string | null; period_start: string | null; period_end: string | null;
  bill_id: string | null; tal_document_id: string | null; lease_id: string | null; note: string | null;
  drive_file_id?: string | null; drive_folder_id?: string | null; deleted_at?: string | null;
};
export const BUCKET = "books";
export const KINDS: Record<DocumentKind, string> = { releve: "Relevé", facture: "Facture", tal: "TAL", bail: "Bail", autre: "Autre" };
export const MAX_SIZE = 52_428_800; // 50 Mo, the free plan's limit for a file
export const storagePath = (buildingId: string, sha256: string) => `${buildingId}/${sha256}`;

// The same file in the owner's Google Drive: Hestia keeps its identifier and its folder's, and makes the addresses
export const driveFileUrl = (d: Pick<BooksDocument, "drive_file_id">) => (d.drive_file_id ? `https://drive.google.com/file/d/${d.drive_file_id}/view` : null);
export const driveFolderUrl = (d: Pick<BooksDocument, "drive_folder_id">) => (d.drive_folder_id ? `https://drive.google.com/drive/folders/${d.drive_folder_id}` : null);
// The identifier in an address copied from Drive ("Copier le lien"), or null when it is not one of a file / of a folder
export function driveId(url: string, what: "file" | "folder"): string | null {
  const path = /^https:\/\/(?:drive|docs)\.google\.com\/([^#]*)/i.exec(url.trim())?.[1];
  if (!path) return null;
  const re = what === "folder" ? /(?:^|\/)folders\/([\w-]{10,200})(?=[/?]|$)/ : /(?:^|\/)d\/([\w-]{10,200})(?=[/?]|$)|^(?:open|uc)\?(?:.*&)?id=([\w-]{10,200})(?=&|$)/;
  const m = re.exec(path);
  return m?.[1] ?? m?.[2] ?? null;
}

// A piece of evidence for an entry: the statement a bank line is printed on (and its page), a bill's file
export type Evidence = { document: BooksDocument; page: number | null; what: string };
type EvidenceCtx = {
  documents: BooksDocument[]; transactions: BankTransaction[]; payments: { entry_id: string | null; bill_id: string }[]; bills: { id: string; entry_id: string | null }[];
};
// Every entry's evidence at once (a ledger shows hundreds of lines)
export function evidenceIndex(ctx: EvidenceCtx): Map<string, Evidence[]> {
  const live = new Map(ctx.documents.filter((d) => !d.deleted_at).map((d) => [d.id, d]));
  const out = new Map<string, Evidence[]>();
  const add = (entry: string, e: Evidence) => { const xs = out.get(entry) ?? []; xs.push(e); out.set(entry, xs); };
  for (const t of ctx.transactions) {
    const d = t.entry_id && !t.deleted_at && t.document_id ? live.get(t.document_id) : undefined;
    if (d) add(t.entry_id!, { document: d, page: t.page ?? null, what: `${t.posted_on} · ${t.description}` });
  }
  const byBill = new Map<string, BooksDocument[]>();
  for (const d of live.values()) if (d.bill_id) byBill.set(d.bill_id, [...(byBill.get(d.bill_id) ?? []), d]);
  const billEntries = [...ctx.payments.map((p) => [p.entry_id, p.bill_id] as const), ...ctx.bills.map((b) => [b.entry_id, b.id] as const)];
  for (const [entry, bill] of billEntries) if (entry) for (const d of byBill.get(bill) ?? []) add(entry, { document: d, page: null, what: d.title });
  return out;
}
export const evidenceFor = (entryId: string, ctx: EvidenceCtx): Evidence[] => evidenceIndex(ctx).get(entryId) ?? [];

// The documents of a year: statements of its months, bills dated in it or paid in it, and the rest by their date
export function yearDocuments(year: number, ctx: { documents: BooksDocument[]; bills: { id: string; issued_on: string }[]; payments: { bill_id: string; paid_on: string }[] }): BooksDocument[] {
  const from = `${year}-01-01`, to = `${year}-12-31`, inYear = (d: string | null) => !!d && d >= from && d <= to;
  const bills = new Set([...ctx.bills.filter((b) => inYear(b.issued_on)).map((b) => b.id), ...ctx.payments.filter((p) => inYear(p.paid_on)).map((p) => p.bill_id)]);
  return ctx.documents.filter((d) => !d.deleted_at && (
    d.kind === "releve" ? (d.period_start ?? d.doc_date ?? "9999") <= to && (d.period_end ?? d.doc_date ?? "0000") >= from
      : d.bill_id ? bills.has(d.bill_id) : inYear(d.doc_date)));
}

// A name for the file inside an archive: readable, unique, without what a file system refuses
export function archiveName(d: BooksDocument): string {
  const ext = /\.[a-z0-9]{1,5}$/i.exec(d.file_name)?.[0]?.toLowerCase() ?? (d.mime === "application/pdf" ? ".pdf" : "");
  const base = `${d.doc_date ?? d.period_end ?? ""} ${d.title}`.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return `pieces/${d.kind}/${base.slice(0, 80) || "piece"}-${d.sha256.slice(0, 8)}${ext}`;
}
