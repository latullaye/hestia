// Corrélations: the scenarios (risks that go off together) and their combined score, what the adjustment moves in the
// view chosen and why, the links themselves (editable), and on a computer a square map of who is linked to whom.
import { score, scenarioScore, riskCode } from "@shared/risks.ts";
import { AddLink, LinkRow } from "../components/RiskSheet";
import { type RiskModel, RiskToken, ZoneBadge } from "../lib/risks";

export function RiskLinks({ m, onOpen, wide }: { m: RiskModel; onOpen: (code: number) => void; wide: boolean }) {
  const raw = score(m.data, m.prefs.view, false), adj = score(m.data, m.prefs.view, true);
  const moved = adj.filter((s) => { const r = raw.find((x) => x.id === s.id)!; return r.score !== s.score || s.reasons.length; }).filter((s) => m.shown(m.riskById.get(s.id)!));
  const linked = m.active.filter((r) => m.linkRows.some((l) => l.risk_a_id === r.id || l.risk_b_id === r.id));
  return (
    <>
      <div className="card">
        <span className="label">Règle</span>
        <p className="small" style={{ margin: 0 }}>
          Une <b>contagion</b> est symétrique : elle relie des risques qui se déclenchent l'un l'autre ou qui ont une cause commune (une tempête cause à la fois
          panne et inondation). Si le lien n'a de sens que dans un sens (la maladie d'un enfant épuise les parents, pas l'inverse), c'est une <b>aggravation</b>.
          Une <b>couverture</b> (des risques qui se compensent) est affichée seulement.
        </p>
      </div>
      <div className="risk-cards">
        {m.scenarios.map((sc) => {
          const ids = m.scenarioMembers.filter((x) => x.scenario_id === sc.id).map((x) => x.risk_id).filter((id) => m.riskById.has(id));
          return (
            <div key={sc.id} className="card col" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}><b className="grow">{sc.title}</b><span className="small muted">{scenarioScore(raw, ids)} → <b>{scenarioScore(adj, ids)}</b> ajusté</span></div>
              {sc.description && <span className="small muted">{sc.description}</span>}
              <div className="chips">{ids.map((id) => { const s = m.byId.get(id); const r = m.riskById.get(id)!; return s ? <RiskToken key={id} s={s} title={r.title} small condition={r.nature === "condition"} onClick={() => onOpen(s.code)} /> : null; })}</div>
            </div>
          );
        })}
      </div>
      <div className="card flush list">
        <div className="head"><span className="label">Effet de l'ajustement</span></div>
        {moved.length ? moved.map((s) => { const r = raw.find((x) => x.id === s.id)!, x = m.riskById.get(s.id)!; return (
          <button key={s.id} type="button" onClick={() => onOpen(s.code)} className="col" style={{ alignItems: "stretch", gap: 4 }}>
            <span className="row" style={{ gap: 8 }}><b>{riskCode(s.code)}</b><span className="grow">{x.title}</span><ZoneBadge s={r} /><span className="muted">→</span><ZoneBadge s={s} /></span>
            {s.reasons.map((why) => <span key={why} className="tiny muted">{why}</span>)}
          </button>); }) : <div className="small muted">Rien ne bouge dans cette vue.</div>}
      </div>
      <div className="card flush list">
        <div className="head"><span className="label">Liens</span></div>
        {m.linkRows.map((l) => <LinkRow key={l.id} m={m} l={l} />)}
        <AddLink m={m} others={m.active} />
      </div>
      {wide && linked.length > 1 && <Heatmap m={m} risks={linked} onOpen={onOpen} />}
    </>
  );
}

function Heatmap({ m, risks, onOpen }: { m: RiskModel; risks: { id: string; code: number; title: string }[]; onOpen: (code: number) => void }) {
  const link = (a: string, b: string) => m.linkRows.find((l) => (l.risk_a_id === a && l.risk_b_id === b) || (l.risk_a_id === b && l.risk_b_id === a));
  return (
    <div className="card">
      <span className="label">Carte des corrélations</span>
      <div className="heatmap" style={{ gridTemplateColumns: `48px repeat(${risks.length}, minmax(22px, 1fr))` }} role="table" aria-label="Corrélations entre risques">
        <span />
        {risks.map((r) => <button key={r.id} type="button" className="hm-head" onClick={() => onOpen(r.code)} title={r.title}>{r.code}</button>)}
        {risks.map((a) => [
          <button key={`h${a.id}`} type="button" className="hm-head row-head" onClick={() => onOpen(a.code)} title={a.title}>{riskCode(a.code)}</button>,
          ...risks.map((b) => { const l = a.id === b.id ? null : link(a.id, b.id);
            return <span key={`${a.id}${b.id}`} className={`hm-cell ${a.id === b.id ? "self" : l ? (l.kind === "couverture" ? "cover" : `s${l.strength}`) : ""}`}
              title={l ? `${riskCode(a.code)} · ${riskCode(b.code)} : ${l.kind}${l.kind !== "couverture" ? `, force ${l.strength}` : ""}${l.kind === "aggravation" ? ` (${riskCode(m.riskById.get(l.risk_a_id)!.code)} aggrave ${riskCode(m.riskById.get(l.risk_b_id)!.code)})` : ""}` : undefined} />; }),
        ])}
      </div>
      <div className="row tiny muted" style={{ gap: 12, marginTop: 8, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 4 }}><span className="hm-cell s1 key" />faible</span><span className="row" style={{ gap: 4 }}><span className="hm-cell s2 key" />moyenne</span>
        <span className="row" style={{ gap: 4 }}><span className="hm-cell s3 key" />forte</span><span className="row" style={{ gap: 4 }}><span className="hm-cell cover key" />couverture</span>
      </div>
    </div>
  );
}
