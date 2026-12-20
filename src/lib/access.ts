// The access log in words: one line of private.access_log (read through public.access_log) becomes a sentence, with the
// device said plainly and what deserves a second look marked (a device never seen before, the middle of the night, a
// refusal, the second factor switched off). Pure: the screen passes the names and the time zone.
import { partsIn } from "@shared/time.ts";

export type AccessRow = {
  id: number; at: string; member_id: string | null; kind: string; via: string; area: string | null; what: string | null;
  device: string | null; ip: string | null; ok: boolean;
};
export type AccessKind = "signin" | "view" | "claude" | "security";
export type Flag = "nouvel appareil" | "la nuit" | "refusé" | "sécurité";
export type AccessLine = { id: number; at: string; group: AccessKind; who: string; text: string; detail: string | null; flags: Flag[] };

// The filters of the screen
export const GROUPS: Record<AccessKind, string> = { signin: "Connexions", view: "Écrans consultés", claude: "Claude", security: "Sécurité" };
const GROUP_OF: Record<string, AccessKind> = {
  signin: "signin", second_factor: "signin", view: "view", tool: "claude", refused: "claude",
  factor_on: "security", factor_off: "security", token_created: "security", token_revoked: "security",
};
export const groupOf = (kind: string): AccessKind => GROUP_OF[kind] ?? "security";

const AREA: Record<string, string> = {
  risques: "les risques", cadeaux: "les cadeaux", trajets: "ses trajets", immeuble: "la comptabilité de l'immeuble",
  acces: "le journal des accès", journal: "le journal", sauvegarde: "une sauvegarde", adultes: "un outil des adultes",
};
const VIA: Record<string, string> = { app: "dans l'app", kiosk: "au kiosque", mcp: "avec Claude", intercom: "par l'interphone" };

// "iPhone · Safari", "Windows · Chrome", "Claude": enough to recognize one's own devices, without the version noise
export function deviceName(ua: string | null): string | null {
  if (!ua) return null;
  if (ua === "kiosque") return "Kiosque";
  if (/Claude|Anthropic/i.test(ua)) return "Claude";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android" : "Tablette Android")
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : null;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  if (os || browser) return [os, browser].filter(Boolean).join(" · ");
  return ua.length > 40 ? `${ua.slice(0, 38).trim()}…` : ua;
}

// rows come newest first; a device is "new" for a person when no earlier line of the window shows it for them
export function describeAccess(rows: AccessRow[], member: (id: string) => string | undefined, tz: string): AccessLine[] {
  // (a person's first sign-in of the window says nothing: there is nothing to compare it with)
  const seen = new Map<string, Set<string>>(), isNew = new Set<number>();
  for (const r of [...rows].reverse()) {
    const dev = deviceName(r.device);
    if (r.kind !== "signin" || !dev) continue;
    const mine = seen.get(r.member_id ?? "?") ?? new Set<string>();
    if (mine.size && !mine.has(dev)) isNew.add(r.id);
    mine.add(dev);
    seen.set(r.member_id ?? "?", mine);
  }
  return rows.map((r) => {
    const who = (r.member_id && member(r.member_id)) || (r.kind === "refused" ? "Inconnu" : "Quelqu'un");
    const area = r.area ? AREA[r.area] ?? r.area : null;
    const flags: Flag[] = [];
    const hour = Number(partsIn(new Date(r.at), tz).time.slice(0, 2));
    if (!r.ok || r.kind === "refused") flags.push("refusé");
    if (isNew.has(r.id)) flags.push("nouvel appareil");
    if (hour < 5 && r.kind !== "refused") flags.push("la nuit");
    if (r.kind === "factor_off" || r.area === "sauvegarde") flags.push("sécurité"); // a copy of everything left the server
    const [tool, label] = (r.what ?? "").split(" · ");
    const text = (() => {
      switch (r.kind) {
        case "signin": return r.via === "kiosk" ? "a ouvert une session au kiosque" : "a ouvert une session avec son mot de passe";
        case "second_factor": return "a donné le code de son application d'authentification";
        case "view": if (r.area === "sauvegarde") return r.what ? `a téléchargé ${r.what}` : "a téléchargé une sauvegarde chiffrée de toutes les données";
          return `a ouvert ${area ?? "un écran"}${r.what ? ` (${r.what})` : ""}`;
        case "tool": return `a utilisé l'outil « ${tool} » ${VIA[r.via] ?? r.via}${r.ok ? "" : " (en erreur)"}`;
        case "refused": return "a essayé une adresse de connecteur Claude inconnue, expirée ou révoquée";
        case "factor_on": return "a activé la double authentification";
        case "factor_off": return "a désactivé la double authentification";
        case "token_created": return `a créé l'adresse de connecteur « ${r.what ?? "sans nom"} »${area ? ` (${area})` : " (sans domaine sensible)"}`;
        case "token_revoked": return `a révoqué l'adresse de connecteur « ${r.what ?? "sans nom"} »`;
        default: return r.kind;
      }
    })();
    const where = [r.kind === "tool" && label ? `adresse « ${label} »` : null, deviceName(r.device), r.ip].filter(Boolean).join(" · ");
    return { id: r.id, at: r.at, group: groupOf(r.kind), who, text, detail: where || null, flags };
  });
}
