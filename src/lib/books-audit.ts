// Immeuble › Rapports › Historique: every change made to the books, read from the journal (activity_log, written by the
// private.audit trigger: the row as created, or each field changed as [before, after]). Who, when, from where (the app,
// Claude through the connector, Claude Code or anyone at a SQL console, a takeover from Brique), and what changed, in
// words. Pure: the screen passes what it knows (members, accounts, entries…) to name the ids.
import { fmtTime, partsIn } from "@shared/time.ts";
import type { LogRow } from "./journal";
import { booksPath } from "./books-nav";

// (building.ts reaches the server: the same format, kept here so that this file stays pure)
const MONEY = new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (x: number) => `${MONEY.format(x)} $`;

// What each table of the books is, said plainly, and the address of one of its rows when it has a page
export const BOOK_ENTITIES: Record<string, { label: string; path?: (id: string) => string }> = {
  journal_entries: { label: "Écriture", path: booksPath.entry },
  bank_transactions: { label: "Ligne bancaire", path: booksPath.bankLine },
  bank_accounts: { label: "Compte bancaire" },
  bank_rules: { label: "Règle de la banque" },
  bills: { label: "Facture", path: booksPath.bill },
  bill_payments: { label: "Paiement de facture" },
  suppliers: { label: "Fournisseur" },
  documents: { label: "Pièce", path: (id) => booksPath.document(id) },
  ledger_accounts: { label: "Compte" },
  fiscal_periods: { label: "Exercice" },
  allocation_keys: { label: "Clé de répartition" },
  buildings: { label: "Immeuble" },
  building_units: { label: "Logement" },
  tenants: { label: "Locataire" },
  leases: { label: "Bail" },
  capital_projects: { label: "Projet de travaux" },
  cca_classes: { label: "Catégorie de DPA" },
  mortgage_rates: { label: "Taux de l'hypothèque" },
  property_valuations: { label: "Évaluation" },
  owner_rents: { label: "Loyer économique" },
  tal_cases: { label: "Dossier du TAL" },
  tal_parties: { label: "Partie au TAL" },
  tal_documents: { label: "Document du TAL" },
  tal_reminders: { label: "Rappel du TAL" },
};
export const BOOK_ENTITY_TYPES = Object.keys(BOOK_ENTITIES);

// From where, and the order of the filter
export const BOOK_VIA: Record<string, string> = {
  app: "Dans l'app", kiosk: "Au kiosque", mcp: "Claude (connecteur)", intercom: "L'interphone", claude_code: "Claude Code",
  sql: "Directement dans la base", import: "Reprise de Brique", system: "Hestia", gcal: "Google Agenda",
};
export const BOOK_ACTIONS: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression", restore: "Rétablissement", purge: "Effacement définitif",
};

const FIELD: Record<string, string> = {
  description: "description", entry_date: "date", lines: "lignes", note: "note", source: "origine", source_ref: "référence",
  reverses_id: "corrige l'écriture", deleted_at: "supprimée le", building_id: "immeuble", amount: "montant", balance: "solde",
  posted_on: "date", entry_id: "écriture", ignored_at: "ignorée le", document_id: "pièce", drive_file_id: "fichier Google Drive", drive_folder_id: "dossier Google Drive", drive_folders: "dossiers Google Drive", page: "page", bank_account_id: "compte bancaire",
  name: "nom", code: "code", kind: "type", title: "titre", status: "statut", supplier_id: "fournisseur", number: "numéro",
  issued_on: "date", due_on: "échéance", total: "total", subtotal: "sous-total", gst: "TPS", qst: "TVQ", mode: "mode", paid_on: "payée le",
  method: "moyen", bill_id: "facture", project_id: "projet", account_id: "compte", unit_id: "logement", start_date: "début", end_date: "fin",
  closed_at: "fermé le", monthly_rent: "loyer mensuel", tenant_ids: "locataires", pattern: "motif", priority: "priorité", active: "actif",
  allocatable: "réparti", interest: "intérêts", capital: "capital", file: "fichier", seq: "rang",
};
export const fieldLabel = (k: string) => FIELD[k] ?? k.replace(/_/g, " ");

export type AuditLookup = {
  tz: string;
  member: (id: string) => string | undefined;
  account?: (id: string) => { code: string; name: string } | undefined;
  entry?: (id: string) => string | undefined;   // its description
  unit?: (id: string) => string | undefined;    // its code
};
type Line = { account_id?: string; debit?: number | null; credit?: number | null; memo?: string | null };

// A value as a person reads it: an id named, an amount in dollars, the lines of an entry one by one
export function showValue(field: string, v: unknown, lk: AuditLookup): string {
  if (v == null || v === "") return "(vide)";
  if (field === "lines" && Array.isArray(v)) return (v as Line[]).map((l) => showLine(l, lk)).join(" ; ");
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "number") return ["amount", "balance", "total", "subtotal", "gst", "qst", "monthly_rent", "interest", "capital"].includes(field) ? money(v) : String(v);
  if (typeof v === "string") {
    if (field === "account_id") { const a = lk.account?.(v); if (a) return `${a.code} ${a.name}`; }
    if (field === "entry_id" || field === "reverses_id") { const e = lk.entry?.(v); if (e) return `« ${e} »`; }
    if (field === "unit_id") { const u = lk.unit?.(v); if (u) return u; }
    if (field.endsWith("_by")) { const m = lk.member(v); if (m) return m; }
    if (/^\d{4}-\d\d-\d\dT/.test(v)) return stamp(v, lk.tz);
    return v;
  }
  return JSON.stringify(v);
}
function showLine(l: Line, lk: AuditLookup): string {
  const a = l.account_id ? lk.account?.(l.account_id) : undefined;
  const side = Number(l.debit) ? `débit ${money(Number(l.debit))}` : `crédit ${money(Number(l.credit ?? 0))}`;
  return `${a ? a.code : "?"} ${side}${l.memo ? ` (${l.memo})` : ""}`;
}
const stamp = (iso: string, tz: string) => `${partsIn(new Date(iso), tz).day} ${fmtTime(iso, tz)}`;

