// What changed in the register since the last review: the snapshot kept with that review (risk_reviews.snapshot)
// against the register as it is now, so whoever records a review sees what to say in its note. Net changes only: a
// probability moved and moved back is no change. One function for the review sheet (app) and risques_revue (Claude).
// Plain functions, no dependency.

import { I_LABEL, NATURE_LABEL, P_LABEL, STATUS_LABEL, ZONE_LABEL, mitigationCode, riskCode, zoneOf } from "./risks.ts";
import { type RiskModel, money as dollars } from "./risk-var.ts";

// One « was → becomes » (from absent: a new value with nothing before)
export type Part = { label: string; from?: string; to: string };
export type ReviewGroup = "risques" | "mesures" | "effets" | "liens" | "scores" | "hypotheses";
export type ReviewChange = { group: ReviewGroup; subject: string; what: "added" | "removed" | "changed"; parts: Part[] };
export const REVIEW_GROUPS: { id: ReviewGroup; label: string }[] = [
  { id: "risques", label: "Risques" }, { id: "mesures", label: "Mesures" }, { id: "effets", label: "Effets des mesures" },
  { id: "liens", label: "Liens entre risques" }, { id: "scores", label: "Scores, vue actuelle" }, { id: "hypotheses", label: "Hypothèses en dollars" },
];

// Rows as the tables have them (a snapshot keeps whole rows; an older one may lack a column added since: missing reads
// as the column's default, which is what it meant then)
type Row = Record<string, any>;
export type Register = { risks?: Row[]; mitigations?: Row[]; effects?: Row[]; links?: Row[]; scores?: { actuel?: { id: string; score: number }[] }; model?: Partial<RiskModel> };
export type Names = { member?: (id: string) => string | undefined; sub?: (id: string) => string | undefined };

// An amount never cut at the end of a line (« 25 k$ », not « 25 / k$ »)
const money = (x: number) => dollars(x).replace(/ /g, "\u00a0");
const live = (xs: Row[] | undefined) => (xs ?? []).filter((x) => !x.deleted_at);
const text = (v: unknown) => { const s = typeof v === "string" ? v.trim() : ""; return !s ? "(vide)" : s.length > 90 ? `${s.slice(0, 88).trim()}…` : s; };
const rated = (n: number) => `${n} · ${ZONE_LABEL[zoneOf(n)]}`;
const range = (r: Row) => (r.loss_low != null && r.loss_high != null ? `${money(Number(r.loss_low))} à ${money(Number(r.loss_high))}` : "échelle d'impact");
const own = (r: Row) => (r.p_override != null ? `${String(Math.round(Number(r.p_override) * 1000) / 10).replace(".", ",")} % sur 5 ans` : "selon la cote P");
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const day = (d: unknown) => (typeof d === "string" && d ? d.slice(0, 10) : "aucune");
const cost = (v: unknown) => (v != null && v !== "" ? money(Number(v)) : "aucun");

// A risk before and after, in the words of the screen (also asked before saving a risk: src/lib/risks.tsx)
export function riskParts(a: Row, b: Row, names: Names = {}): Part[] {
  const out: Part[] = [], sub = (id: string) => names.sub?.(id) ?? "?";
  if (a.title !== b.title) out.push({ label: "Titre", from: a.title, to: b.title });
  if (a.subcategory_id !== b.subcategory_id) out.push({ label: "Sous-catégorie", from: sub(a.subcategory_id), to: sub(b.subcategory_id) });
  if (a.p_gross !== b.p_gross) out.push({ label: "Probabilité brute (5 ans)", from: `${a.p_gross} · ${P_LABEL[a.p_gross]}`, to: `${b.p_gross} · ${P_LABEL[b.p_gross]}` });
  if (a.i_gross !== b.i_gross) out.push({ label: "Impact brut", from: `${a.i_gross} · ${I_LABEL[a.i_gross]}`, to: `${b.i_gross} · ${I_LABEL[b.i_gross]}` });
  if (a.p_gross * a.i_gross !== b.p_gross * b.i_gross) out.push({ label: "Score brut", from: rated(a.p_gross * a.i_gross), to: rated(b.p_gross * b.i_gross) });
  if ((a.description ?? "") !== (b.description ?? "")) out.push({ label: "Description", from: text(a.description), to: text(b.description) });
  if ((a.open_questions ?? "") !== (b.open_questions ?? "")) out.push({ label: "À préciser", from: text(a.open_questions), to: text(b.open_questions) });
  if (range(a) !== range(b)) out.push({ label: "Montant si ça arrive", from: range(a), to: range(b) });
  const nat = (r: Row) => NATURE_LABEL[(r.nature ?? "evenement") as keyof typeof NATURE_LABEL];
  if (nat(a) !== nat(b)) out.push({ label: "Nature", from: nat(a), to: nat(b) });
  if (own(a) !== own(b)) out.push({ label: "Probabilité propre", from: own(a), to: own(b) });
  if (!!a.archived !== !!b.archived) out.push({ label: "Registre", from: a.archived ? "archivé" : "actif", to: b.archived ? "archivé" : "actif" });
  return out;
}

