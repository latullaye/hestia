// The sheet of one risk: its scores from Brut to Cible (and adjusted, with the reasons), what can be changed, its
// measures and their effect, its links, its history. A side panel on a computer, a full sheet on a phone.
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { type MitigationStatus, I_LABEL, P_LABEL, STATUS_LABEL, mitigationCode, riskCode, score } from "@shared/risks.ts";
import { Field, Segmented, Sheet, toast } from "./ui";
import { type RiskModel, RiskScores, familyLabel } from "../lib/risks";
import { useHousehold } from "../lib/hooks";
import { store } from "../lib/store";
import { supabase } from "../lib/supabase";
import type { Risk, RiskLink } from "../lib/types";

type R = Risk & { code: number };

function Stepper({ label, value, onChange, hint }: { label: string; value: number; onChange: (n: number) => void; hint: string }) {
  return (
    <Field label={label} hint={hint}>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn step" disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label={`${label} moins un`}><Minus /></button>
        <b className="num" style={{ minWidth: 28, textAlign: "center", fontSize: "1.3rem" }}>{value}</b>
        <button type="button" className="btn step" disabled={value >= 5} onClick={() => onChange(value + 1)} aria-label={`${label} plus un`}><Plus /></button>
      </div>
    </Field>
  );
}
const DELTAS = [{ value: "0", label: "0" }, { value: "-1", label: "−1" }, { value: "-2", label: "−2" }];