export type Change = { field: string; label: string; before: string; after: string };
export type AuditLine = {
  id: number; at: string; day: string; time: string; who: string; via: string; viaKey: string; action: string; actionKey: string;
  what: string; label: string; path: string | null; changes: Change[]; summary: string;
};

// Fields that are only the rows' plumbing: never a change of their own
const SKIP = new Set(["id", "building_id", "created_at"]);

export function auditLine(r: LogRow, lk: AuditLookup): AuditLine {
  const ent = BOOK_ENTITIES[r.entity_type] ?? { label: r.entity_type };
  const d = (r.data ?? {}) as Record<string, unknown>;
  const changes: Change[] = r.action === "create" || r.action === "purge"
    ? Object.entries(d).filter(([k, v]) => !SKIP.has(k) && v != null && v !== "" && !(Array.isArray(v) && !v.length) && k !== "deleted_at")
      .map(([k, v]) => ({ field: k, label: fieldLabel(k), before: r.action === "purge" ? showValue(k, v, lk) : "", after: r.action === "purge" ? "" : showValue(k, v, lk) }))
    : Object.entries(d).filter(([k]) => !SKIP.has(k)).map(([k, v]) => {
        const [b, a] = Array.isArray(v) && v.length === 2 ? v : [undefined, v];
        return { field: k, label: fieldLabel(k), before: showValue(k, b, lk), after: showValue(k, a, lk) };
      });
  const p = partsIn(new Date(r.at), lk.tz);
  const who = (r.actor_id && lk.member(r.actor_id)) || (r.via === "claude_code" ? "Claude Code" : r.via === "import" ? "Reprise" : r.via === "sql" ? "Inconnu" : "Hestia");
  const label = r.label ?? (r.entity_type === "journal_entries" && r.entity_id ? lk.entry?.(r.entity_id) ?? "" : "");
  return {
    id: r.id, at: r.at, day: p.day, time: fmtTime(r.at, lk.tz), who, via: BOOK_VIA[r.via] ?? r.via, viaKey: r.via,
    action: BOOK_ACTIONS[r.action] ?? r.action, actionKey: r.action, what: ent.label, label,
    // an entry erased for good has no page any more
    path: r.entity_id && ent.path && r.action !== "purge" ? ent.path(r.entity_id) : null,
    changes, summary: summarize(r.action, changes),
  };
}

// One line for the table: the change itself when it is short, else the fields that changed
export function summarize(action: string, changes: Change[]): string {
  if (action === "delete" || action === "restore") return "";
  if (action === "create" || action === "purge") return changes.length ? `${changes.length} champ${changes.length > 1 ? "s" : ""}` : "";
  if (changes.length === 1) {
    const c = changes[0], s = `${c.label} : ${c.before} → ${c.after}`;
    return s.length <= 140 ? s : `${c.label} modifié`;
  }
  const names = changes.map((c) => c.label);
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} et ${names.length - 3} autre${names.length > 4 ? "s" : ""}`;
}

// The history as a spreadsheet: one row per field changed, so that it can be filtered elsewhere
export function auditCsv(lines: AuditLine[]): string {
  const cell = (s: string) => (/[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const out = [["Date", "Heure", "Qui", "Par où", "Action", "Objet", "Libellé", "Champ", "Avant", "Après"].join(";")];
  for (const l of lines) {
    const base = [l.day, l.time, l.who, l.via, l.action, l.what, l.label];
    const rows = l.changes.length ? l.changes.map((c) => [...base, c.label, c.before, c.after]) : [[...base, "", "", ""]];
    for (const r of rows) out.push(r.map(cell).join(";"));
  }
  return `\ufeff${out.join("\r\n")}\r\n`; // the BOM: Excel then reads the accents as UTF-8
}

// A few made-up lines for the demonstration (?demo), on its fictional entries
export function demoBooksLog(entries: { id: string; description: string; entry_date: string }[], adult: string | null, now = Date.now()): LogRow[] {
  const ago = (h: number) => new Date(now - h * 3600e3).toISOString();
  const [a, b, c] = entries;
  const out: LogRow[] = [];
  if (a) out.push({ id: 1, at: ago(400), actor_id: adult, via: "import", action: "create", entity_type: "journal_entries", entity_id: a.id, label: a.description,
    data: { entry_date: a.entry_date, description: a.description, source: "import" } });
  if (b) out.push({ id: 2, at: ago(30), actor_id: adult, via: "app", action: "update", entity_type: "journal_entries", entity_id: b.id, label: b.description,
    data: { description: [`${b.description} (brouillon)`, b.description] } });
  if (c) out.push({ id: 3, at: ago(2), actor_id: adult, via: "claude_code", action: "update", entity_type: "journal_entries", entity_id: c.id, label: c.description,
    data: { description: ["Mouvement à classer", c.description], note: [null, "Libellé corrigé à la demande"] } });
  return out.sort((x, y) => y.at.localeCompare(x.at));
}