function mitigationParts(a: Row, b: Row, names: Names): Part[] {
  const out: Part[] = [];
  const who = (ids: unknown) => { const xs = Array.isArray(ids) ? ids : []; return xs.length ? xs.map((id) => names.member?.(id) ?? "?").sort().join(", ") : "personne"; };
  if (a.title !== b.title) out.push({ label: "Titre", from: a.title, to: b.title });
  if (a.status !== b.status) out.push({ label: "Statut", from: STATUS_LABEL[a.status as keyof typeof STATUS_LABEL] ?? a.status, to: STATUS_LABEL[b.status as keyof typeof STATUS_LABEL] ?? b.status });
  if (who(a.owner_ids) !== who(b.owner_ids)) out.push({ label: "Responsable", from: who(a.owner_ids), to: who(b.owner_ids) });
  if (day(a.due_date) !== day(b.due_date)) out.push({ label: "Échéance", from: day(a.due_date), to: day(b.due_date) });
  if (!!a.is_reserve !== !!b.is_reserve) out.push({ label: "Réserve", from: a.is_reserve ? "oui" : "non", to: b.is_reserve ? "oui" : "non" });
  if (cost(a.cost_estimate) !== cost(b.cost_estimate)) out.push({ label: "Coût estimé", from: cost(a.cost_estimate), to: cost(b.cost_estimate) });
  if ((a.description ?? "") !== (b.description ?? "")) out.push({ label: "Description", from: text(a.description), to: text(b.description) });
  if ((a.note ?? "") !== (b.note ?? "")) out.push({ label: "Note", from: text(a.note), to: text(b.note) });
  return out;
}

const LINK_KIND: Record<string, string> = { contagion: "contagion", aggravation: "aggravation", couverture: "couverture" };

