// The family's risks: where each one stands on the 5 × 5 matrix (probability × impact, over 5 years), in three views
// (brut: no measure; actuel: the measures in place; cible: with those planned too), and adjusted, if asked, for the
// risks that come together (docs/RISKS.md, « Méthode »). One engine for the screens and for Claude's tools: what one
// says, the other says. Plain functions, no dependency (used by the Edge Functions and by the web app).

export type View = "brut" | "actuel" | "cible";
export type Zone = "faible" | "modere" | "eleve" | "critique";
export type MitigationStatus = "en_place" | "en_cours" | "a_faire" | "abandonnee";
export type LinkKind = "contagion" | "aggravation" | "couverture";

export type RiskNature = "evenement" | "condition" | "prevu";
export type RiskIn = { id: string; code: number; title?: string; subcategory_id?: string; p_gross: number; i_gross: number; archived?: boolean; deleted_at?: string | null;
  loss_low?: number | null; loss_high?: number | null; // the loss in $ if it happens, at the gross impact (risk-var.ts)
  nature?: RiskNature | null;                          // a condition or a planned cost stays in the points, not in the dollars
  p_override?: number | null };                        // its own probability over 5 years, at the gross rating (risk-var.ts)
export type MitigationIn = { id: string; code: number; title: string; status: MitigationStatus; is_reserve?: boolean; deleted_at?: string | null };
export type EffectIn = { mitigation_id: string; risk_id: string; delta_p: number; delta_i: number; deleted_at?: string | null };
export type LinkIn = { risk_a_id: string; risk_b_id: string; kind: LinkKind; strength: number; deleted_at?: string | null };
export type RiskData = { risks: RiskIn[]; mitigations: MitigationIn[]; effects: EffectIn[]; links: LinkIn[] };

export type Scored = { id: string; code: number; p: number; i: number; score: number; zone: Zone; reasons: string[] };

export const VIEWS: View[] = ["brut", "actuel", "cible"];
export const VIEW_LABEL: Record<View, string> = { brut: "Brut", actuel: "Actuel", cible: "Cible" };
export const ZONE_LABEL: Record<Zone, string> = { faible: "Faible", modere: "Modéré", eleve: "Élevé", critique: "Critique" };
export const STATUS_LABEL: Record<MitigationStatus, string> = { en_place: "En place", en_cours: "En cours", a_faire: "À faire", abandonnee: "Abandonnée" };
export const P_LABEL = ["", "Rare", "Peu probable", "Possible", "Probable", "Très probable"];
export const I_LABEL = ["", "Négligeable", "Mineur", "Modéré", "Majeur", "Critique"];
// The marks of the scales (5 years), shown beside the rating. Fixed words: they follow the default model of risk-var.ts
// (DEFAULT_MODEL), not the assumptions an adult may change (a range of % cannot be read from one probability).
export const P_HINT = ["", "moins de 3 %", "3 à 10 %", "10 à 25 %", "25 à 50 %", "plus de 50 %"];
export const I_HINT = ["", "500 $ à 5 k$, simple désagrément", "5 à 15 k$, absorbable", "15 à 50 k$, plusieurs mois de stress", "50 à 200 k$, change le plan de vie", "200 k$ à 1 M$, ou irréversible"];
export const NATURE_LABEL: Record<RiskNature, string> = { evenement: "Événement", condition: "Condition", prevu: "Coût prévu" };
export const NATURE_HINT: Record<RiskNature, string> = {
  evenement: "peut arriver ; compte dans les dollars",
  condition: "un amplificateur ou une tendance ; reste dans les points et aggrave les risques liés, mais pas dans les dollars",
  prevu: "un coût connu et budgété ; reste dans les points, pas dans les dollars",
};
export const countsInDollars = (r: { nature?: RiskNature | null }) => (r.nature ?? "evenement") === "evenement";

const COUNTED: Record<View, MitigationStatus[]> = { brut: [], actuel: ["en_place"], cible: ["en_place", "en_cours", "a_faire"] };
const CONTAGION_WEIGHT: Record<number, number> = { 1: 0.25, 2: 0.5, 3: 0.75 };

export const zoneOf = (score: number): Zone => (score >= 15 ? "critique" : score >= 10 ? "eleve" : score >= 5 ? "modere" : "faible");
const clamp = (n: number) => Math.min(5, Math.max(1, n));
const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);
export const activeRisks = (d: Pick<RiskData, "risks">) => live(d.risks).filter((r) => !r.archived).sort((a, b) => a.code - b.code);
export const riskCode = (code: number) => `R${code}`;
export const mitigationCode = (code: number) => `M${code}`;

