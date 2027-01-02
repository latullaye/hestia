// The journal in words: one line of activity_log (written by the private.audit trigger: the action, the table, the
// row's label column and, for a change, each field as [before, after]) becomes a sentence a person can read, with the
// part of the app it belongs to and where it was done from. Pure: the screen passes what it knows (names, risks…).
import { NATURE_LABEL, STATUS_LABEL, mitigationCode, riskCode, type RiskNature, type MitigationStatus } from "@shared/risks.ts";
import { type ItemState, stateText } from "@shared/notebook.ts";
import { fmtDay, fmtTime, partsIn } from "@shared/time.ts";

export type LogRow = {
  id: number; at: string; actor_id: string | null; via: string; action: string; entity_type: string; entity_id: string | null;
  label: string | null; data: Record<string, unknown> | null;
};
export type Lookup = {
  tz: string;
  member: (id: string) => string | undefined;
  risk?: (id: string) => { code: number | null; title: string } | undefined;
  mitigation?: (id: string) => { code: number | null; title: string } | undefined;
  list?: (id: string) => string | undefined;
  dish?: (id: string) => string | undefined;
  event?: (id: string) => string | undefined;
  // a change carries only the fields that changed: the row's other ends are found from its id
  effect?: (id: string) => { mitigation_id: string; risk_id: string } | undefined;
  link?: (id: string) => { risk_a_id: string; risk_b_id: string } | undefined;
  season?: (id: string) => { number: number; item: string } | undefined; // a season: its number and its series' title
};
export type ModuleKey = "courses" | "taches" | "repas" | "agenda" | "rentre" | "absences" | "dates" | "films" | "risques" | "famille";
export type Line = { module: ModuleKey; who: string; text: string; detail: string | null; via: string };

// Each part of the app and the tables it writes; the journal's filters are these
export const MODULES: Record<ModuleKey, { label: string; short?: string; tables: string[] }> = {
  courses: { label: "Courses", tables: ["shopping_items", "shopping_lists", "shopping_sections"] },
  taches: { label: "Tâches", tables: ["chore_occurrences", "chores"] },
  repas: { label: "Repas", tables: ["meal_plan", "dishes"] },
  agenda: { label: "Agenda", tables: ["events", "event_comments"] },
  rentre: { label: "Je rentre", tables: ["arrivals"] },
  absences: { label: "Absences", tables: ["stays", "places", "place_notes", "place_items"] },
  dates: { label: "Anniversaires et décomptes", short: "Dates", tables: ["birthdays", "countdowns"] },
  films: { label: "Films et séries", short: "Films", tables: ["watch_items", "watch_seasons"] },
  risques: { label: "Risques", tables: ["risks", "risk_mitigations", "risk_mitigation_effects", "risk_links", "risk_reviews", "risk_families",
    "risk_subcategories", "risk_scenarios", "risk_scenario_members", "preparedness_items"] },
  famille: { label: "Famille et réglages", short: "Famille", tables: ["members", "settings"] },
};
export const moduleOf = (table: string): ModuleKey =>
  (Object.keys(MODULES) as ModuleKey[]).find((k) => MODULES[k].tables.includes(table)) ?? "famille";

// Where it was done from, said plainly
export const VIA: Record<string, string> = {
  app: "dans l'app", kiosk: "au kiosque de la cuisine", intercom: "par l'interphone", mcp: "avec Claude (hors de l'app)",
  gcal: "depuis Google Agenda", system: "par Hestia", letterboxd: "depuis Letterboxd",
};
const SOURCE: Record<string, string> = { gcal: "Google Agenda", system: "Hestia", mcp: "Claude", intercom: "L'interphone", kiosk: "Le kiosque", letterboxd: "Letterboxd" };

const SLOT: Record<string, string> = { breakfast: "déjeuner", lunch: "dîner", dinner: "souper" };
const LINK: Record<string, string> = { contagion: "contagion", aggravation: "aggravation", couverture: "couverture" };
const SETTING: Record<string, string> = { household: "les réglages de la maison", reminders: "les rappels", risk_model: "les hypothèses des risques en dollars" };
// Changes that are the machinery, not somebody's act: the line is not shown
const PLUMBING = ["gcal_event_id", "first_eta", "notify_ids", "sort_order"];