// Every change from the review's snapshot (was) to the register now (is), grouped as REVIEW_GROUPS, each group by code
export function reviewChanges(was: Register, is: Register, names: Names = {}): ReviewChange[] {
  const out: ReviewChange[] = [];
  const risksA = new Map(live(was.risks).map((r) => [r.id, r])), risksB = new Map(live(is.risks).map((r) => [r.id, r]));
  const mitsA = new Map(live(was.mitigations).map((r) => [r.id, r])), mitsB = new Map(live(is.mitigations).map((r) => [r.id, r]));
  const risk = (id: string) => risksB.get(id) ?? risksA.get(id), mit = (id: string) => mitsB.get(id) ?? mitsA.get(id);
  const rName = (r: Row | undefined) => (r ? `${riskCode(r.code)} · ${r.title}` : "risque retiré");
  const mName = (r: Row | undefined) => (r ? `${mitigationCode(r.code)} · ${r.title}` : "mesure retirée");
  const rCode = (id: string) => { const r = risk(id); return r ? riskCode(r.code) : "R?"; };
  const by = (k: (x: Row) => number) => (x: Row, y: Row) => k(x) - k(y);

  // A section the old snapshot does not have is not compared (it would read as all added)
  const has = (k: "risks" | "mitigations" | "effects" | "links") => Array.isArray(was[k]) && Array.isArray(is[k]);

  // Risks: added, removed, changed (by code)
  if (has("risks")) for (const r of [...risksB.values()].sort(by((x) => x.code))) {
    const a = risksA.get(r.id);
    if (!a) out.push({ group: "risques", subject: rName(r), what: "added", parts: [{ label: "Ajouté", to: `P${r.p_gross} × I${r.i_gross} = ${rated(r.p_gross * r.i_gross)}` }] });
    else { const parts = riskParts(a, r, names); if (parts.length) out.push({ group: "risques", subject: rName(r), what: "changed", parts }); }
  }
  if (has("risks")) for (const a of [...risksA.values()].filter((x) => !risksB.has(x.id)).sort(by((x) => x.code)))
    out.push({ group: "risques", subject: rName(a), what: "removed", parts: [{ label: "Retiré du registre", to: `était P${a.p_gross} × I${a.i_gross}` }] });

  // Measures
  if (has("mitigations")) for (const m of [...mitsB.values()].sort(by((x) => x.code))) {
    const a = mitsA.get(m.id);
    if (!a) out.push({ group: "mesures", subject: mName(m), what: "added", parts: [{ label: "Ajoutée", to: STATUS_LABEL[m.status as keyof typeof STATUS_LABEL] ?? m.status }] });
    else { const parts = mitigationParts(a, m, names); if (parts.length) out.push({ group: "mesures", subject: mName(m), what: "changed", parts }); }
  }
  if (has("mitigations")) for (const a of [...mitsA.values()].filter((x) => !mitsB.has(x.id)).sort(by((x) => x.code)))
    out.push({ group: "mesures", subject: mName(a), what: "removed", parts: [{ label: "Retirée", to: `était ${STATUS_LABEL[a.status as keyof typeof STATUS_LABEL] ?? a.status}` }] });

  // Effects: one per measure and risk (a row removed and written again is the same effect)
  const effKey = (e: Row) => `${e.mitigation_id}|${e.risk_id}`;
  const effA = new Map(live(was.effects).map((e) => [effKey(e), e])), effB = new Map(live(is.effects).map((e) => [effKey(e), e]));
  const delta = (e: Row) => `P ${signed(e.delta_p)}, I ${signed(e.delta_i)}`;
  const effSubject = (e: Row) => { const m = mit(e.mitigation_id); return `${m ? mitigationCode(m.code) : "M?"} sur ${rName(risk(e.risk_id))}`; };
  const effOrder = (e: Row) => (mit(e.mitigation_id)?.code ?? 0) * 1000 + (risk(e.risk_id)?.code ?? 0);
  const effects: [number, ReviewChange][] = [];
  if (has("effects")) for (const [k, e] of effB) {
    const a = effA.get(k);
    if (!a) effects.push([effOrder(e), { group: "effets", subject: effSubject(e), what: "added", parts: [{ label: "Effet ajouté", to: delta(e) }] }]);
    else if (a.delta_p !== e.delta_p || a.delta_i !== e.delta_i) effects.push([effOrder(e), { group: "effets", subject: effSubject(e), what: "changed", parts: [{ label: "Effet", from: delta(a), to: delta(e) }] }]);
  }
  if (has("effects")) for (const [k, a] of effA) if (!effB.has(k)) effects.push([effOrder(a), { group: "effets", subject: effSubject(a), what: "removed", parts: [{ label: "Effet retiré", to: `était ${delta(a)}` }] }]);
  out.push(...effects.sort((x, y) => x[0] - y[0]).map((x) => x[1]));

  // Links (by row: a link has its own reason)
  const linkA = new Map(live(was.links).map((l) => [l.id, l])), linkB = new Map(live(is.links).map((l) => [l.id, l]));
  const pair = (l: Row) => `${rCode(l.risk_a_id)} et ${rCode(l.risk_b_id)}`;
  const kindOf = (l: Row) => `${LINK_KIND[l.kind] ?? l.kind}, force ${l.strength}`;
  const links: [number, ReviewChange][] = [];
  const linkOrder = (l: Row) => (risk(l.risk_a_id)?.code ?? 0) * 1000 + (risk(l.risk_b_id)?.code ?? 0);
  if (has("links")) for (const l of linkB.values()) {
    const a = linkA.get(l.id);
    if (!a) { links.push([linkOrder(l), { group: "liens", subject: pair(l), what: "added", parts: [{ label: "Lien ajouté", to: kindOf(l) }] }]); continue; }
    const parts: Part[] = [];
    if (kindOf(a) !== kindOf(l)) parts.push({ label: "Lien", from: kindOf(a), to: kindOf(l) });
    if ((a.rationale ?? "") !== (l.rationale ?? "")) parts.push({ label: "Raison", from: text(a.rationale), to: text(l.rationale) });
    if (parts.length) links.push([linkOrder(l), { group: "liens", subject: pair(l), what: "changed", parts }]);
  }
  if (has("links")) for (const a of linkA.values()) if (!linkB.has(a.id)) links.push([linkOrder(a), { group: "liens", subject: pair(a), what: "removed", parts: [{ label: "Lien retiré", to: `était ${kindOf(a)}` }] }]);
  out.push(...links.sort((x, y) => x[0] - y[0]).map((x) => x[1]));

  // Scores in the current view: what all of the above did, risk by risk (a new or removed risk is said above)
  const sA = new Map((was.scores?.actuel ?? []).map((s) => [s.id, s.score])), sB = new Map((is.scores?.actuel ?? []).map((s) => [s.id, s.score]));
  if (sA.size && sB.size)
    for (const r of [...risksB.values()].sort(by((x) => x.code))) {
      const a = sA.get(r.id), b = sB.get(r.id);
      if (a != null && b != null && a !== b) out.push({ group: "scores", subject: rName(r), what: "changed", parts: [{ label: "Score actuel", from: rated(a), to: rated(b) }] });
    }

  // The assumptions behind the dollars (kept with reviews since they exist)
  if (was.model && is.model) {
    const parts: Part[] = [], a = was.model, b = is.model;
    const pcts = (xs: unknown) => (Array.isArray(xs) ? xs.map((x) => `${Math.round(Number(x) * 1000) / 10}`.replace(".", ",")).join(" / ") + " %" : "?");
    const bands = (xs: unknown) => (Array.isArray(xs) ? xs.map((x) => `${money(Number(x[0]))}–${money(Number(x[1]))}`).join(" / ") : "?");
    if (pcts(a.p5) !== pcts(b.p5)) parts.push({ label: "Probabilité sur 5 ans, cotes P1 à P5", from: pcts(a.p5), to: pcts(b.p5) });
    if (bands(a.bands) !== bands(b.bands)) parts.push({ label: "Montants, cotes I1 à I5", from: bands(a.bands), to: bands(b.bands) });
    if (a.aggravation !== b.aggravation) parts.push({ label: "Aggravation", from: `× ${a.aggravation}`, to: `× ${b.aggravation}` });
    if (a.rho !== b.rho) parts.push({ label: "Corrélation par point de lien", from: String(a.rho), to: String(b.rho) });
    if (a.rhoCover !== b.rhoCover) parts.push({ label: "Corrélation d'une couverture", from: String(a.rhoCover), to: String(b.rhoCover) });
    if (a.threshold !== b.threshold && a.threshold != null && b.threshold != null) parts.push({ label: "Seuil « perdre plus de »", from: money(a.threshold), to: money(b.threshold) });
    if (a.draws !== b.draws && a.draws != null && b.draws != null) parts.push({ label: "Tirages", from: String(a.draws), to: String(b.draws) });
    if (a.seed !== b.seed && a.seed != null && b.seed != null) parts.push({ label: "Graine", from: String(a.seed), to: String(b.seed) });
    if (parts.length) out.push({ group: "hypotheses", subject: "Modèle en dollars", what: "changed", parts });
  }
  return out;
}

// The same, as text for Claude (risques_revue)
export function changesText(changes: ReviewChange[]): string {
  return REVIEW_GROUPS.map((g) => {
    const xs = changes.filter((c) => c.group === g.id);
    if (!xs.length) return "";
    return `**${g.label}**\n` + xs.map((c) => `- ${c.subject} : ${c.parts.map((p) => `${p.label} ${p.from != null ? `${p.from} → ` : ""}${p.to}`).join(" ; ")}`).join("\n");
  }).filter(Boolean).join("\n");
}
