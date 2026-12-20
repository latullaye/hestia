// The building: taking over the former accounting app (the file `scripts/brique-export.py` writes on the laptop), and
// the comparison, year by year, of the books with the figures another source gave for them. A gap is shown with both
// figures, never corrected here: deciding what is right is a conversation, then an entry.
import { useEffect, useState } from "react";
import { type BuildingUnit, type Control, type FiscalPeriod, type JournalEntry, type LedgerAccount, checkEntry } from "@shared/ledger.ts";
import { useSession } from "./session";
import { store } from "./store";
import { supabase } from "./supabase";
import type { BankAccount, BankRule, BankTransaction } from "@shared/bank.ts";
import type { BooksDocument } from "@shared/documents.ts";
import type { Building } from "./types";

export type { Control };
export { compareYears } from "@shared/ledger.ts";
export type Anomaly = { kind: string; entry?: number; date?: string; account?: string; detail: string };
export type Reference = { exported_at?: string; imported_at?: string; controls: Control[]; anomalies?: Anomaly[] };
export type References = Record<string, Reference>;

type Row<T> = T & { note: string | null };
export type BriqueExport = {
  format: string; exported_at: string; // brique-export/1, /2 (the bank), /3 (renting), /4 (bills, works, mortgage rates), /5 (the TAL), /6 (valuations, economic rents),
  // /7 (the documents: statements, bills and TAL files, whose files the app sends afterwards; statement lines with their page)
  building: { id: string; name: string; address: string | null; acquired_on: string | null; note: string | null };
  units: Row<BuildingUnit>[]; accounts: Row<LedgerAccount>[]; entries: JournalEntry[];
  controls: Control[]; anomalies: Anomaly[];
  // since brique-export/2: the bank
  bank_accounts?: (BankAccount & { note: string | null })[]; bank_transactions?: BankTransaction[]; bank_rules?: (BankRule & { note: string | null })[];
  // since brique-export/3: the other tables, sent in this order (a row refers to rows sent before it)
} & Partial<Record<(typeof MORE)[number][0], object[]>>;

// The tables after the entries and the bank, in the order the import sends them, with their name on screen
export const MORE = [["tenants", "Locataires"], ["leases", "Baux"], ["suppliers", "Fournisseurs"], ["capital_projects", "Travaux"], ["bills", "Factures"],
  ["bill_payments", "Paiements de factures"], ["cca_classes", "Catégories de DPA"], ["mortgage_rates", "Taux hypothécaires"],
  ["tal_cases", "Dossiers du TAL"], ["tal_parties", "Parties au TAL"], ["tal_documents", "Documents du TAL"], ["tal_reminders", "Rappels du TAL"],
  ["property_valuations", "Évaluations"], ["owner_rents", "Loyers économiques"], ["documents", "Pièces"]] as const;

const MONEY = new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (x: number) => `${MONEY.format(x)} $`;

// The file, read and checked for its shape: what it is, or why it is not one
export function readExport(text: string): { data: BriqueExport } | { error: string } {
  let x: any;
  try { x = JSON.parse(text); } catch { return { error: "Ce fichier n'est pas du JSON." }; }
  if (!/^brique-export\/[1-7]$/.test(x?.format ?? "")) return { error: "Ce n'est pas un export de Brique, ou il vient d'une version plus récente du script (format attendu : brique-export/7)." };
  for (const k of ["units", "accounts", "entries", "controls", "anomalies"]) if (!Array.isArray(x[k])) return { error: `Export incomplet : « ${k} » manque.` };
  if (!x.building?.id || !x.building?.name) return { error: "Export incomplet : l'immeuble manque." };
  return { data: x as BriqueExport };
}

// What the database would refuse, said before sending anything (the same rules, the same words)
export function refusals(x: BriqueExport, periods: FiscalPeriod[]): { entry: JournalEntry; why: string }[] {
  const ctx = { accounts: new Map(x.accounts.map((a) => [a.id, a])), units: x.units, periods };
  const out: { entry: JournalEntry; why: string }[] = [];
  for (const e of x.entries) {
    const why = checkEntry(e, ctx);
    if (why) out.push({ entry: e, why });
  }
  return out;
}