// Groups of the reserve's risks that come together: linked by contagion or aggravation of strength 2 or more
function components(ids: string[], links: LinkIn[]): string[][] {
  const set = new Set(ids), next = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const l of links) {
    if ((l.kind === "contagion" || l.kind === "aggravation") && l.strength >= 2 && set.has(l.risk_a_id) && set.has(l.risk_b_id)) {
      next.get(l.risk_a_id)!.add(l.risk_b_id); next.get(l.risk_b_id)!.add(l.risk_a_id);
    }
  }
  const seen = new Set<string>(), out: string[][] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const group: string[] = [], todo = [id];
    seen.add(id);
    while (todo.length) {
      const x = todo.pop()!;
      group.push(x);
      for (const y of next.get(x)!) if (!seen.has(y)) { seen.add(y); todo.push(y); }
    }
    out.push(group);
  }
  return out;
}

// The levels a view gives each active risk: the gross rating moved by the measures counted in the view (and, if
// `dilute`, a shared reserve kept for one risk of a group that comes together). The score below and the dollars
// (risk-var.ts) both start from here.
export type Base = { risks: RiskIn[]; byId: Map<string, RiskIn>; links: LinkIn[]; base: Map<string, { p: number; i: number }>; reasons: Map<string, string[]> };
export function baseLevels(d: RiskData, view: View, dilute = false, statusOf: (m: MitigationIn) => MitigationStatus = (m) => m.status): Base {
  const risks = activeRisks(d), byId = new Map(risks.map((r) => [r.id, r]));
  const mitigations = new Map(live(d.mitigations).map((m) => [m.id, m]));
  const counted = new Set(COUNTED[view]);
  const effects = live(d.effects).filter((e) => byId.has(e.risk_id) && mitigations.has(e.mitigation_id) && counted.has(statusOf(mitigations.get(e.mitigation_id)!)));
  const links = live(d.links).filter((l) => byId.has(l.risk_a_id) && byId.has(l.risk_b_id));
  const reasons = new Map(risks.map((r) => [r.id, [] as string[]]));

  // b) A shared reserve (a cushion of cash) is spent once when its risks come together: it stays with the heaviest one
  const dropped = new Set<EffectIn>();
  if (dilute) {
    for (const m of mitigations.values()) {
      if (!m.is_reserve) continue;
      const mine = effects.filter((e) => e.mitigation_id === m.id);
      for (const group of components([...new Set(mine.map((e) => e.risk_id))], links)) {
        if (group.length < 2) continue;
        const keeper = group.map((id) => byId.get(id)!).sort((a, b) => b.p_gross * b.i_gross - a.p_gross * a.i_gross || a.code - b.code)[0];
        for (const e of mine) {
          if (e.risk_id !== keeper.id && group.includes(e.risk_id)) {
            dropped.add(e);
            reasons.get(e.risk_id)!.push(`${m.title} réservé au risque ${riskCode(keeper.code)}`);
          }
        }
      }
    }
  }
  const base = new Map(risks.map((r) => {
    const mine = effects.filter((e) => e.risk_id === r.id && !dropped.has(e));
    const p = clamp(r.p_gross + mine.reduce((s, e) => s + e.delta_p, 0)), i = clamp(r.i_gross + mine.reduce((s, e) => s + e.delta_i, 0));
    return [r.id, { p, i }];
  }));
  return { risks, byId, links, base, reasons };
}

