// The encrypted backup, from the app: every table this adult can read, straight from the server (not the device's copy,
// which may lag), sealed with a passphrase (_shared/backup.ts) and downloaded. The free Supabase plan keeps no backup of
// its own: this file is the family's. What the server keeps for itself (Claude's addresses, the access log, the accounts)
// is not in it; the schema is in the repository.
import { type SealedBackup, sealBackup } from "@shared/backup.ts";
import { supabase } from "./supabase";
import { TABLES } from "./types";

const EXTRA = ["activity_log", "intercom_log"]; // history, read from the server only
const PAGE = 1000;
const LAST = "hestia-last-backup";

export const lastBackup = () => localStorage.getItem(LAST);

export async function makeBackup(passphrase: string, by: string | null, onStep: (text: string) => void): Promise<SealedBackup> {
  const tables: Record<string, unknown[]> = {};
  const names = [...TABLES, ...EXTRA];
  for (const [i, t] of names.entries()) {
    onStep(`Lecture ${i + 1} sur ${names.length}`);
    const rows: unknown[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from(t).select("*").order("id").range(from, from + PAGE - 1);
      // No file rather than one with a hole in it: it would be kept as the family's copy, and the hole found too late
      if (error) throw new Error(`« ${t} » n'a pas pu être lu (${error.message}). Aucun fichier n'a été fait, réessaie.`);
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }
    tables[t] = rows;
  }
  onStep("Chiffrement");
  void supabase.rpc("log_access", { p_area: "sauvegarde", p_what: null }).then(() => {}, () => {});
  return sealBackup({ format: "hestia-backup-content/1", created_at: new Date().toISOString(), by, tables }, passphrase);
}

export function download(sealed: SealedBackup) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(sealed)], { type: "application/octet-stream" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `hestia-sauvegarde-${sealed.created_at.slice(0, 10)}.hestia` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  localStorage.setItem(LAST, sealed.created_at);
}
