// The risks in dollars on the screens (docs/RISKS.md, « En dollars »): the banner of the overview, the loss exceedance
// curve, who weighs in the hard times, the dollars of one risk, its own loss range, and the model's assumptions.
// The numbers come from the worker (lib/risk-dollars.ts); points stay for the matrix and the wheel.
import { useMemo, useRef, useState } from "react";
import { type View, I_LABEL, VIEW_LABEL, riskCode } from "@shared/risks.ts";
import { type RiskModel as Assumptions, DEFAULT_MODEL, DOLLARS_NOTE, modelFrom, money, pct } from "@shared/risk-var.ts";
import { Field, Sheet, toast } from "./ui";
import { MARKS, type DollarReport, useDollars, useRiskAssumptions } from "../lib/risk-dollars";
import { type RiskModel, Kpi, setRiskPrefs } from "../lib/risks";
import { store } from "../lib/store";
import type { Risk } from "../lib/types";

const VIEWS: View[] = ["brut", "actuel", "cible"];

// Every screen that shows dollars: the household's assumptions and the report (null the first time, a few hundred ms)
export function useRiskDollars(m: RiskModel) {
  const model = useRiskAssumptions();
  return { model, ...useDollars(m.data, model) };
}

export const DollarNote = () => <p className="tiny muted dollar-note">{DOLLARS_NOTE}</p>;
const Waiting = () => <div className="card small muted" aria-busy>Calcul des montants…</div>;

// ---------- The banner: expected loss, VaR, CVaR, P(> 250 k$) for the view, and Brut → Actuel → Cible ----------
export function DollarBanner({ m, report, model, busy, onHypotheses }: { m: RiskModel; report: DollarReport | null; model: Assumptions; busy: boolean; onHypotheses: () => void }) {
  if (!report) return <Waiting />;
  const v = m.prefs.view, flat = m.prefs.flat, r = report.views[v], s = flat ? r.flat : r;
  const path = (k: "el" | "cvar95") => VIEWS.map((x) => money(flat ? report.views[x].flat[k] : report.views[x][k])).join(" → ");
  return (
    <div className={`card col dollar-banner ${busy ? "stale" : ""}`} style={{ gap: 12, alignItems: "stretch" }}>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <span className="label grow" style={{ margin: 0 }}>En dollars · vue {VIEW_LABEL[v].toLowerCase()} · sur 5 ans</span>
        <label className="row small" style={{ gap: 8, fontWeight: 700 }}>
          <input type="checkbox" role="switch" className="toggle" checked={flat} onChange={(e) => setRiskPrefs({ flat: e.target.checked })} />
          Sans corrélation
        </label>
      </div>
      <div className="kpis">
        <Kpi label="Perte attendue" value={money(s.el)} hint={`${money(s.el / 5)} par an`} />
        <Kpi label="VaR 95" value={money(s.var95)} hint="95 % des cas en dessous" />
        <Kpi label="CVaR 95" value={money(s.cvar95)} hint="moyenne des 5 % pires cas" />
        <Kpi label={`Plus de ${money(model.threshold)}`} value={pct(s.pOver)} hint="probabilité sur 5 ans" />
      </div>
      {flat && <p className="small" style={{ margin: 0 }}>Prime de corrélation : la CVaR 95 passe de {money(r.flat.cvar95)} à {money(r.cvar95)} quand les risques arrivent ensemble ({r.cvar95 >= r.flat.cvar95 ? "+" : "−"}{money(Math.abs(r.cvar95 - r.flat.cvar95))}).</p>}
      <div className="dollar-path small">
        <span><span className="muted">Brut → Actuel → Cible · perte attendue</span> <b>{path("el")}</b></span>
        <span><span className="muted">CVaR 95</span> <b>{path("cvar95")}</b></span>
      </div>
      <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
        <DollarNote />
        <button type="button" className="btn small" style={{ flex: "none" }} onClick={onHypotheses}>Hypothèses</button>
      </div>
    </div>
  );
}