type Diff = Record<string, [unknown, unknown]>;
const q = (s: unknown) => (s == null || s === "" ? "" : `« ${String(s).length > 60 ? `${String(s).slice(0, 58).trim()}…` : String(s)} »`);
const delta = (n: unknown) => (Number(n) ? `−${Math.abs(Number(n))}` : "0");

export function describe(r: LogRow, lk: Lookup): Line | null {
  const module = moduleOf(r.entity_type), d = (r.data ?? {}) as Record<string, unknown>;
  const diff = (r.action === "create" ? {} : d) as Diff, keys = Object.keys(diff);
  const now = (k: string) => (r.action === "create" ? d[k] : diff[k]?.[1]);
  const who = (r.actor_id && lk.member(r.actor_id)) || SOURCE[r.via] || "Quelqu'un";
  const via = VIA[r.via] ?? r.via;
  const name = q(r.label);
  if (r.action === "update" && keys.length && keys.every((k) => PLUMBING.includes(k))) return null;
  const at = (iso: unknown) => (typeof iso === "string" ? fmtTime(iso, lk.tz) : "");
  const when = (iso: unknown) => { if (typeof iso !== "string") return ""; const p = partsIn(new Date(iso), lk.tz); return `${fmtDay(p.day)}, ${fmtTime(iso, lk.tz)}`; };
  const names = (ids: unknown) => (Array.isArray(ids) ? ids.map((i) => lk.member(String(i)) ?? "?").join(", ") || "personne" : "");
  const generic = (what: string): Line => {
    const verb = { create: "a ajouté", update: "a modifié", delete: "a retiré", restore: "a rétabli" }[r.action] ?? r.action;
    return { module, who, text: `${verb} ${what}`.trim(), detail: null, via };
  };
  const line = (text: string, detail: string | null = null): Line => ({ module, who, text, detail, via });

  switch (r.entity_type) {
    case "arrivals": {
      const from = r.label ? `« Je pars ${r.label} »` : null;
      if (r.action === "create") return line("a annoncé son retour à la maison",
        [from, d.eta ? `arrivée prévue à ${at(d.eta)}` : null, d.note ? `mot : ${q(d.note)}` : null].filter(Boolean).join(" · ") || null);
      if (r.action === "delete") return line("a annulé son retour à la maison", from);
      if (diff.arrived_at && diff.arrived_at[1]) return line("est à la maison", [`arrivée à ${at(diff.arrived_at[1])}`, from].filter(Boolean).join(" · "));
      if (diff.arrived_at && !diff.arrived_at[1]) return line("a repris son retour (pas encore à la maison)", from);
      if (diff.eta) return line(`prévoit d'arriver à ${at(diff.eta[1])}`, [diff.eta[0] ? `au lieu de ${at(diff.eta[0])}` : null, from].filter(Boolean).join(" · "));
      if (diff.departed_at && diff.departed_at[1]) return line("a pris la route de la maison", [`départ à ${at(diff.departed_at[1])}`, from].filter(Boolean).join(" · "));
      if (diff.note) return line(diff.note[1] ? `a laissé un mot : ${q(diff.note[1])}` : "a retiré son mot", from);
      if (diff.share_location) return line(diff.share_location[1] ? "partage sa position pendant le trajet" : "ne partage plus sa position", from);
      return line("a modifié son retour à la maison", from);
    }
    case "chore_occurrences": {
      if (r.action === "done") return line(`a fait ${name}`);
      if (r.action === "reopened") return line(`a remis ${name} à faire`);
      if (r.action === "skipped") return line(`a passé ${name}`);
      if (r.action === "create") return line(`a ajouté la tâche ${name}`, typeof d.due_date === "string" ? `pour le ${fmtDay(d.due_date)}` : null);
      if (diff.due_date && typeof diff.due_date[1] === "string") return line(`a déplacé ${name} au ${fmtDay(diff.due_date[1])}`);
      if (diff.postponed_to) return typeof diff.postponed_to[1] === "string" ? line(`a reporté ${name} au ${fmtDay(diff.postponed_to[1])}`) : line(`a remis ${name} à son jour`);
      if (diff.due_until) return line(`a changé jusqu'à quand faire ${name}`);
      if (diff.assignee_ids) return line(`a changé qui fait ${name}`, `${names(diff.assignee_ids[0])} → ${names(diff.assignee_ids[1])}`);
      return generic(`la tâche ${name}`);
    }
    case "chores": return generic(`la tâche qui revient ${name}`);
    case "shopping_items": {
      const list = lk.list?.(String((r.action === "create" ? d.list_id : undefined) ?? "")) ?? null;
      if (r.action === "needed") return line(`a mis ${name} sur la liste`);
      if (r.action === "purchased") return line(`a acheté ${name}`);
      if (r.action === "unneeded") return line(`a retiré ${name} de la liste`);
      if (r.action === "create") return line(`a ajouté ${name}${list ? ` à la liste ${q(list)}` : ""}`, d.note ? String(d.note) : null);
      if (diff.note) return line(`a changé la note de ${name}`, diff.note[1] ? String(diff.note[1]) : "note retirée");
      if (diff.name) return line(`a renommé ${q(diff.name[0])} en ${q(diff.name[1])}`);
      return generic(`l'article ${name}`);
    }
    case "shopping_lists": return generic(`la liste ${name}`);
    case "shopping_sections": return generic(`le rayon ${name}`);
    case "meal_plan": {
      const dish = (r.label ? r.label : null) ?? lk.dish?.(String(now("dish_id") ?? "")) ?? null;
      const slot = SLOT[String(now("slot") ?? "")], day = typeof now("date") === "string" ? fmtDay(String(now("date"))) : null;
      const what = [slot && day ? `le ${slot} du ${day}` : slot ? `un ${slot}` : "un repas", dish ? ` : ${q(dish)}` : ""].join("");
      if (r.action === "create") return line(`a planifié ${what}`);
      if (r.action === "delete") return line(`a retiré ${what}`);
      return line(`a changé ${what}`);
    }
    case "dishes": return generic(`le plat ${name}`);
    case "events": {
      if (r.action === "create") return line(`a ajouté ${name} à l'agenda`, when(d.starts_at) || (typeof d.start_date === "string" ? fmtDay(d.start_date) : null));
      if (r.action === "approval_requested") return line(`a demandé l'accord pour ${name}`);
      if (r.action === "approved") return line(`a donné son accord pour ${name}`, diff.approval_note?.[1] ? q(diff.approval_note[1]) : null);
      if (r.action === "declined") return line(`a refusé ${name}`);
      if (r.action === "cancelled") return line(`a annulé ${name}`);
      if (r.action === "delete") return line(`a retiré ${name} de l'agenda`);
      if (diff.starts_at || diff.start_date) return line(`a déplacé ${name}`, when(diff.starts_at?.[1]) || (typeof diff.start_date?.[1] === "string" ? fmtDay(String(diff.start_date[1])) : null));
      if (diff.caregiver_ids) return line(`a changé qui accompagne à ${name}`, `${names(diff.caregiver_ids[0])} → ${names(diff.caregiver_ids[1])}`);
      if (diff.participant_ids) return line(`a changé qui va à ${name}`, `${names(diff.participant_ids[0])} → ${names(diff.participant_ids[1])}`);
      if (diff.title) return line(`a renommé ${q(diff.title[0])} en ${q(diff.title[1])}`);
      return generic(`${name} dans l'agenda`);
    }
    case "event_comments": {
      const ev = lk.event?.(String(d.event_id ?? ""));
      return r.action === "create" ? line(`a commenté${ev ? ` ${q(ev)}` : ""}`, r.label ? q(r.label) : null) : generic("un commentaire");
    }
    case "stays": return generic(`l'absence ${name}`);
    case "places": return generic(`le carnet de ${r.label ?? "?"}`);
    case "place_notes":
      if (r.action === "create") return line("a noté pour le prochain séjour", name);
      if (r.action === "update" && diff.done_at) return line(diff.done_at[1] ? `a réglé la note de séjour ${name}` : `a remis la note de séjour ${name}`);
      return generic(`la note de séjour ${name}`);
    case "place_items": {
      const it = { name: r.label ?? "", state: now("state") as ItemState | null, quantity: now("quantity") as number | null };
      if (r.action === "create") return line(`a ajouté ${name} à l'inventaire`, it.state ? stateText(it) : null);
      if (r.action === "update" && diff.quantity && diff.quantity[1] != null) return line(`a compté ${name}`, stateText({ ...it, state: it.state ?? "ok" }));
      if (r.action === "update" && diff.state) return line(`a compté ${name}`, stateText(it));
      if (r.action === "update" && keys.every((k) => k.startsWith("checked_"))) return line(`a vérifié ${name} à l'inventaire`);
      return generic(`${name} dans l'inventaire`);
    }
    case "birthdays": return generic(`la date de ${r.label ?? "quelqu'un"}`);
    case "countdowns": return generic(`le décompte ${name}`);
    case "members":
      if (r.action === "update" && diff.letterboxd_user && keys.length === 1) return line(diff.letterboxd_user[1] ? "a relié son compte Letterboxd" : "a délié son compte Letterboxd");
      return generic(`le profil de ${r.label ?? "quelqu'un"}`);
    case "settings": return line(`a changé ${SETTING[r.label ?? ""] ?? "un réglage"}`);
    case "risks": {
      const code = now("code") ?? lk.risk?.(r.entity_id ?? "")?.code;
      const it = `${code != null ? `${riskCode(Number(code))} ` : ""}${name}`;
      if (r.action !== "update") return generic(`le risque ${it}`);
      const parts: string[] = [];
      const ch = (k: string, label: string, f: (v: unknown) => string = (v) => String(v ?? "—")) => { if (diff[k]) parts.push(`${label} ${f(diff[k][0])} → ${f(diff[k][1])}`); };
      ch("p_gross", "probabilité brute"); ch("i_gross", "impact brut");
      ch("nature", "nature", (v) => NATURE_LABEL[(v as RiskNature) ?? "evenement"] ?? String(v));
      ch("p_override", "probabilité propre", (v) => (v == null ? "selon la cote" : `${String(Math.round(Number(v) * 1000) / 10).replace(".", ",")} %`));
      if (diff.loss_low || diff.loss_high) parts.push("montant si ça arrive");
      if (diff.title) parts.push("titre");
      if (diff.description) parts.push("description");
      if (diff.open_questions) parts.push("à préciser");
      if (diff.subcategory_id) parts.push("sous-catégorie");
      if (diff.archived) return line(`${diff.archived[1] ? "a archivé" : "a rétabli"} le risque ${it}`);
      return line(`a modifié le risque ${it}`, parts.join(" · ") || null);
    }
    case "risk_mitigations": {
      const code = now("code") ?? lk.mitigation?.(r.entity_id ?? "")?.code;
      const it = `${code != null ? `${mitigationCode(Number(code))} ` : ""}${name}`;
      if (r.action === "update" && diff.status) return line(`a passé la mesure ${it} à « ${STATUS_LABEL[diff.status[1] as MitigationStatus] ?? diff.status[1]} »`);
      return generic(`la mesure ${it}`);
    }
    case "risk_mitigation_effects": {
      const e = lk.effect?.(r.entity_id ?? "");
      const mit = lk.mitigation?.(String(now("mitigation_id") ?? e?.mitigation_id ?? "")), risk = lk.risk?.(String(now("risk_id") ?? e?.risk_id ?? ""));
      const m = mit?.code != null ? mitigationCode(mit.code) : "une mesure", k = risk?.code != null ? riskCode(risk.code) : "un risque";
      if (r.action === "create") return line(`a relié ${m} à ${k}`, `effet P ${delta(d.delta_p)}, I ${delta(d.delta_i)}`);
      if (r.action === "delete") return line(`a retiré ${m} de ${k}`);
      const parts = [diff.delta_p ? `P ${delta(diff.delta_p[0])} → ${delta(diff.delta_p[1])}` : "", diff.delta_i ? `I ${delta(diff.delta_i[0])} → ${delta(diff.delta_i[1])}` : ""].filter(Boolean);
      return line(mit || risk ? `a changé l'effet de ${m} sur ${k}` : "a changé l'effet d'une mesure sur un risque", parts.join(" · ") || null);
    }
    case "risk_links": {
      const ln = lk.link?.(r.entity_id ?? "");
      const a = lk.risk?.(String(now("risk_a_id") ?? ln?.risk_a_id ?? "")), b = lk.risk?.(String(now("risk_b_id") ?? ln?.risk_b_id ?? ""));
      const pair = a?.code != null && b?.code != null ? `${riskCode(a.code)} et ${riskCode(b.code)}` : "deux risques";
      if (r.action === "create") return line(`a lié ${pair}`, `${LINK[String(d.kind)] ?? d.kind}, force ${d.strength}`);
      if (r.action === "delete") return line(`a retiré le lien entre ${pair}`);
      if (diff.strength) return line(`a changé la force du lien entre ${pair}`, `${LINK[r.label ?? ""] ?? r.label}, force ${diff.strength[0]} → ${diff.strength[1]}`);
      return generic(`un lien entre ${pair}`);
    }
    case "watch_items": {
      const it = name;
      if (r.action === "create") return line(`a ajouté ${d.kind === "tv" ? "la série" : "le film"} ${it} à voir`);
      if (r.action === "update" && diff.status) {
        const to = String(diff.status[1]);
        return line(to === "vu" ? `a vu ${it}` : to === "abandonne" ? `a abandonné ${it}` : to === "en_cours" ? `a commencé ${it}` : `a remis ${it} à voir`);
      }
      if (r.action === "update" && diff.downloaded_at) return line(diff.downloaded_at[1] ? `a téléchargé ${it}` : `a marqué ${it} comme pas encore téléchargé`);
      if (r.action === "update" && diff.note) return line(`a changé la note de ${it}`, q(diff.note[1]) || null);
      return generic(it);
    }
    case "watch_seasons": {
      const s = lk.season?.(r.entity_id ?? ""), what = s ? `la saison ${s.number} de ${q(s.item)}` : name || "une saison";
      if (r.action === "update" && diff.seen_at) return line(diff.seen_at[1] ? `a vu ${what}` : `a remis ${what} à voir`);
      if (r.action === "update" && diff.downloaded_at) return line(diff.downloaded_at[1] ? `a téléchargé ${what}` : `a marqué ${what} comme pas encore téléchargée`);
      if (r.action === "update" && diff.wanted_at) return line(diff.wanted_at[1] ? `a marqué ${what} à voir quand elle sortira` : `ne compte plus voir ${what}`);
      return generic(what);
    }
    case "risk_reviews": return r.action === "create" ? line("a fait une revue des risques") : generic("une revue des risques");
    case "risk_families": return generic(`la famille de risques ${name}`);
    case "risk_subcategories": return generic(`la sous-catégorie de risques ${name}`);
    case "risk_scenarios": return generic(`le scénario ${name}`);
    case "risk_scenario_members": return generic("un risque d'un scénario");
    case "preparedness_items": {
      if (r.action === "update" && diff.qty_on_hand) return line(`a mis à jour ${name} dans la trousse`, `${diff.qty_on_hand[0] ?? 0} → ${diff.qty_on_hand[1] ?? 0}`);
      return generic(`${name} dans la trousse`);
    }
  }
  return generic(name || "un élément");
}

// The day a line goes under ("2026-12-18"), at the house's time
export const dayOf = (iso: string, tz: string) => partsIn(new Date(iso), tz).day;
