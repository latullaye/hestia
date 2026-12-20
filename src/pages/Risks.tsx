// « Risques » (adults only): the family's risks over 5 years. One address per screen (#/risques, #/risques/matrice…),
// the same controls on top (view, adjustment, families), and the risk sheet over any of them (?r=16). The numbers come
// from the shared engine (@shared/risks.ts), the method is in docs/RISKS.md.
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { type View, I_LABEL, P_LABEL, STATUS_LABEL, VIEW_LABEL, ZONE_LABEL, riskCode, mitigationCode, score, scoreAll, totals, zoneOf } from "@shared/risks.ts";
import { fmtDay } from "@shared/time.ts";
import { type Register, type ReviewChange, REVIEW_GROUPS, reviewChanges } from "@shared/risk-review.ts";
import { RiskSheet, NewRiskSheet } from "../components/RiskSheet";
import { AssumptionsSheet, DollarBanner, ExceedanceCurve, TailBars, nb, useRiskDollars } from "../components/RiskDollars";
import { type RiskModel as Assumptions, dollarTotals, makeDraws, money } from "@shared/risk-var.ts";
import { modelKey, useReviewVar } from "../lib/risk-dollars";
import { Empty, Field, Sheet, SyncPill, toast } from "../components/ui";
import { useHousehold, useMembers, useToday } from "../lib/hooks";
import { addDays } from "../lib/domain";
import { Kpi, type RiskModel, RiskControls, RiskTabs, RiskToken, ZoneBadge, familyLabel, setRiskPrefs, subLabel, useOpenRisk, useRiskModel } from "../lib/risks";
import { useSession } from "../lib/session";
import { store } from "../lib/store";
import { RiskWheel } from "./RiskWheel";
import { RiskPlan } from "./RiskPlan";
import { RiskLinks } from "./RiskLinks";
import { RiskKit } from "./RiskKit";
import { useLogAccess } from "../lib/log-access";

const useWide = () => {
  const q = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q), on = () => setWide(mq.matches); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }, []);
  return wide;
};

export function Risks() {
  const { isAdult } = useSession(), { tab } = useParams(), m = useRiskModel(), wide = useWide();
  useLogAccess("risques");
  const [open, setOpen] = useOpenRisk();
  // Keyboard on a computer: 1, 2, 3 for the views, A for the adjustment, arrows from one risk to the next
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey || e.altKey) return;
      const views: Record<string, View> = { 1: "brut", 2: "actuel", 3: "cible" };
      if (views[e.key]) setRiskPrefs({ view: views[e.key] });
      else if (e.key === "a" || e.key === "A") setRiskPrefs({ adjusted: !m.prefs.adjusted });
      else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && open != null) {
        const codes = m.active.map((r) => r.code), i = codes.indexOf(open);
        if (i >= 0) setOpen(codes[(i + (e.key === "ArrowRight" ? 1 : -1) + codes.length) % codes.length]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [m, open, setOpen]);

  if (!isAdult) return <div className="page"><div className="top"><h1>Risques</h1></div><Empty>Réservé aux adultes.</Empty></div>;
  const risk = open != null ? m.active.find((r) => r.code === open) ?? m.data.risks.find((r) => r.code === open) : undefined;
  const body = tab === "matrice" ? <Matrix m={m} onOpen={setOpen} open={open} wide={wide} /> : tab === "roue" ? <RiskWheel m={m} onOpen={setOpen} />
    : tab === "plan" ? <RiskPlan m={m} onOpen={setOpen} /> : tab === "correlations" ? <RiskLinks m={m} onOpen={setOpen} wide={wide} />
    : tab === "registre" ? <Register m={m} onOpen={setOpen} /> : tab === "trousse" ? <RiskKit m={m} /> : <Overview m={m} onOpen={setOpen} />;
  // On a computer, the risk sheet opens beside the screen (not over it), except beside the wheel, which has its own panel
  const sideBySide = wide && !!risk && tab !== "roue" && tab !== "trousse";
  return (
    <div className={`page wide risks ${sideBySide ? "with-aside" : ""}`}>
      <div className="top"><h1 className="grow">Risques</h1><SyncPill /></div>
      <RiskTabs />
      {tab !== "trousse" && <RiskControls m={m} families={tab !== "roue"} />}
      <div className="risk-layout">
        <div className="risk-main">{body}</div>
        {risk && <RiskSheet m={m} risk={risk as never} onClose={() => setOpen(null)} aside={sideBySide} />}
      </div>
    </div>
  );
}

