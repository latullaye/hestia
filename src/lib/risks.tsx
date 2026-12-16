// The family's risks in the app: the tables as the engine wants them (@shared/risks.ts), the view chosen (Brut, Actuel,
// Cible, adjusted or not, families shown), kept on this phone, and the small pieces every risk screen uses.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  type RiskData, type Scored, type View, I_LABEL, NATURE_LABEL, P_LABEL, VIEW_LABEL, ZONE_LABEL, activeRisks, riskCode, score, total, zoneOf,
} from "@shared/risks.ts";
import { money } from "@shared/risk-var.ts";
import { type Change, Segmented, confirmDialog } from "../components/ui";
import { store } from "./store";
import { useTable } from "./hooks";
import type { Risk, RiskFamily, RiskSubcategory } from "./types";

export type WheelMeasure = "points" | "cvar" | "el";
export type RiskPrefs = { view: View; adjusted: boolean; families: string[]; flat: boolean; center: WheelMeasure; size: "egal" | WheelMeasure };
const KEY = "hestia:risks:view";
const DEFAULTS: RiskPrefs = { view: "actuel", adjusted: false, families: [], flat: false, center: "points", size: "egal" };
const read = (): RiskPrefs => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEFAULTS; } };
const listeners = new Set<() => void>();
let prefs = read();
export function setRiskPrefs(p: Partial<RiskPrefs>) {
  prefs = { ...prefs, ...p };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  listeners.forEach((f) => f());
}
export function useRiskPrefs(): RiskPrefs {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  return prefs;
}

// Everything a risk screen needs, computed once per change of the tables or of the view
export function useRiskModel() {
  const families = useTable("risk_families"), subs = useTable("risk_subcategories"), risks = useTable("risks"), mitigations = useTable("risk_mitigations");
  const effects = useTable("risk_mitigation_effects"), links = useTable("risk_links"), scenarios = useTable("risk_scenarios"), scenarioMembers = useTable("risk_scenario_members");
  const reviews = useTable("risk_reviews"), kit = useTable("preparedness_items");
  const p = useRiskPrefs();
  return useMemo(() => {
    const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);
    const data: RiskData = {
      risks: live(risks).filter((r) => r.code != null).map((r) => ({ ...r, code: r.code! })),
      mitigations: live(mitigations).filter((m) => m.code != null).map((m) => ({ ...m, code: m.code! })),
      effects: live(effects), links: live(links),
    };
    const fams = live(families).filter((f) => !f.archived).sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
    const subcats = live(subs).filter((s) => !s.archived).sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
    const subById = new Map(live(subs).map((s) => [s.id, s])), famById = new Map(live(families).map((f) => [f.id, f]));
    const riskById = new Map(data.risks.map((r) => [r.id, r as unknown as Risk & { code: number }]));
    const familyOf = (r: { subcategory_id: string }) => famById.get(subById.get(r.subcategory_id)?.family_id ?? "");
    const shown = (r: { subcategory_id?: string }) => !p.families.length || p.families.includes(familyOf(r as Risk)?.id ?? "");
    const scored = score(data, p.view, p.adjusted);
    const reference = p.adjusted ? score(data, p.view, false) : p.view === "brut" ? scored : score(data, "brut", false);
    const byId = new Map(scored.map((s) => [s.id, s])), refById = new Map(reference.map((s) => [s.id, s]));
    return {
      prefs: p, data, families: fams, subcategories: subcats, subById, famById, riskById, familyOf, shown,
      scored, byId, refById, exposure: total(scored.filter((s) => shown(riskById.get(s.id)!))),
      active: activeRisks(data).map((r) => riskById.get(r.id)!),
      scenarios: live(scenarios).sort((a, b) => a.sort_order - b.sort_order), scenarioMembers: live(scenarioMembers),
      reviews: live(reviews).sort((a, b) => a.reviewed_on.localeCompare(b.reviewed_on)), kit: live(kit),
      mitigationRows: live(mitigations), effectRows: live(effects), linkRows: live(links),
    };
  }, [families, subs, risks, mitigations, effects, links, scenarios, scenarioMembers, reviews, kit, p]);
}
export type RiskModel = ReturnType<typeof useRiskModel>;