// Every active risk in a view, adjusted or not. `statusOf` lets the gain of a measure be tried without changing the data.
export function score(d: RiskData, view: View, adjusted = false, statusOf: (m: MitigationIn) => MitigationStatus = (m) => m.status): Scored[] {
  const { risks, byId, links, base, reasons } = baseLevels(d, view, adjusted, statusOf);

  return risks.map((r) => {
    let { p, i } = base.get(r.id)!;
    const why = reasons.get(r.id)!;
    if (adjusted) {
      // a) Probability spreads from the risks that trigger this one (or share its cause), at most +1, without recursion
      let push = 0;
      const from: number[] = [];
      for (const l of links) {
        if (l.kind !== "contagion" || (l.risk_a_id !== r.id && l.risk_b_id !== r.id)) continue;
        const j = l.risk_a_id === r.id ? l.risk_b_id : l.risk_a_id, gap = base.get(j)!.p - base.get(r.id)!.p;
        if (gap > 0) { push += (CONTAGION_WEIGHT[l.strength] ?? 0) * gap; from.push(byId.get(j)!.code); }
      }
      if (Math.floor(push + 0.25) >= 1 && p < 5) { p += 1; why.unshift(`P +1 par contagion depuis ${from.sort((a, b) => a - b).map(riskCode).join(", ")}`); }
      // c) A risk still high makes another one hit harder (the will not written: death and disability cost more)
      const by = links.filter((l) => l.kind === "aggravation" && l.risk_b_id === r.id)
        .filter((l) => { const a = base.get(l.risk_a_id)!; return a.p * a.i >= 10; }).map((l) => byId.get(l.risk_a_id)!.code).sort((a, b) => a - b);
      if (by.length && i < 5) { i += 1; why.push(`I +1, aggravé par ${by.map(riskCode).join(", ")}`); }
    }
    const s = p * i;
    return { id: r.id, code: r.code, p, i, score: s, zone: zoneOf(s), reasons: why };
  });
}

export const total = (scored: Scored[]) => scored.reduce((s, r) => s + r.score, 0);

// All six: three views, adjusted or not
export type AllScores = Record<`${View}${"" | "_adj"}`, Scored[]>;
export function scoreAll(d: RiskData): AllScores {
  const out = {} as AllScores;
  for (const v of VIEWS) { out[v] = score(d, v, false); out[`${v}_adj`] = score(d, v, true); }
  return out;
}
export const totals = (all: AllScores) => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, total(v)])) as Record<keyof AllScores, number>;

// What a measure would bring: the current exposure if it were in place, minus today's (0 or less; sorts the plan)
export function gain(d: RiskData, mitigationId: string): number {
  const now = total(score(d, "actuel"));
  return total(score(d, "actuel", false, (m) => (m.id === mitigationId ? "en_place" : m.status))) - now;
}

// The wheel: per family and sub-category, how many risks, the exposure, the heaviest score
export type Taxon = { id: string; family_id?: string; deleted_at?: string | null; archived?: boolean };
export function byTaxon(scored: Scored[], risks: RiskIn[], subcategories: Taxon[]) {
  const sub = new Map(subcategories.map((s) => [s.id, s])), riskById = new Map(risks.map((r) => [r.id, r]));
  const acc = new Map<string, { count: number; exposure: number; max: number }>();
  const add = (key: string, s: number) => { const a = acc.get(key) ?? { count: 0, exposure: 0, max: 0 }; a.count++; a.exposure += s; a.max = Math.max(a.max, s); acc.set(key, a); };
  for (const s of scored) {
    const r = riskById.get(s.id), sc = r?.subcategory_id ? sub.get(r.subcategory_id) : undefined;
    if (!sc) continue;
    add(sc.id, s.score);
    if (sc.family_id) add(sc.family_id, s.score);
  }
  return (id: string) => acc.get(id) ?? { count: 0, exposure: 0, max: 0 };
}

// Scenarios: risks that go off together, their combined score
export function scenarioScore(scored: Scored[], riskIds: string[]): number {
  const ids = new Set(riskIds);
  return scored.filter((s) => ids.has(s.id)).reduce((t, s) => t + s.score, 0);
}

// What a push may say about the plan: nothing more (no amount, no risk, no sensitive word); the rest is in the app
export const RISK_NOTICES = {
  title: "Plan des risques",
  dueSoon: "Une mesure du plan des risques arrive à échéance dans une semaine.",
  dueToday: "Une mesure du plan des risques arrive à échéance aujourd'hui.",
  reviewTitle: "Revue des risques",
  review: "C'est le moment de la revue trimestrielle du plan des risques.",
};
export const SENSITIVE_WORDS = ["testament", "invalidit", "décès", "deces", "mort", "maladie", "hypoth", "dette", "faillite", "cancer", "assurance", "$"];
// The first Sunday of January, April, July or October: time for the quarterly review
export function quarterlyReviewDay(day: string): boolean {
  const [, m, d] = day.split("-").map(Number);
  return [1, 4, 7, 10].includes(m) && d <= 7 && new Date(day + "T12:00:00Z").getUTCDay() === 0;
}