// ---------- The loss exceedance curve: P(loss over 5 years > x), one line per view, x on a log scale ----------
const DASH: Record<View, string | undefined> = { brut: "7 5", actuel: undefined, cible: "2 4" };
export function ExceedanceCurve({ report, view }: { report: DollarReport | null; view: View }) {
  const svg = useRef<SVGSVGElement>(null), [hover, setHover] = useState<number | null>(null);
  if (!report) return <Waiting />;
  const W = 360, H = 220, L = 38, R = 12, T = 12, B = 30, x0 = 2e4, x1 = 5e6;
  const X = (x: number) => L + (Math.log(x / x0) / Math.log(x1 / x0)) * (W - L - R), Y = (p: number) => T + (1 - p) * (H - T - B);
  const fromX = (px: number) => x0 * Math.pow(x1 / x0, Math.min(1, Math.max(0, (px - L) / (W - L - R))));
  const at = (v: View, x: number) => { const c = report.views[v].curve; let k = 0; while (k < c.length - 1 && c[k + 1][0] <= x) k++; return c[k][1]; };
  const move = (e: React.PointerEvent) => {
    const b = svg.current!.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W;
    setHover(px >= L && px <= W - R ? fromX(px) : null);
  };
  return (
    <div className="card col" style={{ gap: 8, alignItems: "stretch" }}>
      <span className="label" style={{ margin: 0 }}>Probabilité de perdre plus de… sur 5 ans</span>
      <div className="curve-legend small" aria-hidden>
        {VIEWS.map((v) => <span key={v} className={v === view ? "on" : ""}><svg width="26" height="8"><line x1="1" y1="4" x2="25" y2="4" strokeDasharray={DASH[v]} /></svg>{VIEW_LABEL[v]}</span>)}
      </div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="exceedance" role="img" onPointerMove={move} onPointerLeave={() => setHover(null)}
        aria-label={`Courbe de dépassement des pertes, vue ${VIEW_LABEL[view].toLowerCase()} : ${MARKS.map((x, k) => `${pct(report.views[view].marks[k])} de dépasser ${money(x)}`).join(", ")}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((p) => <g key={p}><line className="grid" x1={L} x2={W - R} y1={Y(p)} y2={Y(p)} /><text className="axis" x={L - 6} y={Y(p) + 3} textAnchor="end">{p * 100} %</text></g>)}
        {MARKS.map((x) => <g key={x}><line className="mark" x1={X(x)} x2={X(x)} y1={T} y2={H - B} /><text className="axis" x={X(x)} y={H - B + 14} textAnchor="middle">{money(x)}</text></g>)}
        {VIEWS.filter((v) => v !== view).concat(view).map((v) => (
          <polyline key={v} className={`line ${v === view ? "on" : ""}`} strokeDasharray={DASH[v]} points={report.views[v].curve.map(([x, p]) => `${X(x).toFixed(1)},${Y(p).toFixed(1)}`).join(" ")} />
        ))}
        {hover != null && <g className="hover">
          <line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} />
          {VIEWS.map((v) => <circle key={v} cx={X(hover)} cy={Y(at(v, hover))} r={4} className={v === view ? "on" : ""} />)}
        </g>}
      </svg>
      {hover != null
        ? <p className="small" style={{ margin: 0 }} aria-live="polite">Plus de <b>{money(hover)}</b> : {VIEWS.map((v) => `${VIEW_LABEL[v]} ${pct(at(v, hover))}`).join(" · ")}</p>
        : <table className="curve-table small">
            <thead><tr><th>Plus de</th>{MARKS.map((x) => <th key={x}>{money(x)}</th>)}</tr></thead>
            <tbody>{VIEWS.map((v) => <tr key={v} className={v === view ? "on" : ""}><th>{VIEW_LABEL[v]}</th>{report.views[v].marks.map((p, k) => <td key={k}>{pct(p)}</td>)}</tr>)}</tbody>
          </table>}
    </div>
  );
}

// ---------- Who weighs in the hard times: the 8 largest shares of the CVaR 95 ----------
export function TailBars({ m, report, view, onOpen }: { m: RiskModel; report: DollarReport | null; view: View; onOpen: (code: number) => void }) {
  if (!report) return <Waiting />;
  const r = report.views[view], top = r.shares.filter((x) => x.value >= 500).slice(0, 8), max = top[0]?.value || 1;
  return (
    <div className="card flush list tail-bars">
      <div className="head"><span className="label">Qui pèse dans les coups durs</span></div>
      {!top.length && <div className="small muted">Aucun risque ne pèse encore.</div>}
      {top.map((x) => { const risk = m.riskById.get(x.id); return (
        <button key={x.id} type="button" onClick={() => onOpen(x.code)} title={`${riskCode(x.code)} · ${risk?.title ?? ""} : ${money(x.value)} de la CVaR 95`}>
          <span className="grow col" style={{ gap: 4 }}>
            <span className="row" style={{ gap: 8 }}><span className="grow small"><b>{riskCode(x.code)}</b> · {risk?.title}</span><b className="small num">{money(x.value)}</b></span>
            <span className="tail-bar"><span style={{ width: `${Math.max(2, (x.value / max) * 100)}%` }} /></span>
          </span>
        </button>); })}
      <div className="tiny muted" style={{ padding: "8px 14px" }}>La part de chaque risque dans la CVaR 95 ({money(r.cvar95)}) : sa perte moyenne dans les 5 % pires cas.</div>
    </div>
  );
}

// ---------- One risk in dollars (its sheet) ----------
export function RiskDollarsCard({ m, risk }: { m: RiskModel; risk: Risk & { code: number } }) {
  const { report, model } = useRiskDollars(m), view = m.prefs.view;
  const lv = report?.views[view].levels.find((l) => l.id === risk.id), share = report?.views[view].shares.find((x) => x.id === risk.id)?.value ?? 0;
  const [lo, setLo] = useState(risk.loss_low != null ? String(risk.loss_low) : ""), [hi, setHi] = useState(risk.loss_high != null ? String(risk.loss_high) : "");
  const num = (s: string) => (s.trim() ? Number(s.replace(/[\s$]/g, "").replace(",", ".")) : null);
  const save = () => {
    const a = num(lo), b = num(hi);
    if (a == null && b == null) { if (risk.loss_low != null) { store.put("risks", { ...risk, loss_low: null, loss_high: null }); toast("Montant : échelle d'impact"); } return; }
    if (a == null || b == null || !(a > 0) || !(b > a)) return toast("Donne un bas et un haut, le bas plus petit que le haut");
    if (a !== risk.loss_low || b !== risk.loss_high) { store.put("risks", { ...risk, loss_low: a, loss_high: b }); toast("Montant enregistré"); }
  };
  const band = model.bands[risk.i_gross - 1];
  return (
    <div className="card col" style={{ gap: 10, alignItems: "stretch" }}>
      <span className="label" style={{ margin: 0 }}>En dollars · vue {VIEW_LABEL[view].toLowerCase()}</span>
      {!report ? <span className="small muted">Calcul…</span> : !lv ? <span className="small muted">Archivé : hors du calcul.</span> : (
        <div className="kpis">
          <Kpi label="Probabilité sur 5 ans" value={pct(lv.prob)} />
          <Kpi label="Si ça arrive" value={`${money(lv.lo)} à ${money(lv.hi)}`} hint={lv.k > 1 ? `aggravé ×${lv.k}` : undefined} />
          <Kpi label="Perte attendue" value={money(lv.el)} hint="sur 5 ans" />
          <Kpi label="Part de la CVaR 95" value={money(share)} />
        </div>
      )}
      <details>
        <summary className="small" style={{ fontWeight: 700 }}>Montant si ça arrive</summary>
        <div className="col" style={{ gap: 8, marginTop: 8, alignItems: "stretch" }}>
          <div className="row" style={{ gap: 8 }}>
            <Field label="Bas ($)"><input className="input" inputMode="numeric" value={lo} onChange={(e) => setLo(e.target.value)} onBlur={save} placeholder={String(band[0])} /></Field>
            <Field label="Haut ($)"><input className="input" inputMode="numeric" value={hi} onChange={(e) => setHi(e.target.value)} onBlur={save} placeholder={String(band[1])} /></Field>
          </div>
          <span className="tiny muted">Laisse vide pour utiliser l'échelle d'impact ({I_LABEL[risk.i_gross].toLowerCase()} : {money(band[0])} à {money(band[1])}).
            Le bas et le haut encadrent 90 % des cas, au niveau d'impact brut ; une mesure qui baisse l'impact les réduit d'autant.</span>
        </div>
      </details>
    </div>
  );
}

// ---------- The model's assumptions (adults; settings.risk_model) ----------
export function AssumptionsSheet({ onClose }: { onClose: () => void }) {
  const current = useRiskAssumptions();
  const [f, setF] = useState(() => ({
    p5: current.p5.map((x) => String(Math.round(x * 1000) / 10)), lo: current.bands.map((b) => String(b[0])), hi: current.bands.map((b) => String(b[1])),
    aggravation: String(current.aggravation), rho: String(current.rho), rhoCover: String(current.rhoCover), draws: String(current.draws), seed: String(current.seed), threshold: String(current.threshold),
  }));
  const n = (s: string) => Number(s.replace(",", "."));
  const next = useMemo(() => modelFrom({
    p5: f.p5.map((x) => n(x) / 100), bands: f.lo.map((x, k) => [n(x), n(f.hi[k])]), aggravation: n(f.aggravation), rho: n(f.rho), rhoCover: n(f.rhoCover),
    draws: n(f.draws), seed: n(f.seed), threshold: n(f.threshold),
  }), [f]);
  const set = (k: keyof typeof f, i?: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((o) => ({ ...o, [k]: i == null ? e.target.value : (o[k] as string[]).map((x, j) => (j === i ? e.target.value : x)) }));
  const save = (v: Assumptions) => { store.put("settings", { id: "risk_model", value: v as never }); toast("Hypothèses enregistrées"); onClose(); };
  const refused = (["aggravation", "rho", "rhoCover", "draws", "seed", "threshold"] as const).filter((k) => next[k] !== n(f[k]));
  return (
    <Sheet title="Hypothèses du modèle" onClose={onClose} footer={<>
      <button className="btn" onClick={() => save(DEFAULT_MODEL)}>Valeurs par défaut</button>
      <button className="btn primary" onClick={() => save(next)}>Enregistrer</button></>}>
      <p className="small muted" style={{ margin: 0 }}>Chaque risque arrive avec la probabilité de sa cote P, puis coûte un montant tiré dans la fourchette de sa cote I
        (90 % des cas entre le bas et le haut). Les liens entre risques les font arriver ensemble. Une valeur hors des bornes garde sa valeur par défaut.</p>
      <div className="card col" style={{ gap: 8, alignItems: "stretch" }}>
        <span className="label" style={{ margin: 0 }}>Probabilité sur 5 ans, par cote P (%)</span>
        <div className="row" style={{ gap: 6 }}>{f.p5.map((x, k) => <Field key={k} label={`P${k + 1}`}><input className="input" inputMode="decimal" value={x} onChange={set("p5", k)} /></Field>)}</div>
      </div>
      <div className="card col" style={{ gap: 8, alignItems: "stretch" }}>
        <span className="label" style={{ margin: 0 }}>Montant si ça arrive, par cote I ($)</span>
        {f.lo.map((x, k) => (
          <div key={k} className="row" style={{ gap: 8, alignItems: "center" }}>
            <span className="small" style={{ width: 28 }}><b>I{k + 1}</b></span>
            <input className="input grow" inputMode="numeric" value={x} onChange={set("lo", k)} aria-label={`I${k + 1}, bas`} />
            <span className="muted">à</span>
            <input className="input grow" inputMode="numeric" value={f.hi[k]} onChange={set("hi", k)} aria-label={`I${k + 1}, haut`} />
          </div>
        ))}
      </div>
      <div className="card col" style={{ gap: 8, alignItems: "stretch" }}>
        <span className="label" style={{ margin: 0 }}>Liens et calcul</span>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Field label="Aggravation (×)"><input className="input" inputMode="decimal" value={f.aggravation} onChange={set("aggravation")} /></Field>
          <Field label="ρ par cran de force"><input className="input" inputMode="decimal" value={f.rho} onChange={set("rho")} /></Field>
          <Field label="ρ de couverture"><input className="input" inputMode="decimal" value={f.rhoCover} onChange={set("rhoCover")} /></Field>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Field label="Tirages"><input className="input" inputMode="numeric" value={f.draws} onChange={set("draws")} /></Field>
          <Field label="Graine"><input className="input" inputMode="numeric" value={f.seed} onChange={set("seed")} /></Field>
          <Field label="Seuil ($)"><input className="input" inputMode="numeric" value={f.threshold} onChange={set("threshold")} /></Field>
        </div>
        {refused.length > 0 && <span className="tiny" style={{ color: "var(--warn)" }}>Hors bornes, gardé par défaut : {refused.join(", ")}.</span>}
        <span className="tiny muted">Aggravation : le montant d'un risque est multiplié quand un risque qui l'aggrave a un score de 10 ou plus. ρ : corrélation par cran de force
          d'une contagion ou d'une aggravation (0 à 0,33). Plus de tirages : plus stable, plus lent.</span>
      </div>
      <DollarNote />
    </Sheet>
  );
}