// The sub-screens, each with its own address (to keep as a bookmark)
export const RISK_TABS = [
  { to: "/risques", label: "Vue d'ensemble" }, { to: "/risques/matrice", label: "Matrice" }, { to: "/risques/roue", label: "Roue" },
  { to: "/risques/plan", label: "Plan" }, { to: "/risques/correlations", label: "Corrélations" }, { to: "/risques/registre", label: "Registre" },
  { to: "/risques/trousse", label: "Trousse" },
];
export function RiskTabs() {
  const { pathname } = useLocation();
  return (
    <nav className="risk-tabs" aria-label="Écrans des risques">
      {RISK_TABS.map((t) => <Link key={t.to} to={t.to} className={pathname === t.to ? "on" : ""} aria-current={pathname === t.to ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

// View, adjustment, families: at the top of every screen (sticky on a phone)
export function RiskControls({ m, families = true }: { m: RiskModel; families?: boolean }) {
  const p = m.prefs;
  return (
    <div className="risk-controls">
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 220px" }}>
          <Segmented value={p.view} onChange={(v) => setRiskPrefs({ view: v })} options={(["brut", "actuel", "cible"] as View[]).map((v) => ({ value: v, label: VIEW_LABEL[v] }))} />
        </div>
        <label className="row small" style={{ gap: 8, fontWeight: 700 }}>
          <input type="checkbox" role="switch" className="toggle" checked={p.adjusted} onChange={(e) => setRiskPrefs({ adjusted: e.target.checked })} />
          Ajuster pour les corrélations
        </label>
      </div>
      {families && (
        <div className="chips risk-families" role="group" aria-label="Familles">
          {m.families.map((f) => {
            const on = p.families.includes(f.id);
            return <button key={f.id} type="button" className={`chip small ${on ? "on" : ""}`} aria-pressed={on}
              onClick={() => setRiskPrefs({ families: on ? p.families.filter((x) => x !== f.id) : [...p.families, f.id] })}>{f.short_title || f.title}</button>;
          })}
          {p.families.length > 0 && <button type="button" className="chip small" onClick={() => setRiskPrefs({ families: [] })}>Toutes</button>}
        </div>
      )}
    </div>
  );
}

export function ZoneBadge({ s }: { s: Pick<Scored, "score" | "zone"> }) {
  return <span className={`zone-badge z-${s.zone}`}>{s.score} · {ZONE_LABEL[s.zone]}</span>;
}
// A numbered token (matrix, wheel, lists): the score is always written, the colour only repeats it
// A condition (it aggravates others, no dollars of its own) wears a small diamond
export function RiskToken({ s, title, moved, onClick, small, condition }: { s: Scored; title: string; moved?: boolean; onClick?: () => void; small?: boolean; condition?: boolean }) {
  const props = { className: `risk-token z-${s.zone} ${moved ? "moved" : ""} ${small ? "sm" : ""} ${condition ? "cond" : ""}`, title: `${riskCode(s.code)} · ${title} · ${s.score}${condition ? " · condition" : ""}` };
  // Inside a row that is itself a button, the token is only a picture of the risk
  if (!onClick) return <span {...props} aria-hidden>{s.code}</span>;
  return <button type="button" {...props} onClick={onClick} aria-label={`${riskCode(s.code)}, ${title}, score ${s.score}`}>{s.code}</button>;
}
export function RiskScores({ m, id }: { m: RiskModel; id: string }) {
  const all = (["brut", "actuel", "cible"] as View[]).map((v) => ({ v, s: score(m.data, v, false).find((x) => x.id === id) }));
  const adj = score(m.data, m.prefs.view, true).find((x) => x.id === id);
  return (
    <div className="risk-path" aria-label="Scores">
      {all.map(({ v, s }, i) => s && <span key={v} className="row" style={{ gap: 6 }}>{i > 0 && <span className="muted">→</span>}<span className="tiny muted">{VIEW_LABEL[v]}</span><ZoneBadge s={s} /></span>)}
      {adj && adj.reasons.length > 0 && <span className="row" style={{ gap: 6 }}><span className="muted">→</span><span className="tiny muted">Ajusté ({VIEW_LABEL[m.prefs.view].toLowerCase()})</span><ZoneBadge s={adj} /></span>}
    </div>
  );
}

// The risk sheet opens over any risk screen: ?r=16 in the address
export function useOpenRisk(): [number | null, (code: number | null) => void] {
  const [params, setParams] = useSearchParams();
  const code = params.get("r") ? Number(params.get("r")) : null;
  return [code, (c) => { const next = new URLSearchParams(params); if (c == null) next.delete("r"); else next.set("r", String(c)); setParams(next, { replace: c == null }); }];
}

export function Kpi({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return <div className="kpi"><span className="small muted">{label}</span><b>{value}</b>{hint && <span className="tiny muted">{hint}</span>}</div>;
}
export const familyLabel = (f: RiskFamily | undefined) => f?.short_title || f?.title || "?";
export const subLabel = (s: RiskSubcategory | undefined) => s?.short_title || s?.title || "?";

// ---------- A change to a risk, asked before it is saved ----------
// What the patch changes, as « was → becomes », in the words of the screen
export function riskChanges(m: RiskModel, risk: Risk, patch: Partial<Risk>): Change[] {
  const next = { ...risk, ...patch }, out: Change[] = [];
  const text = (v: string | null | undefined) => (!v?.trim() ? "(vide)" : v.length > 90 ? `${v.slice(0, 88).trim()}…` : v.trim());
  const sub = (id: string) => { const x = m.subById.get(id); return `${familyLabel(m.famById.get(x?.family_id ?? ""))} › ${x?.title ?? "?"}`; };
  const rated = (n: number) => `${n} · ${ZONE_LABEL[zoneOf(n)]}`;
  const range = (r: Risk) => (r.loss_low != null && r.loss_high != null ? `${money(r.loss_low)} à ${money(r.loss_high)}` : "échelle d'impact");
  if (next.title !== risk.title) out.push({ label: "Titre", from: risk.title, to: next.title });
  if (next.subcategory_id !== risk.subcategory_id) out.push({ label: "Sous-catégorie", from: sub(risk.subcategory_id), to: sub(next.subcategory_id) });
  if (next.p_gross !== risk.p_gross) out.push({ label: "Probabilité brute (5 ans)", from: `${risk.p_gross} · ${P_LABEL[risk.p_gross]}`, to: `${next.p_gross} · ${P_LABEL[next.p_gross]}` });
  if (next.i_gross !== risk.i_gross) out.push({ label: "Impact brut", from: `${risk.i_gross} · ${I_LABEL[risk.i_gross]}`, to: `${next.i_gross} · ${I_LABEL[next.i_gross]}` });
  if (next.p_gross * next.i_gross !== risk.p_gross * risk.i_gross) out.push({ label: "Score brut", from: rated(risk.p_gross * risk.i_gross), to: rated(next.p_gross * next.i_gross) });
  if ((next.description ?? "") !== (risk.description ?? "")) out.push({ label: "Description", from: text(risk.description), to: text(next.description) });
  if ((next.open_questions ?? "") !== (risk.open_questions ?? "")) out.push({ label: "À préciser", from: text(risk.open_questions), to: text(next.open_questions) });
  if (range(next) !== range(risk)) out.push({ label: "Montant si ça arrive", from: range(risk), to: range(next) });
  const nat = (r: Risk) => NATURE_LABEL[r.nature ?? "evenement"];
  if (nat(next) !== nat(risk)) out.push({ label: "Nature", from: nat(risk), to: nat(next) });
  const own = (r: Risk) => (r.p_override != null ? `${String(Math.round(Number(r.p_override) * 1000) / 10).replace(".", ",")} % sur 5 ans` : "selon la cote P");
  if (own(next) !== own(risk)) out.push({ label: "Probabilité propre", from: own(risk), to: own(next) });
  return out;
}
// Asks, then saves; false when the person said no (the screen puts its field back)
export async function saveRisk(m: RiskModel, risk: Risk & { code: number }, patch: Partial<Risk>): Promise<boolean> {
  const changes = riskChanges(m, risk, patch);
  if (!changes.length) return true;
  if (!(await confirmDialog({ title: `Modifier ${riskCode(risk.code)} ?`, changes }))) return false;
  store.put("risks", { ...risk, ...patch });
  return true;
}