// Parents before their children: an account refers to its parent
function parentsFirst<T extends { id: string; parent_id: string | null }>(rows: T[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r])), done = new Set<string>(), out: T[] = [];
  const visit = (r: T, depth = 0) => {
    if (done.has(r.id) || depth > rows.length) return;
    const p = r.parent_id ? byId.get(r.parent_id) : undefined;
    if (p) visit(p, depth + 1);
    done.add(r.id); out.push(r);
  };
  rows.forEach((r) => visit(r));
  return out;
}

const BATCH = 200;

// Writes the export, straight to the server (it is big, and wants the network anyway), then brings the device up to date.
// Rows keep the ids the file gives them: importing again updates, never duplicates. Every row says it came from the import.
export async function importExport(x: BriqueExport, onStep: (text: string) => void): Promise<void> {
  const tag = <T extends object>(r: T) => ({ ...r, updated_via: "import", updated_by: store.actorId });
  const send = async (table: string, rows: object[], what: string) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      onStep(`${what} : ${Math.min(i + BATCH, rows.length)} sur ${rows.length}`);
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + BATCH).map(tag));
      if (error) throw new Error(`${what} : ${error.message}`);
    }
  };
  // A building already there keeps what the family has written on it since; its figures from Brique are replaced
  const was = store.byId("buildings", x.building.id) as Building | undefined;
  const reference: Reference = { exported_at: x.exported_at, imported_at: new Date().toISOString(), controls: x.controls, anomalies: x.anomalies };
  const building = was
    ? { id: was.id, name: was.name, address: was.address, acquired_on: was.acquired_on, note: was.note }
    : x.building;
  await send("buildings", [{ ...building, reference_figures: { ...(was?.reference_figures ?? {}), brique: reference } }], "Immeuble");
  await send("building_units", x.units, "Logements");
  await send("ledger_accounts", parentsFirst(x.accounts), "Plan comptable");
  await send("journal_entries", x.entries, "Écritures");
  await send("bank_accounts", x.bank_accounts ?? [], "Comptes bancaires");
  // A statement line names its document, which comes later (after the bills and the TAL it may belong to): the lines go
  // first without it, then again with it once the documents are there
  const lines = (x.bank_transactions ?? []) as BankTransaction[];
  await send("bank_transactions", lines.map((t) => ({ ...t, document_id: null, page: null })), "Lignes de relevés");
  await send("bank_rules", x.bank_rules ?? [], "Règles");
  const docs = keepDocuments((x.documents ?? []) as BooksDocument[]);
  for (const [table, label] of MORE) await send(table, table === "documents" ? docs.rows : x[table] ?? [], label);
  const linked = lines.filter((t) => t.document_id).map((t) => ({ ...t, document_id: docs.ids.get(t.document_id!) ?? null }));
  if (linked.length) await send("bank_transactions", linked, "Relevés des lignes");
  onStep("Mise à jour de l'appareil");
  await store.sync();
}

// Documents of the export as the books already know them: a file already in Hestia (sent from the app, or by an earlier
// takeover) keeps its row and its "sent" mark; the export's ids are mapped to the rows kept
function keepDocuments(rows: BooksDocument[]): { rows: BooksDocument[]; ids: Map<string, string> } {
  const have = store.rows("documents").filter((d) => !d.deleted_at), ids = new Map<string, string>(), out: BooksDocument[] = [];
  for (const r of rows) {
    const same = have.find((d) => d.building_id === r.building_id && d.sha256 === r.sha256);
    ids.set(r.id, same?.id ?? r.id);
    if (same && same.id !== r.id) continue;
    out.push({ ...r, uploaded_at: same?.uploaded_at ?? null });
  }
  return { rows: out, ids };
}

// The books want two factors (private.is_adult_2fa): true once this session gave its code. The demo has no second factor.
export function useTwoFactors(): boolean | null {
  const { demo } = useSession();
  const [ok, setOk] = useState<boolean | null>(demo ? true : null);
  useEffect(() => {
    if (demo) return;
    let stop = false;
    void supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => { if (!stop) setOk(data?.currentLevel === "aal2"); }, () => { if (!stop) setOk(false); });
    return () => { stop = true; };
  }, [demo]);
  return ok;
}