// ---------- Vue d'ensemble ----------
function Overview({ m, onOpen }: { m: RiskModel; onOpen: (code: number) => void }) {
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers(), navigate = useNavigate();
  const all = useMemo(() => totals(scoreAll(m.data)), [m.data]);
  const { report, model, busy } = useRiskDollars(m), [hyp, setHyp] = useState(false);
  const shown = m.scored.filter((s) => m.shown(m.riskById.get(s.id)!));
  const zones = (["critique", "eleve", "modere", "faible"] as const).map((z) => ({ z, n: shown.filter((s) => s.zone === z).length }));
  const inPlace = m.mitigationRows.filter((x) => x.status === "en_place").length;
  const due = m.mitigationRows.filter((x) => (x.status === "a_faire" || x.status === "en_cours") && x.due_date && x.due_date <= addDays(today, 30))
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const top = [...shown].sort((a, b) => b.score - a.score || a.code - b.code).slice(0, 5);
  if (!m.active.length) return <Empty>Aucun risque pour l'instant. Ajoute-les dans le registre, ou demande à Claude.</Empty>;
  const adj = m.prefs.adjusted;
  return (
    <>
      <div className="dollar-top">
        <DollarBanner m={m} report={report} model={model} busy={busy} onHypotheses={() => setHyp(true)} />
        <ExceedanceCurve report={report} view={m.prefs.view} />
      </div>
      {hyp && <AssumptionsSheet onClose={() => setHyp(false)} />}
      <span className="label" style={{ marginTop: 4 }}>En points (probabilité × impact)</span>
      <div className="card kpis">
        <Kpi label="Brut" value={adj ? all.brut_adj : all.brut} hint={adj ? `sans ajustement ${all.brut}` : undefined} />
        <Kpi label="Actuel" value={adj ? all.actuel_adj : all.actuel} hint={adj ? `sans ajustement ${all.actuel}` : undefined} />
        <Kpi label="Cible" value={adj ? all.cible_adj : all.cible} hint={adj ? `sans ajustement ${all.cible}` : undefined} />
        <Kpi label="Mesures en place" value={`${inPlace} / ${m.mitigationRows.length}`} />
      </div>
      <div className="card">
        <span className="label">Par zone · vue {VIEW_LABEL[m.prefs.view].toLowerCase()}{adj ? " ajustée" : ""}</span>
        <div className="zone-row">{zones.map(({ z, n }) => <span key={z} className={`zone-badge z-${z}`}>{n} {ZONE_LABEL[z].toLowerCase()}{n > 1 && z !== "critique" ? "s" : ""}</span>)}</div>
      </div>
      <div className="risk-overview">
      <TailBars m={m} report={report} view={m.prefs.view} onOpen={onOpen} />
      <div className="card flush list">
        <div className="head"><span className="label">Les plus lourds</span></div>
        {top.map((s) => { const r = m.riskById.get(s.id)!; return (
          <button key={s.id} type="button" onClick={() => onOpen(s.code)}>
            <RiskToken s={s} title={r.title} small condition={r.nature === "condition"} />
            <span className="grow col" style={{ gap: 1 }}><span>{r.title}</span><span className="tiny muted">{familyLabel(m.familyOf(r))} › {subLabel(m.subById.get(r.subcategory_id))}</span></span>
            <ZoneBadge s={s} />
          </button>); })}
      </div>
      <div className="card flush list">
        <div className="head"><span className="label">Mesures en retard ou à échéance dans 30 jours</span></div>
        {due.length ? due.map((x) => (
          <button key={x.id} type="button" onClick={() => navigate("/risques/plan")}>
            <span className="grow col" style={{ gap: 1 }}><span>{mitigationCode(x.code ?? 0)} · {x.title}</span>
              <span className="tiny muted">{STATUS_LABEL[x.status]} · {x.owner_ids.length ? members.names(x.owner_ids) : "personne"}</span></span>
            <span className={`tag ${x.due_date! < today ? "warn" : ""}`}>{x.due_date! < today ? "en retard" : fmtDay(x.due_date!)}</span>
          </button>)) : <div className="muted small">Rien d'urgent.</div>}
      </div>
      <History m={m} now={report?.views.actuel.var95 ?? null} model={model} />
      </div>
    </>
  );
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const shortDay = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
// The VaR 95 (vue actuelle) at each review, then today. A review made before the dollars is computed again from its
// snapshot with today's assumptions: a hollow point, said under the curve.
function History({ m, now, model }: { m: RiskModel; now: number | null; model: Assumptions }) {
  const past = useReviewVar(m.reviews, model);
  const pts = [...past.filter((p) => p.v != null), ...(now != null ? [{ day: "", v: now, redone: false, model: modelKey(model) }] : [])] as { day: string; v: number; redone: boolean; model: string }[];
  if (pts.length < 2) return <div className="card small muted">{past.some((p) => p.v == null && !p.lost) ? "Calcul de la VaR des revues…" : "La courbe de la VaR apparaîtra après la première revue (Registre › Faire une revue)."}</div>;
  const W = 320, H = 120, P = 26, max = Math.max(...pts.map((p) => p.v)) * 1.15 || 1;
  const x = (i: number) => P + (i * (W - 2 * P)) / (pts.length - 1), y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const redone = pts.filter((p) => p.redone);
  // Points made with different assumptions are not joined: a dashed line marks where the model changed
  const runs: number[][] = [], breaks: number[] = [];
  pts.forEach((p, i) => { if (!i || p.model !== pts[i - 1].model) { if (i) breaks.push(i); runs.push([]); } runs[runs.length - 1].push(i); });
  return (
    <div className="card">
      <span className="label">VaR 95 au fil des revues · vue actuelle</span>
      <svg viewBox={`0 0 ${W} ${H}`} className="risk-history" role="img" aria-label={`VaR 95 au fil des revues : ${pts.map((p, i) => `${breaks.includes(i) ? "modèle recalibré, " : ""}${p.day ? shortDay(p.day) : "aujourd'hui"} ${money(p.v)}`).join(", ")}`}>
        {breaks.map((i) => { const bx = (x(i - 1) + x(i)) / 2; return <g key={`b${i}`} className="recal"><line x1={bx} x2={bx} y1={14} y2={H - P + 4} />
          <text x={bx} y={9} textAnchor="middle" className="axis">recalibré</text></g>; })}
        {runs.filter((r) => r.length > 1).map((r) => <polyline key={r[0]} points={r.map((i) => `${x(i)},${y(pts[i].v)}`).join(" ")} />)}
        {pts.map((p, i) => <g key={i}><circle cx={x(i)} cy={y(p.v)} r={4} className={p.redone ? "redone" : ""}><title>{`${p.day ? shortDay(p.day) : "Aujourd'hui"} : VaR 95 ${money(p.v)}`}</title></circle>
          <text x={x(i)} y={y(p.v) - 9} textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}>{money(p.v)}</text>
          <text x={x(i)} y={H - 4} textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"} className="axis">{p.day ? shortDay(p.day) : "auj."}</text></g>)}
      </svg>
      <p className="tiny muted" style={{ margin: "6px 0 0" }}>Dans 95 % des cas, la perte sur 5 ans reste sous ce montant.
        {redone.length > 0 && ` Point creux : revue faite avant les montants, recalculée sur le registre de ce jour-là avec les hypothèses d'aujourd'hui.`}
        {breaks.length > 0 && ` Modèle recalibré : les points de part et d'autre du trait pointillé sont calculés avec des hypothèses différentes ; ils ne se comparent pas.`}</p>
    </div>
  );
}

// ---------- Matrice ----------
function Matrix({ m, onOpen, open, wide }: { m: RiskModel; onOpen: (code: number) => void; open: number | null; wide: boolean }) {
  const [adding, setAdding] = useState(false);
  const shown = m.scored.filter((s) => m.shown(m.riskById.get(s.id)!));
  const cell = (p: number, i: number) => shown.filter((s) => s.p === p && s.i === i);
  // The way of the risk opened: Brut → Actuel → Cible (on a computer)
  const picked = open != null ? m.active.find((r) => r.code === open) : undefined;
  const path = picked && wide ? (["brut", "actuel", "cible"] as View[]).map((v) => score(m.data, v, m.prefs.adjusted).find((s) => s.id === picked.id)!) : null;
  return (
    <>
      <div className="card risk-matrix-card">
        <div className="risk-matrix" role="grid" aria-label="Matrice probabilité × impact">
          <span className="axis-y">Probabilité</span>
          {[5, 4, 3, 2, 1].map((p) => (
            <div key={p} className="mrow" role="row">
              <span className="mlabel" title={P_LABEL[p]}>{p}<span className="wide-only mlabel-text">{P_LABEL[p]}</span></span>
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} role="gridcell" className={`mcell z-${zoneOf(p * i)}`} aria-label={`P ${p}, I ${i}, score ${p * i}`}>
                  <span className="mscore">{p * i}</span>
                  <div className="mtokens">{cell(p, i).map((s) => { const r = m.riskById.get(s.id)!, ref = m.refById.get(s.id);
                    return <RiskToken key={s.id} s={s} title={r.title} condition={r.nature === "condition"} moved={!!ref && (ref.p !== s.p || ref.i !== s.i) && (m.prefs.view !== "brut" || m.prefs.adjusted)} onClick={() => onOpen(s.code)} />; })}</div>
                </div>
              ))}
            </div>
          ))}
          <div className="mrow axis-x"><span className="mlabel" />{[1, 2, 3, 4, 5].map((i) => <span key={i} className="mlabel" title={I_LABEL[i]}>{i}<span className="wide-only mlabel-text">{I_LABEL[i]}</span></span>)}</div>
          <span className="axis-x-title">Impact</span>
          {path && <Trajectory path={path} />}
        </div>
        <p className="tiny muted" style={{ margin: "8px 0 0" }}>Un anneau marque un risque déplacé {m.prefs.adjusted ? "par l'ajustement" : "par rapport au brut"}.
          {m.active.some((r) => r.nature === "condition") && " Un petit losange marque une condition : elle aggrave d'autres risques, sans dollars à elle."} Touche un jeton pour sa fiche.</p>
      </div>
      <button className="btn" onClick={() => setAdding(true)}><Plus />Ajouter un risque</button>
      {adding && <NewRiskSheet m={m} onClose={() => setAdding(false)} onCreated={(code) => { setAdding(false); onOpen(code); }} />}
    </>
  );
}
// Thin arrows from one view to the next, in the grid's own coordinates (columns and rows in percent)
function Trajectory({ path }: { path: { p: number; i: number }[] }) {
  const pt = (s: { p: number; i: number }) => ({ x: 10 + ((s.i - 0.5) / 5) * 90, y: ((5 - s.p + 0.5) / 5) * 88 });
  const pts = path.map(pt);
  return (
    <svg className="risk-trajectory" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" /></marker></defs>
      {pts.slice(1).map((b, k) => { const a = pts[k]; return a.x === b.x && a.y === b.y ? null : <line key={k} x1={a.x} y1={a.y} x2={b.x} y2={b.y} markerEnd="url(#arrow)" vectorEffect="non-scaling-stroke" />; })}
    </svg>
  );
}

