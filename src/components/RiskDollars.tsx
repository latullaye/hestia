// The risks in dollars on the screens (docs/RISKS.md, « En dollars »): the banner of the overview, the loss exceedance
// curve, who weighs in the hard times, the dollars of one risk, its own loss range, and the model's assumptions.
// The numbers come from the worker (lib/risk-dollars.ts); points stay for the matrix and the wheel.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { type View, I_LABEL, P_LABEL, VIEW_LABEL, mitigationCode, riskCode } from "@shared/risks.ts";
import { type RiskModel as Assumptions, DEFAULT_MODEL, DOLLARS_NOTE, modelFrom, money, pct } from "@shared/risk-var.ts";
import { Field, Sheet, toast } from "./ui";
import { CircleHelp } from "lucide-react";
import { MARKS, type DollarReport, useDollars, useRiskAssumptions } from "../lib/risk-dollars";
import { type RiskModel, Kpi, saveRisk, setRiskPrefs } from "../lib/risks";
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

// ---------- The banner: expected loss, VaR, CVaR, P(> threshold) for the view, and Brut → Actuel → Cible ----------
export function DollarBanner({ m, report, model, busy, onHypotheses }: { m: RiskModel; report: DollarReport | null; model: Assumptions; busy: boolean; onHypotheses: () => void }) {
  if (!report) return <Waiting />;
  const v = m.prefs.view, flat = m.prefs.flat, r = report.views[v], s = flat ? r.flat : r;
  // An amount never breaks across two lines (« 177 k$ »); the arrows may
  const path = (k: "el" | "cvar95") => VIEWS.map((x, n) => <span key={x}>{n > 0 && " → "}<span style={{ whiteSpace: "nowrap" }}>{money(flat ? report.views[x].flat[k] : report.views[x][k])}</span></span>);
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
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <GlossaryButton m={m} />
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
  const W = 360, H = 220, L = 38, R = 12, T = 12, B = 30, x0 = 1e4, x1 = 2e6;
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

// ---------- What the numbers mean: each word, one example, and the family's own figure in the view chosen ----------
// The examples use round, made-up amounts; « Chez vous » reads the current report, so the sentence matches the screen.
type Term = { id: string; name: string; what: ReactNode; example: string; here?: string | null };
export function DollarGlossary({ m, onClose }: { m: RiskModel; onClose: () => void }) {
  const { report, model } = useRiskDollars(m), v = m.prefs.view, r = report?.views[v], th = money(model.threshold);
  const top = r?.shares.length ? [...r.shares].sort((a, b) => b.value - a.value)[0] : null, topRisk = top ? m.riskById.get(top.id) : null;
  const gain = report?.gains.length ? [...report.gains].sort((a, b) => b.cvar - a.cvar)[0] : null, gainX = gain ? m.mitigationRows.find((x) => x.id === gain.id) : null;
  const view = `vue « ${VIEW_LABEL[v]} »`;
  const named = (n: string) => m.active.filter((x) => (x.nature ?? "evenement") === n).sort((a, b) => a.code - b.code).map((x) => `${riskCode(x.code)} · ${x.title}`);
  const conds = named("condition"), planned = named("prevu");
  const terms: Term[] = [
    { id: "el", name: "Perte attendue", what: "La moyenne de ce que les risques coûteraient sur 5 ans, chaque perte pesée par sa probabilité. C'est le coût « normal » du risque, celui qu'une assurance juste ferait payer.",
      example: "Un dégât d'eau a 12 % de chances d'arriver d'ici 5 ans et coûterait environ 20 000 $ : sa perte attendue est 12 % × 20 000 $ = 2 400 $.",
      here: r && `En ${view}, la perte attendue de la famille est de ${money(r.el)} sur 5 ans, environ ${money(r.el / 5)} par an. Certaines années ne coûtent rien, d'autres beaucoup plus : c'est la moyenne.` },
    { id: "var", name: "VaR 95 (valeur à risque)", what: "Le montant que la perte sur 5 ans ne dépasse pas dans 95 % des cas. Il reste 1 chance sur 20 de faire pire, et la VaR ne dit pas de combien.",
      example: "Une VaR 95 de 300 k$ veut dire : sur 20 avenirs possibles, 19 coûtent moins de 300 k$ ; le vingtième coûte plus.",
      here: r && `En ${view} : dans 19 avenirs sur 20, la famille perd moins de ${money(r.var95)} en 5 ans.` },
    { id: "cvar", name: "CVaR 95 (perte moyenne des pires cas)", what: "La moyenne des pertes dans les 5 % pires cas, ceux qui dépassent la VaR. Elle répond à « si ça tourne mal, combien en moyenne ? ». C'est elle qui classe le plan et qui compte le plus.",
      example: "VaR 95 de 300 k$, CVaR 95 de 450 k$ : dans le pire avenir sur 20, la perte est en moyenne de 450 k$.",
      here: r && `En ${view} : quand les 5 années tournent mal (1 fois sur 20), la famille perd en moyenne ${money(r.cvar95)}.` },
    { id: "share", name: "Part de la CVaR", what: "Ce qu'un risque coûte en moyenne dans ces 5 % pires cas. Les parts de tous les risques s'additionnent pour donner la CVaR 95 : elles disent qui fait les mauvais jours.",
      example: "Une part de 150 k$ dans une CVaR de 1 M$ : ce risque fait 15 % des pires scénarios.",
      here: r && top && topRisk && `Le plus lourd en ${view} : ${riskCode(top.code)} · ${topRisk.title}, ${money(top.value)}, soit ${Math.round((top.value / (r.cvar95 || 1)) * 100)} % de la CVaR 95.` },
    { id: "gain", name: "Gain d'une mesure", what: "De combien la CVaR 95 et la perte attendue baisseraient si la mesure était en place, tout le reste égal. Le plan est trié par le gain sur la CVaR.",
      example: "« Gain CVaR −80 k$, perte attendue −20 k$ » : avec cette mesure en place, les pires cas coûtent 80 k$ de moins en moyenne et le coût moyen baisse de 20 k$.",
      here: gain && gainX && gain.cvar > 0 ? `La mesure qui rapporte le plus : ${mitigationCode(gainX.code ?? 0)} · ${gainX.title}, CVaR −${money(gain.cvar)}, perte attendue −${money(gain.el)}.` : null },
    { id: "over", name: `Plus de ${th}`, what: "La probabilité que la perte totale sur 5 ans dépasse ce seuil. Le seuil se change dans les Hypothèses.",
      example: "12 % : environ 1 chance sur 8 de perdre plus que le seuil en 5 ans.",
      here: r && `En ${view} : ${pct(r.pOver)} de chances de perdre plus de ${th} d'ici 5 ans.` },
    { id: "curve", name: "La courbe « Probabilité de perdre plus de… »", what: "Pour chaque montant, la chance de perdre davantage en 5 ans. Une ligne par vue ; plus elle est basse, mieux c'est. L'écart entre Brut et Actuel, c'est ce que les mesures en place protègent déjà.",
      example: "Au point 500 k$, la ligne Actuel est à 20 % : 1 chance sur 5 de perdre plus de 500 k$ en 5 ans." },
    { id: "corr", name: "Corrélation (et « Sans corrélation »)", what: "Des malheurs qui arrivent ensemble (une maladie qui fait perdre un revenu) alourdissent les pires cas, sans changer la perte attendue. « Sans corrélation » montre les chiffres comme si chaque risque arrivait seul ; l'écart est la prime de corrélation.",
      example: "CVaR 95 de 1 M$ avec corrélation, 800 k$ sans : 200 k$ viennent du fait que les malheurs se suivent.",
      here: r && `En ${view} : ${money(r.flat.cvar95)} sans corrélation, ${money(r.cvar95)} avec.` },
    { id: "views", name: "Brut, Actuel, Cible", what: "Brut : sans aucune mesure. Actuel : avec les mesures en place. Cible : si les mesures en cours et à faire étaient en place aussi.",
      example: "Perte attendue 500 k$ → 250 k$ → 80 k$ : les mesures en place en évitent déjà la moitié ; le plan en retirerait encore les deux tiers." },
    { id: "pts", name: "Points ou dollars", what: "Les points (probabilité × impact, de 1 à 25) classent vite. Les dollars disent combien. Un risque rare mais très cher pèse peu en points et beaucoup dans la CVaR.",
      example: "Une poursuite en responsabilité : probabilité 1, impact 5, donc 5 points seulement, mais une part de la CVaR de 200 k$." },
    { id: "range", name: "Montant si ça arrive", what: "Le bas et le haut encadrent 90 % des cas, au niveau d'impact brut : 1 fois sur 20 ça coûte moins que le bas, 1 fois sur 20 plus que le haut. Vide : l'échelle d'impact donne le montant.",
      example: "Bas 25 000 $, haut 150 000 $ : si ça arrive, la facture est presque toujours entre les deux, le plus souvent autour de 60 000 $." },
    { id: "own", name: "Probabilité propre", what: "Une probabilité sur 5 ans donnée pour un risque précis, quand la cote P est trop grossière. Elle remplace la cote au niveau brut ; une mesure qui baisse la cote P la réduit dans la même proportion.",
      example: "Cote P « Possible » (15 %) mais 8 % connus : avec 8 %, une mesure qui fait passer la cote de Possible à Peu probable (15 % → 6 %) donne 8 % × 6/15 = 3,2 %." },
    { id: "nature", name: "Condition et coût prévu", what: "Seuls les événements, des choses qui peuvent arriver, comptent dans les dollars. Une condition est un état ou une tendance qui rend d'autres risques plus chers : elle reste dans les points et aggrave les risques liés, sans dollars à elle. Un coût prévu est connu et budgété : il reste dans les points, pas dans les dollars.",
      example: "Pas de testament : en soi, rien ne se paie ; si un décès arrive, la succession coûte plus cher. C'est une condition qui aggrave le risque de décès. Un petit losange la marque sur la matrice et la roue.",
      here: conds.length ? `Conditions : ${conds.join(", ")}.${planned.length ? ` Coûts prévus : ${planned.join(", ")}.` : ""}` : planned.length ? `Coûts prévus : ${planned.join(", ")}.` : null },
  ];
  return (
    <Sheet title="Comprendre les chiffres" onClose={onClose}>
      <p className="small muted" style={{ margin: 0 }}>Tous les montants portent sur les 5 prochaines années, calculés en tirant 100 000 avenirs possibles au hasard.</p>
      {terms.map((t) => (
        <section key={t.id} className="card col glossary-term" style={{ gap: 6, alignItems: "stretch" }}>
          <h3>{t.name}</h3>
          <p>{t.what}</p>
          <p className="small"><span className="label">Exemple</span> {t.example}</p>
          {t.here && <p className="small glossary-here"><span className="label">Chez vous</span> {t.here}</p>}
        </section>
      ))}
      <DollarNote />
    </Sheet>
  );
}
export function GlossaryButton({ m, small = true }: { m: RiskModel; small?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={`btn ${small ? "small" : ""}`} style={{ flex: "none" }} onClick={() => setOpen(true)}><CircleHelp />Comprendre les chiffres</button>
    {open && <DollarGlossary m={m} onClose={() => setOpen(false)} />}
  </>;
}

// ---------- One risk in dollars (its sheet) ----------
export const nb = (s: string) => s.replace(/ /g, "\u00a0");
export function RiskDollarsCard({ m, risk }: { m: RiskModel; risk: Risk & { code: number } }) {
  const { report, model } = useRiskDollars(m), view = m.prefs.view;
  const lv = report?.views[view].levels.find((l) => l.id === risk.id), share = report?.views[view].shares.find((x) => x.id === risk.id)?.value ?? 0;
  const nature = risk.nature ?? "evenement";
  const [lo, setLo] = useState(risk.loss_low != null ? String(risk.loss_low) : ""), [hi, setHi] = useState(risk.loss_high != null ? String(risk.loss_high) : "");
  const ownText = (v: number | null | undefined) => (v != null ? String(Math.round(Number(v) * 1000) / 10).replace(".", ",") : "");
  const [own, setOwn] = useState(ownText(risk.p_override));
  const num = (s: string) => (s.trim() ? Number(s.replace(/[\s$%]/g, "").replace(",", ".")) : null);
  const reset = () => { setLo(risk.loss_low != null ? String(risk.loss_low) : ""); setHi(risk.loss_high != null ? String(risk.loss_high) : ""); };
  // When the focus leaves the two fields (not from one to the other); asked first, put back on a « no »
  const save = async () => {
    const a = num(lo), b = num(hi);
    if ((a == null) !== (b == null)) return toast(a == null ? "Donne aussi le bas" : "Donne aussi le haut");
    if (a != null && b != null && (!(a > 0) || !(b > a))) return toast("Le bas doit être plus petit que le haut");
    if (a === (risk.loss_low ?? null) && b === (risk.loss_high ?? null)) return;
    if (await saveRisk(m, risk, { loss_low: a, loss_high: b })) toast(a == null ? "Montant : échelle d'impact" : "Montant enregistré"); else reset();
  };
  const saveOwn = async () => {
    const v = num(own);
    if (v != null && !(v > 0 && v < 100)) { toast("Entre 0 et 100 %, sans les bornes"); return setOwn(ownText(risk.p_override)); }
    const next = v == null ? null : Math.round(v * 10) / 1000;
    if (next === (risk.p_override != null ? Number(risk.p_override) : null)) return;
    if (await saveRisk(m, risk, { p_override: next })) toast(next == null ? "Probabilité : selon la cote P" : "Probabilité enregistrée"); else setOwn(ownText(risk.p_override));
  };
  const band = model.bands[risk.i_gross - 1];
  const ownRange = risk.loss_low != null && risk.loss_high != null ? `${nb(money(Number(risk.loss_low)))} à ${nb(money(Number(risk.loss_high)))}` : null;
  const ownProb = risk.p_override != null ? `${ownText(risk.p_override)} % sur 5 ans` : null;
  // What a condition makes worse: the risks on the other end of its aggravation links
  const worse = m.linkRows.filter((l) => l.kind === "aggravation" && l.risk_a_id === risk.id).map((l) => m.riskById.get(l.risk_b_id))
    .filter((x): x is Risk & { code: number } => !!x && x.code != null).sort((x, y) => x.code - y.code).map((x) => riskCode(x.code));
  return (
    <div className="card col" style={{ gap: 10, alignItems: "stretch" }}>
      <span className="label" style={{ margin: 0 }}>En dollars{nature === "evenement" ? ` · vue ${VIEW_LABEL[view].toLowerCase()}` : ""}</span>
      {nature === "condition" ? <span className="small">Condition : n'entre pas dans les dollars{worse.length ? ` ; aggrave ${worse.join(", ")}` : ""}.</span>
        : nature === "prevu" ? <span className="small">Coût prévu : budgété, n'entre pas dans les dollars.</span>
        : !report ? <span className="small muted">Calcul…</span> : !lv ? <span className="small muted">Archivé : hors du calcul.</span> : (
        <div className="kpis">
          <Kpi label="Probabilité sur 5 ans" value={pct(lv.prob)} hint={risk.p_override != null ? "propre au risque" : undefined} />
          <Kpi label="Si ça arrive" value={`${nb(money(lv.lo))} à ${nb(money(lv.hi))}`}
            hint={[ownRange ? "propre au risque" : "", lv.k > 1 ? `aggravé ×${String(lv.k).replace(".", ",")}` : ""].filter(Boolean).join(", ") || undefined} />
          <Kpi label="Perte attendue" value={money(lv.el)} hint="sur 5 ans" />
          <Kpi label="Part de la CVaR 95" value={money(share)} />
        </div>
      )}
      <div className="row"><GlossaryButton m={m} /></div>
      {nature === "evenement" && <details>
        <summary className="small own-summary"><b>Montant et probabilité propres</b>
          {/* What this risk has of its own, readable without opening the panel */}
          {ownRange || ownProb ? <span className="own-set"><span className="own-dot" aria-hidden />{[ownRange, ownProb].filter(Boolean).join(" · ")}</span>
            : <span className="muted"> · selon les cotes</span>}
        </summary>
        <div className="col" style={{ gap: 8, marginTop: 8, alignItems: "stretch" }}>
          <div className="row" style={{ gap: 8 }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void save(); }}>
            <Field label="Bas ($)"><input className="input" inputMode="numeric" value={lo} onChange={(e) => setLo(e.target.value)} placeholder={String(band[0])} /></Field>
            <Field label="Haut ($)"><input className="input" inputMode="numeric" value={hi} onChange={(e) => setHi(e.target.value)} placeholder={String(band[1])} /></Field>
          </div>
          <span className="tiny muted">Laisse vide pour utiliser l'échelle d'impact ({I_LABEL[risk.i_gross].toLowerCase()} : {money(band[0])} à {money(band[1])}).
            Le bas et le haut encadrent 90 % des cas, au niveau d'impact brut ; une mesure qui baisse l'impact les réduit d'autant.</span>
          <Field label="Probabilité sur 5 ans (%)"><input className="input" inputMode="decimal" value={own} onChange={(e) => setOwn(e.target.value)} onBlur={() => void saveOwn()}
            placeholder={String(Math.round(model.p5[risk.p_gross - 1] * 1000) / 10).replace(".", ",")} /></Field>
          <span className="tiny muted">Laisse vide pour la cote P ({P_LABEL[risk.p_gross].toLowerCase()} : {pct(model.p5[risk.p_gross - 1])}).
            Une probabilité propre remplace la cote au niveau brut ; une mesure qui baisse la cote P la réduit dans la même proportion.</span>
        </div>
      </details>}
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