export function RiskSheet({ m, risk, onClose, aside }: { m: RiskModel; risk: R; onClose: () => void; aside: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const save = (patch: Partial<Risk>) => store.put("risks", { ...risk, ...patch });
  const adj = score(m.data, m.prefs.view, true).find((s) => s.id === risk.id);
  const effects = m.effectRows.filter((e) => e.risk_id === risk.id).map((e) => ({ e, x: m.mitigationRows.find((y) => y.id === e.mitigation_id)! })).filter((y) => y.x);
  const links = m.linkRows.filter((l) => l.risk_a_id === risk.id || l.risk_b_id === risk.id);
  const others = m.active.filter((r) => r.id !== risk.id);
  const body: ReactNode = (
    <>
      <RiskScores m={m} id={risk.id} />
      {adj && adj.reasons.length > 0 && <ul className="risk-reasons">{adj.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {risk.archived && <p className="tag warn" style={{ alignSelf: "flex-start" }}>Archivé</p>}
      <Field label="Titre"><input className="input" defaultValue={risk.title} key={`t${risk.id}`} onBlur={(e) => e.target.value.trim() && e.target.value !== risk.title && save({ title: e.target.value.trim() })} /></Field>
      <Field label="Sous-catégorie">
        <select className="input" value={risk.subcategory_id} onChange={(e) => save({ subcategory_id: e.target.value })}>
          {m.families.map((f) => <optgroup key={f.id} label={f.title}>{m.subcategories.filter((s) => s.family_id === f.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>)}
        </select>
      </Field>
      <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
        <Stepper label="Probabilité brute" value={risk.p_gross} onChange={(n) => save({ p_gross: n })} hint={P_LABEL[risk.p_gross]} />
        <Stepper label="Impact brut" value={risk.i_gross} onChange={(n) => save({ i_gross: n })} hint={I_LABEL[risk.i_gross]} />
      </div>
      <Field label="Description"><textarea className="input" rows={4} defaultValue={risk.description ?? ""} key={`d${risk.id}`} onBlur={(e) => e.target.value !== (risk.description ?? "") && save({ description: e.target.value.trim() || null })} /></Field>
      <Field label="À préciser"><textarea className="input" rows={2} defaultValue={risk.open_questions ?? ""} key={`q${risk.id}`} onBlur={(e) => e.target.value !== (risk.open_questions ?? "") && save({ open_questions: e.target.value.trim() || null })} /></Field>

      <div className="card flush list">
        <div className="head"><span className="label">Mesures liées</span></div>
        {effects.map(({ e, x }) => {
          const alsoFor = m.effectRows.filter((y) => y.mitigation_id === x.id && y.risk_id !== risk.id).map((y) => m.riskById.get(y.risk_id)?.code).filter(Boolean);
          return (
            <div key={e.id} className="col" style={{ alignItems: "stretch", gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="grow"><b>{mitigationCode(x.code ?? 0)}</b> · {x.title}{x.is_reserve ? <span className="tag" style={{ marginLeft: 6 }}>réserve</span> : null}</span>
                <select className="input compact" value={x.status} onChange={(ev) => store.put("risk_mitigations", { ...x, status: ev.target.value as MitigationStatus })} aria-label="Statut">
                  {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <span className="small muted">P</span><Segmented value={String(e.delta_p)} onChange={(v) => store.put("risk_mitigation_effects", { ...e, delta_p: Number(v) })} options={DELTAS} />
                <span className="small muted">I</span><Segmented value={String(e.delta_i)} onChange={(v) => store.put("risk_mitigation_effects", { ...e, delta_i: Number(v) })} options={DELTAS} />
                <button type="button" className="icon-btn plain" aria-label="Retirer le lien avec cette mesure" onClick={() => store.remove("risk_mitigation_effects", e.id)}><X /></button>
              </div>
              {alsoFor.length > 0 && <span className="tiny muted">Protège aussi {alsoFor.map((c) => riskCode(c!)).join(", ")}</span>}
            </div>
          );
        })}
        <AddMeasure m={m} riskId={risk.id} />
      </div>

      <div className="card flush list">
        <div className="head"><span className="label">Corrélations</span></div>
        {links.map((l) => <LinkRow key={l.id} m={m} l={l} self={risk.id} />)}
        <AddLink m={m} self={risk.id} others={others} />
      </div>

      <HistoryList id={risk.id} />
      {confirm ? (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn grow" onClick={() => setConfirm(false)}>Garder</button>
          <button className="btn danger grow" onClick={() => { save({ archived: !risk.archived }); setConfirm(false); toast(risk.archived ? "Risque rétabli" : "Risque archivé"); if (!risk.archived) onClose(); }}>{risk.archived ? "Confirmer : rétablir" : "Confirmer l'archivage"}</button>
        </div>
      ) : <button className="btn danger" onClick={() => setConfirm(true)}>{risk.archived ? "Rétablir" : "Archiver"}</button>}
    </>
  );
  const title = <>{riskCode(risk.code)} · {risk.title}<span className="tiny muted" style={{ display: "block", fontFamily: "var(--font-body)" }}>{familyLabel(m.familyOf(risk))}</span></>;
  if (aside) return (
    <aside className="risk-aside card" aria-label={`Fiche ${riskCode(risk.code)}`}>
      <div className="sheet-head" style={{ padding: 0 }}><h2>{title}</h2><button className="icon-btn plain" onClick={onClose} aria-label="Fermer"><X /></button></div>
      {body}
    </aside>
  );
  return <Sheet title={title} onClose={onClose}>{body}</Sheet>;
}

function AddMeasure({ m, riskId }: { m: RiskModel; riskId: string }) {
  const [pick, setPick] = useState(""), [title, setTitle] = useState("");
  const linked = new Set(m.effectRows.filter((e) => e.risk_id === riskId).map((e) => e.mitigation_id));
  const choices = m.mitigationRows.filter((x) => !linked.has(x.id)).sort((a, b) => (a.code ?? 0) - (b.code ?? 0));
  return (
    <div className="col" style={{ alignItems: "stretch", gap: 8 }}>
      <div className="row" style={{ gap: 8 }}>
        <select className="input grow" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Lier une mesure existante">
          <option value="">Lier une mesure existante…</option>
          {choices.map((x) => <option key={x.id} value={x.id}>{mitigationCode(x.code ?? 0)} · {x.title}</option>)}
        </select>
        <button className="btn small" disabled={!pick} onClick={() => { store.put("risk_mitigation_effects", { mitigation_id: pick, risk_id: riskId, delta_p: 0, delta_i: -1 }); setPick(""); }}>Lier</button>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <input className="input grow" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nouvelle mesure" />
        <button className="btn small" disabled={!title.trim()} onClick={() => {
          const x = store.put("risk_mitigations", { code: Math.max(0, ...m.mitigationRows.map((y) => y.code ?? 0)) + 1, title: title.trim(), description: null, status: "a_faire", owner_ids: [], due_date: null, is_reserve: false, cost_estimate: null, note: null, chore_occurrence_id: null });
          store.put("risk_mitigation_effects", { mitigation_id: x.id, risk_id: riskId, delta_p: 0, delta_i: -1 }); setTitle("");
        }}>Ajouter</button>
      </div>
    </div>
  );
}

const KIND: Record<string, string> = { contagion: "Contagion", aggravation: "Aggravation", couverture: "Couverture" };
export function LinkRow({ m, l, self }: { m: RiskModel; l: RiskLink; self?: string }) {
  const a = m.riskById.get(l.risk_a_id), b = m.riskById.get(l.risk_b_id);
  const label = self ? (l.kind === "aggravation" ? (l.risk_a_id === self ? `aggrave ${riskCode(b?.code ?? 0)}` : `aggravé par ${riskCode(a?.code ?? 0)}`) : `${KIND[l.kind].toLowerCase()} avec ${riskCode((l.risk_a_id === self ? b : a)?.code ?? 0)}`)
    : `${riskCode(a?.code ?? 0)} ${l.kind === "aggravation" ? "aggrave" : l.kind === "contagion" ? "↔" : "compense"} ${riskCode(b?.code ?? 0)}`;
  return (
    <div className="col" style={{ alignItems: "stretch", gap: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="grow"><b>{label}</b>{self && <span className="tiny muted"> · {(l.risk_a_id === self ? b : a)?.title}</span>}</span>
        {l.kind !== "couverture" && <Segmented value={String(l.strength)} onChange={(v) => store.put("risk_links", { ...l, strength: Number(v) })} options={[{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]} />}
        <button type="button" className="icon-btn plain" aria-label="Retirer le lien" onClick={() => store.remove("risk_links", l.id)}><X /></button>
      </div>
      <input className="input compact" defaultValue={l.rationale ?? ""} key={l.id} placeholder="Raison" onBlur={(e) => e.target.value !== (l.rationale ?? "") && store.put("risk_links", { ...l, rationale: e.target.value.trim() || null })} />
    </div>
  );
}
export function AddLink({ m, self, others }: { m: RiskModel; self?: string; others: R[] }) {
  const [a, setA] = useState(self ?? ""), [b, setB] = useState(""), [kind, setKind] = useState<RiskLink["kind"]>("contagion"), [strength, setStrength] = useState("2");
  const add = () => {
    if (!a || !b || a === b) return;
    const dup = m.linkRows.some((l) => l.kind === kind && ((l.risk_a_id === a && l.risk_b_id === b) || (kind !== "aggravation" && l.risk_a_id === b && l.risk_b_id === a)));
    if (dup) return toast("Ce lien existe déjà");
    store.put("risk_links", { risk_a_id: a, risk_b_id: b, kind, strength: kind === "couverture" ? -1 : Number(strength), rationale: null }); setB("");
  };
  const all = self ? others : m.active;
  return (
    <div className="col" style={{ alignItems: "stretch", gap: 8 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {!self && <select className="input grow" value={a} onChange={(e) => setA(e.target.value)} aria-label="Risque A"><option value="">Risque A…</option>{all.map((r) => <option key={r.id} value={r.id}>{riskCode(r.code)} · {r.title}</option>)}</select>}
        <select className="input compact" value={kind} onChange={(e) => setKind(e.target.value as RiskLink["kind"])} aria-label="Type">
          <option value="contagion">Contagion</option><option value="aggravation">{self ? "Aggrave" : "Aggravation (A → B)"}</option><option value="couverture">Couverture</option>
        </select>
        <select className="input grow" value={b} onChange={(e) => setB(e.target.value)} aria-label="Risque lié"><option value="">{self ? "Avec le risque…" : "Risque B…"}</option>{all.filter((r) => r.id !== a).map((r) => <option key={r.id} value={r.id}>{riskCode(r.code)} · {r.title}</option>)}</select>
        {kind !== "couverture" && <Segmented value={strength} onChange={setStrength} options={[{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]} />}
        <button className="btn small" disabled={!a || !b} onClick={add}>Lier</button>
      </div>
    </div>
  );
}

// From the journal (server only: needs the network)
function HistoryList({ id }: { id: string }) {
  const { tz } = useHousehold();
  const [rows, setRows] = useState<{ id: number; at: string; action: string; data: Record<string, unknown> }[] | null>(null);
  useEffect(() => {
    let stop = false;
    void supabase.from("activity_log").select("id, at, action, data").eq("entity_type", "risks").eq("entity_id", id).order("at", { ascending: false }).limit(20)
      .then(({ data }) => { if (!stop) setRows((data as never) || []); });
    return () => { stop = true; };
  }, [id]);
  const NAMES: Record<string, string> = { title: "titre", p_gross: "probabilité", i_gross: "impact", description: "description", open_questions: "à préciser", subcategory_id: "sous-catégorie", archived: "archivage" };
  const stamp = (iso: string) => new Date(iso).toLocaleString("fr-CA", { timeZone: tz, day: "numeric", month: "short", year: "numeric" });
  return (
    <details className="card">
      <summary className="label">Historique</summary>
      {rows === null ? <span className="small muted">Chargement…</span> : !rows.length ? <span className="small muted">Rien encore (ou pas de réseau).</span> :
        <ul className="risk-history-list">{rows.map((r) => <li key={r.id} className="small"><span className="muted">{stamp(r.at)}</span> · {r.action === "create" ? "créé" : r.action === "update"
          ? Object.keys(r.data || {}).map((k) => NAMES[k] ? `${NAMES[k]}${k === "p_gross" || k === "i_gross" ? ` ${(r.data[k] as unknown[])[0]} → ${(r.data[k] as unknown[])[1]}` : ""}` : null).filter(Boolean).join(", ") || "modifié" : r.action}</li>)}</ul>}
    </details>
  );
}

export function NewRiskSheet({ m, onClose, onCreated }: { m: RiskModel; onClose: () => void; onCreated: (code: number) => void }) {
  const [title, setTitle] = useState(""), [sub, setSub] = useState(m.subcategories[0]?.id ?? ""), [p, setP] = useState(3), [i, setI] = useState(3);
  const create = () => {
    const code = Math.max(0, ...m.data.risks.map((r) => r.code)) + 1; // the server keeps it if still free, or gives the next
    store.put("risks", { code, title: title.trim(), subcategory_id: sub, p_gross: p, i_gross: i, description: null, open_questions: null, owner_id: null, sort_order: 0, archived: false });
    onCreated(code);
  };
  return (
    <Sheet title="Nouveau risque" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!title.trim() || !sub} onClick={create}>Ajouter</button></>}>
      <Field label="Titre"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="Sous-catégorie">
        <select className="input" value={sub} onChange={(e) => setSub(e.target.value)}>
          {m.families.map((f) => <optgroup key={f.id} label={f.title}>{m.subcategories.filter((s) => s.family_id === f.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>)}
        </select>
      </Field>
      <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
        <Stepper label="Probabilité (5 ans)" value={p} onChange={setP} hint={P_LABEL[p]} />
        <Stepper label="Impact" value={i} onChange={setI} hint={I_LABEL[i]} />
      </div>
      <p className="small muted" style={{ margin: 0 }}>Cotes brutes : sans aucune mesure. Score {p * i}.</p>
    </Sheet>
  );
}