// ---------- Registre et revues ----------
type SortKey = "code" | "title" | "brut" | "actuel" | "cible" | "adj";
function Register({ m, onOpen }: { m: RiskModel; onOpen: (code: number) => void }) {
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: "code", desc: false });
  const [adding, setAdding] = useState(false), [review, setReview] = useState(false), [importing, setImporting] = useState(false);
  const views = useMemo(() => ({ brut: score(m.data, "brut"), actuel: score(m.data, "actuel"), cible: score(m.data, "cible"), adj: score(m.data, m.prefs.view, true) }), [m.data, m.prefs.view]);
  const at = (k: keyof typeof views, id: string) => views[k].find((s) => s.id === id)!;
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean);
  const hit = (r: { code: number; title: string; description: string | null }) => { const t = `r${r.code} ${r.title} ${r.description ?? ""}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return words.every((w) => t.includes(w)); };
  const rows = m.active.filter((r) => m.shown(r) && hit(r)).map((r) => {
    const mine = m.effectRows.filter((e) => e.risk_id === r.id).map((e) => m.mitigationRows.find((x) => x.id === e.mitigation_id)).filter(Boolean);
    return { r, brut: at("brut", r.id), actuel: at("actuel", r.id), cible: at("cible", r.id), adj: at("adj", r.id), placed: mine.filter((x) => x!.status === "en_place").length, of: mine.length };
  }).sort((a, b) => {
    const v = sort.k === "code" ? a.r.code - b.r.code : sort.k === "title" ? a.r.title.localeCompare(b.r.title) : a[sort.k].score - b[sort.k].score || a.r.code - b.r.code;
    return sort.desc ? -v : v;
  });
  const th = (k: SortKey, label: string) => <th aria-sort={sort.k === k ? (sort.desc ? "descending" : "ascending") : "none"}><button type="button" onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k !== "code" && k !== "title" })}>{label}{sort.k === k ? (sort.desc ? " ↓" : " ↑") : ""}</button></th>;
  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" onClick={() => setReview(true)}>Faire une revue</button>
        <button className="btn" onClick={() => setAdding(true)}><Plus />Ajouter un risque</button>
        <button className="btn" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(exportRegister(m), null, 1)).then(() => toast("Données copiées")); }}>Copier les données</button>
        <button className="btn" onClick={() => setImporting(true)}>Importer</button>
        <input className="input grow risk-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un risque (titre, code, description)" aria-label="Chercher un risque" />
      </div>
      <div className="card flush risk-register">
        <table>
          <thead><tr>{th("code", "Code")}{th("title", "Risque")}<th>Famille › sous-catégorie</th>{th("brut", "Brut")}{th("actuel", "Actuel")}{th("cible", "Cible")}{th("adj", "Ajusté")}<th>Mesures</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.r.id} onClick={() => onOpen(x.r.code)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen(x.r.code)}>
                <td data-label="Code"><b>{riskCode(x.r.code)}</b></td>
                <td data-label="Risque">{x.r.title}</td>
                <td data-label="Famille" className="muted small">{familyLabel(m.familyOf(x.r))} › {subLabel(m.subById.get(x.r.subcategory_id))}</td>
                <td data-label="Brut"><ZoneBadge s={x.brut} /></td><td data-label="Actuel"><ZoneBadge s={x.actuel} /></td><td data-label="Cible"><ZoneBadge s={x.cible} /></td>
                <td data-label="Ajusté"><ZoneBadge s={x.adj} /></td>
                <td data-label="Mesures" className="small">{x.placed} / {x.of}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <NewRiskSheet m={m} onClose={() => setAdding(false)} onCreated={(code) => { setAdding(false); onOpen(code); }} />}
      {review && <ReviewSheet m={m} onClose={() => setReview(false)} />}
      {importing && <ImportSheet m={m} onClose={() => setImporting(false)} />}
    </>
  );
}

function ReviewSheet({ m, onClose }: { m: RiskModel; onClose: () => void }) {
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers(), [note, setNote] = useState("");
  const all = scoreAll(m.data), t = totals(all), prev = m.reviews[m.reviews.length - 1], { model, report, busy } = useRiskDollars(m);
  const snapshot = { risks: m.data.risks, mitigations: m.mitigationRows, effects: m.effectRows, links: m.linkRows, scores: all, model };
  // What changed since the last review, so the note can say why
  const changes = useMemo(() => prev ? reviewChanges(prev.snapshot as Register, snapshot as unknown as Register, {
    member: (id) => members.byId.get(id)?.name, sub: (id) => { const x = m.subById.get(id); return x ? `${familyLabel(m.famById.get(x.family_id))} › ${x.title}` : undefined; },
  }) : [], [prev, m, model, members]); // eslint-disable-line react-hooks/exhaustive-deps
  const usdNow = report && !busy ? report.views.actuel : null;
  const save = () => {
    // the $ indicators are kept with the points, and the assumptions that made them (the worker's, or computed here)
    const usd = report && !busy ? Object.fromEntries((["brut", "actuel", "cible"] as const).flatMap((v) => { const x = report.views[v];
      return [[`el_${v}`, Math.round(x.el)], [`var_${v}`, Math.round(x.var95)], [`cvar_${v}`, Math.round(x.cvar95)], [`pover_${v}`, Math.round(x.pOver * 1000) / 1000]]; }))
      : dollarTotals(m.data, model, makeDraws(m.data, model));
    store.put("risk_reviews", { reviewed_on: today, note: note.trim() || null, totals: { ...t, ...usd }, snapshot });
    toast("Revue enregistrée"); onClose();
  };
  const was = (k: string) => (prev && prev.totals[k] != null && prev.totals[k] !== (t as Record<string, number>)[k] ? `revue précédente ${prev.totals[k]}` : undefined);
  const wasUsd = (k: "el" | "var95" | "cvar95", key: string) => {
    const v = prev?.totals[key]; if (v == null || !usdNow) return undefined;
    return money(v) !== money(usdNow[k]) ? `revue précédente ${nb(money(v))}` : undefined;
  };
  return (
    <Sheet title="Faire une revue" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Enregistrer</button></>}>
      <div className="card kpis"><Kpi label="Brut" value={t.brut} hint={was("brut")} /><Kpi label="Actuel" value={t.actuel} hint={was("actuel")} /><Kpi label="Cible" value={t.cible} hint={was("cible")} /></div>
      {usdNow && <div className="card kpis">
        <Kpi label="Perte attendue" value={nb(money(usdNow.el))} hint={wasUsd("el", "el_actuel")} />
        <Kpi label="VaR 95" value={nb(money(usdNow.var95))} hint={wasUsd("var95", "var_actuel")} />
        <Kpi label="CVaR 95" value={nb(money(usdNow.cvar95))} hint={wasUsd("cvar95", "cvar_actuel")} />
      </div>}
      <ReviewChanges prev={prev?.reviewed_on} changes={changes} />
      <Field label="Note"><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qui a changé depuis la dernière revue, et pourquoi" /></Field>
      <p className="small muted" style={{ margin: 0 }}>Ajustés : brut {t.brut_adj}, actuel {t.actuel_adj}, cible {t.cible_adj}. En dollars : vue actuelle, sur 5 ans. L'instantané garde tout le registre et les scores des six vues.</p>
    </Sheet>
  );
}

// The changes since the last review, by kind (risks, measures, effects, links, scores, assumptions)
function ReviewChanges({ prev, changes }: { prev: string | undefined; changes: ReviewChange[] }) {
  if (!prev) return <p className="small muted" style={{ margin: 0 }}>C'est la première revue : rien à comparer.</p>;
  if (!changes.length) return <p className="small muted" style={{ margin: 0 }}>Rien n'a changé depuis la revue du {fmtDay(prev, { year: "numeric" })}.</p>;
  return (
    <section className="review-changes" aria-label="Changements depuis la dernière revue">
      <h3>Depuis la revue du {fmtDay(prev, { year: "numeric" })} · {changes.length} changement{changes.length > 1 ? "s" : ""}</h3>
      {REVIEW_GROUPS.map((g) => {
        const xs = changes.filter((c) => c.group === g.id);
        return xs.length > 0 && (
          <div key={g.id} className="review-group">
            <span className="label">{g.label}</span>
            <ul className="card flush review-list">
              {xs.map((c, k) => (
                <li key={k}>
                  <b>{c.subject}</b>
                  {c.parts.map((p, j) => (
                    <span key={j} className="small"><span className="muted">{p.label} : </span>
                      {p.from != null && <><span className="muted">{p.from}</span><span className="confirm-arrow" aria-label="devient"> → </span></>}{p.to}</span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

// The register as data: the same shape as the method's starting data (taxonomy, risks, measures and their effects,
// links, scenarios), to copy, keep, or bring back
function exportRegister(m: RiskModel) {
  const code = (id: string) => m.riskById.get(id)?.code;
  const subKey = (id: string) => m.subById.get(id)?.key;
  return {
    taxonomy: m.families.map((f) => ({ key: f.key, title: f.title, subcategories: m.subcategories.filter((s) => s.family_id === f.id).map((s) => ({ key: s.key, title: s.title })) })),
    risks: m.data.risks.map((r) => { const x = m.riskById.get(r.id)!; return { code: x.code, title: x.title, subcategory: subKey(x.subcategory_id), description: x.description, p_gross: x.p_gross, i_gross: x.i_gross, open_questions: x.open_questions,
      nature: x.nature ?? "evenement", p_override: x.p_override ?? null, loss_low: x.loss_low ?? null, loss_high: x.loss_high ?? null }; }),
    mitigations: m.mitigationRows.map((x) => ({ code: x.code, title: x.title, status: x.status, owner_ids: x.owner_ids, due_date: x.due_date, is_reserve: x.is_reserve,
      effects: m.effectRows.filter((e) => e.mitigation_id === x.id).map((e) => ({ risk: code(e.risk_id), delta_p: e.delta_p, delta_i: e.delta_i })) })),
    links: m.linkRows.map((l) => ({ risk_a: code(l.risk_a_id), risk_b: code(l.risk_b_id), kind: l.kind, strength: l.strength, rationale: l.rationale })),
    scenarios: m.scenarios.map((s) => ({ title: s.title, description: s.description, risks: m.scenarioMembers.filter((x) => x.scenario_id === s.id).map((x) => code(x.risk_id)) })),
  };
}

// Bring a register back: merged by code (a code known is updated, a new one added), after a preview
function ImportSheet({ m, onClose }: { m: RiskModel; onClose: () => void }) {
  const members = useMembers(), [text, setText] = useState("");
  const parsed = useMemo(() => { try { return text.trim() ? JSON.parse(text) : null; } catch { return "bad" as const; } }, [text]);
  const plan = parsed && parsed !== "bad" ? {
    risks: (parsed.risks || []) as any[], mitigations: (parsed.mitigations || []) as any[], links: (parsed.links || []) as any[],
  } : null;
  const known = (code: number, rows: { code: number | null }[]) => rows.some((r) => r.code === code);
  const apply = () => {
    if (!plan) return;
    const subId = (key: string) => m.subcategories.find((s) => s.key === key)?.id;
    const owners = (x: any): string[] => x.owner_ids ?? (x.owner === "Les deux" ? members.adults.map((a) => a.id) : x.owner ? members.adults.filter((a) => a.name === x.owner).map((a) => a.id) : []);
    const rid = new Map<number, string>(m.data.risks.map((r) => [r.code, r.id])), mid = new Map<number, string>(m.mitigationRows.map((x) => [x.code!, x.id]));
    for (const r of plan.risks) {
      const sub = subId(r.subcategory); if (!sub) continue;
      const was = m.data.risks.find((x) => x.code === r.code);
      const row = store.put("risks", { ...(was ? m.riskById.get(was.id) : {}), code: r.code, title: r.title, subcategory_id: sub, description: r.description ?? null, p_gross: r.p_gross, i_gross: r.i_gross,
        open_questions: r.open_questions ?? null, owner_id: null, sort_order: 0, archived: false,
        // An older export has none of these: the risk keeps what it had
        ...Object.fromEntries((["nature", "p_override", "loss_low", "loss_high"] as const).filter((k) => k in r).map((k) => [k, r[k]])) } as never);
      rid.set(r.code, row.id);
    }
    for (const x of plan.mitigations) {
      const was = m.mitigationRows.find((y) => y.code === x.code);
      const row = store.put("risk_mitigations", { ...(was ?? {}), code: x.code, title: x.title, status: x.status ?? "a_faire", owner_ids: owners(x), due_date: x.due_date ?? null,
        is_reserve: !!x.is_reserve, description: was?.description ?? null, cost_estimate: was?.cost_estimate ?? null, note: was?.note ?? null, chore_occurrence_id: was?.chore_occurrence_id ?? null } as never);
      mid.set(x.code, row.id);
      for (const e of x.effects || []) {
        const r = rid.get(e.risk); if (!r) continue;
        const prev = m.effectRows.find((y) => y.mitigation_id === row.id && y.risk_id === r);
        store.put("risk_mitigation_effects", { ...(prev ?? {}), mitigation_id: row.id, risk_id: r, delta_p: e.delta_p ?? 0, delta_i: e.delta_i ?? 0 } as never);
      }
    }
    for (const l of plan.links) {
      const a = rid.get(l.risk_a), b = rid.get(l.risk_b); if (!a || !b) continue;
      const prev = m.linkRows.find((y) => y.kind === l.kind && ((y.risk_a_id === a && y.risk_b_id === b) || (l.kind !== "aggravation" && y.risk_a_id === b && y.risk_b_id === a)));
      store.put("risk_links", { ...(prev ?? {}), risk_a_id: a, risk_b_id: b, kind: l.kind, strength: l.strength, rationale: l.rationale ?? null } as never);
    }
    toast("Données importées"); onClose();
  };
  return (
    <Sheet title="Importer des données" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!plan} onClick={apply}>Appliquer</button></>}>
      <Field label="Données (JSON)" hint="Le format de « Copier les données ». Fusion par code : un code connu est mis à jour, un nouveau est ajouté.">
        <textarea className="input mono" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {parsed === "bad" && <p className="small" style={{ color: "var(--danger)", margin: 0 }}>Ce texte n'est pas du JSON lisible.</p>}
      {plan && <div className="card small">
        <b>Aperçu</b><br />
        Risques : {plan.risks.filter((r) => known(r.code, m.data.risks)).length} mis à jour, {plan.risks.filter((r) => !known(r.code, m.data.risks)).length} nouveaux.<br />
        Mesures : {plan.mitigations.filter((r) => known(r.code, m.mitigationRows)).length} mises à jour, {plan.mitigations.filter((r) => !known(r.code, m.mitigationRows)).length} nouvelles.<br />
        Liens : {plan.links.length}.
      </div>}
    </Sheet>
  );
}

