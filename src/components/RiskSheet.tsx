// The sheet of one risk: its scores from Brut to Cible (and adjusted, with the reasons), what can be changed, its
// measures and their effect, its links, its history. A side panel on a computer, a full sheet on a phone.
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { type MitigationStatus, type RiskNature, I_HINT, I_LABEL, NATURE_HINT, NATURE_LABEL, P_HINT, P_LABEL, STATUS_LABEL, ZONE_LABEL, mitigationCode, riskCode, score, zoneOf } from "@shared/risks.ts";
import { Field, Segmented, Sheet, confirmDialog, toast } from "./ui";
import { type RiskModel, RiskScores, familyLabel, saveRisk } from "../lib/risks";
import { useHousehold, useMembers, useToday } from "../lib/hooks";
import { fmtDay } from "@shared/time.ts";
import { MeasureSheet } from "../pages/RiskPlan";
import { RiskDollarsCard } from "./RiskDollars";
import { store } from "../lib/store";
import { supabase } from "../lib/supabase";
import type { Risk, RiskLink, RiskMitigation } from "../lib/types";

type R = Risk & { code: number };

// A rating as a slider (1 to 5): while it moves, the name and the mark of the value under the finger
// onChange may ask first (a promise): a « no » puts the slider back; nothing is asked twice while it waits
type OnRate = (n: number) => void | Promise<boolean>;
function Slider({ label, value, onChange, names, hints }: { label: string; value: number; onChange: OnRate; names: string[]; hints: string[] }) {
  const [v, setV] = useState(value), waiting = useRef(false);
  useEffect(() => setV(value), [value]);
  const commit = async (n: number) => {
    if (n === value || waiting.current) return;
    waiting.current = true;
    const ok = await onChange(n);
    waiting.current = false;
    if (ok === false) setV(value);
  };
  return (
    <label className="risk-slider">
      <span className="row" style={{ gap: 6, alignItems: "baseline" }}><span className="small muted">{label}</span><b>{v} · {names[v]}</b></span>
      <span className="tiny muted">{hints[v]}</span>
      <input type="range" min={1} max={5} step={1} value={v} aria-label={label} aria-valuetext={`${v}, ${names[v]}, ${hints[v]}`}
        onChange={(e) => setV(Number(e.target.value))} onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))} onBlur={(e) => commit(Number(e.target.value))} />
      <span className="ticks" aria-hidden>{[1, 2, 3, 4, 5].map((n) => <span key={n} className={n === v ? "on" : ""}>{n}</span>)}</span>
    </label>
  );
}
export function Rating({ p, i, onP, onI }: { p: number; i: number; onP: OnRate; onI: OnRate }) {
  return (
    <div className="col" style={{ gap: 10, alignItems: "stretch" }}>
      <Slider label="Probabilité (5 ans)" value={p} onChange={onP} names={P_LABEL} hints={P_HINT} />
      <Slider label="Impact" value={i} onChange={onI} names={I_LABEL} hints={I_HINT} />
      <span className="small">Score brut {p} × {i} = <span className={`zone-badge z-${zoneOf(p * i)}`}>{p * i} · {ZONE_LABEL[zoneOf(p * i)]}</span> <span className="muted">sans aucune mesure</span></span>
    </div>
  );
}
const DELTAS = [{ value: "0", label: "0" }, { value: "-1", label: "−1" }, { value: "-2", label: "−2" }];

export function RiskSheet({ m, risk, onClose, aside }: { m: RiskModel; risk: R; onClose: () => void; aside: boolean }) {
  const [confirm, setConfirm] = useState(false), [editing, setEditing] = useState<RiskMitigation | null>(null);
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers();
  // Every change here is asked first, with what it was and what it becomes
  const save = (patch: Partial<Risk>) => saveRisk(m, risk, patch);
  const saveText = async (el: HTMLInputElement | HTMLTextAreaElement, was: string, patch: Partial<Risk>) => { if (!(await save(patch))) el.value = was; };
  const mc = (x: RiskMitigation) => mitigationCode(x.code ?? 0), rc = riskCode(risk.code);
  const delta = (n: number) => (n ? `−${Math.abs(n)}` : "0");
  const setEffect = async (e: (typeof effects)[number]["e"], x: RiskMitigation, key: "delta_p" | "delta_i", n: number) => {
    const next = { ...e, [key]: n };
    const ok = await confirmDialog({ title: `Modifier l'effet de ${mc(x)} sur ${rc} ?`,
      changes: [{ label: key === "delta_p" ? "Sur la probabilité (P)" : "Sur l'impact (I)", from: delta(e[key]), to: delta(n) }],
      note: !next.delta_p && !next.delta_i ? "P et I à 0 : la mesure devient un prérequis de ce risque." : undefined });
    if (ok) store.put("risk_mitigation_effects", next);
  };
  const setStatus = async (x: RiskMitigation, status: MitigationStatus) => {
    const n = m.effectRows.filter((y) => y.mitigation_id === x.id).length;
    const ok = await confirmDialog({ title: `Changer le statut de ${mc(x)} ?`, changes: [{ label: x.title, from: STATUS_LABEL[x.status], to: STATUS_LABEL[status] }],
      note: n > 1 ? `Cette mesure compte pour ${n} risques : le changement vaut pour tous.` : undefined });
    if (ok) store.put("risk_mitigations", { ...x, status });
  };
  // Beside the screen on a computer: Escape closes it, as the sheet does on a phone
  useEffect(() => {
    if (!aside) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".backdrop") && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [aside, onClose]);
  const adj = score(m.data, m.prefs.view, true).find((s) => s.id === risk.id);
  const effects = m.effectRows.filter((e) => e.risk_id === risk.id).map((e) => ({ e, x: m.mitigationRows.find((y) => y.id === e.mitigation_id)! })).filter((y) => y.x);
  const links = m.linkRows.filter((l) => l.risk_a_id === risk.id || l.risk_b_id === risk.id);
  const others = m.active.filter((r) => r.id !== risk.id);
  const body: ReactNode = (
    <div className="risk-sheet">
      <RiskScores m={m} id={risk.id} />
      {adj && adj.reasons.length > 0 && <ul className="risk-reasons">{adj.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {risk.archived && <p className="tag warn" style={{ alignSelf: "flex-start" }}>Archivé</p>}
      <RiskDollarsCard key={risk.id} m={m} risk={risk} />
      <div className="card flush list">
        <div className="head row" style={{ gap: 8 }}><span className="label grow">Mesures de mitigation ({effects.length})</span>
          <span className="tiny muted">{effects.filter(({ x }) => x.status === "en_place").length} en place</span></div>
        {!effects.length && <div className="small muted">Aucune mesure ne protège encore ce risque.</div>}
        {effects.map(({ e, x }) => {
          const alsoFor = m.effectRows.filter((y) => y.mitigation_id === x.id && y.risk_id !== risk.id).map((y) => m.riskById.get(y.risk_id)?.code).filter(Boolean);
          const late = !!x.due_date && x.due_date < today && (x.status === "a_faire" || x.status === "en_cours");
          return (
            <div key={e.id} className="col risk-measure" style={{ alignItems: "stretch", gap: 6 }}>
              <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <button type="button" className="plain-btn grow" style={{ textAlign: "left" }} onClick={() => setEditing(x)}>
                  <b>{mitigationCode(x.code ?? 0)}</b> · {x.title}{x.is_reserve ? <span className="tag" style={{ marginLeft: 6 }}>réserve</span> : null}
                </button>
                <select className="input compact" value={x.status} onChange={(ev) => void setStatus(x, ev.target.value as MitigationStatus)} aria-label="Statut">
                  {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span className="tiny muted grow">{x.owner_ids.length ? members.names(x.owner_ids) : "Personne"}{x.due_date ? <> · <span className={late ? "late" : ""}>{late ? "en retard, " : "échéance "}{fmtDay(x.due_date)}</span></> : ""}
                  {alsoFor.length > 0 ? ` · protège aussi ${alsoFor.map((c) => riskCode(c!)).join(", ")}` : ""}</span>
                <button type="button" className="btn small" onClick={() => setEditing(x)}>Suivi</button>
                {/* asked first: a tap next to « Suivi » once took effects away unnoticed (prerequisites included) */}
                <button type="button" className="btn small" onClick={async () => {
                  const ok = await confirmDialog({ title: `Retirer ${mc(x)} de ${rc} ?`, ok: "Retirer", danger: true,
                    changes: [{ label: `${mc(x)} · ${x.title}`, from: `P ${delta(e.delta_p)}, I ${delta(e.delta_i)}${!e.delta_p && !e.delta_i ? " (prérequis)" : ""}`, to: "ne compte plus pour ce risque" }],
                    note: "La mesure reste au plan, avec ses effets sur les autres risques." });
                  if (!ok) return;
                  store.remove("risk_mitigation_effects", e.id); toast(`${mc(x)} ne protège plus ce risque`);
                }}>Retirer</button>
              </div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <span className="tiny muted">Effet sur ce risque · P</span><Segmented value={String(e.delta_p)} onChange={(v) => void setEffect(e, x, "delta_p", Number(v))} options={DELTAS} />
                <span className="tiny muted">I</span><Segmented value={String(e.delta_i)} onChange={(v) => void setEffect(e, x, "delta_i", Number(v))} options={DELTAS} />
              </div>
            </div>
          );
        })}
        <AddMeasure m={m} riskId={risk.id} />
      </div>

      <div className="card col" style={{ gap: 8, alignItems: "stretch" }}>
        <span className="label">Cotation brute</span>
        <Rating p={risk.p_gross} i={risk.i_gross} onP={(n) => save({ p_gross: n })} onI={(n) => save({ i_gross: n })} />
      </div>
      <details className="card" open={!risk.description}>
        <summary className="label">Détails</summary>
        <div className="col" style={{ gap: 12, marginTop: 10, alignItems: "stretch" }}>
      <Field label="Titre"><input className="input" defaultValue={risk.title} key={`t${risk.id}`} onBlur={(e) => { const v = e.target.value.trim(); if (!v) e.target.value = risk.title; else if (v !== risk.title) void saveText(e.target, risk.title, { title: v }); }} /></Field>
      <Field label="Sous-catégorie">
        <select className="input" value={risk.subcategory_id} onChange={(e) => void save({ subcategory_id: e.target.value })}>
          {m.families.map((f) => <optgroup key={f.id} label={f.title}>{m.subcategories.filter((s) => s.family_id === f.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>)}
        </select>
      </Field>
      <Field label="Nature" hint={`${NATURE_LABEL[risk.nature ?? "evenement"]} : ${NATURE_HINT[risk.nature ?? "evenement"]}.`}>
        <select className="input" value={risk.nature ?? "evenement"} onChange={(e) => void save({ nature: e.target.value as RiskNature })}>
          {(Object.keys(NATURE_LABEL) as RiskNature[]).map((k) => <option key={k} value={k}>{NATURE_LABEL[k]}</option>)}
        </select>
      </Field>
      <Field label="Description"><textarea className="input" rows={4} defaultValue={risk.description ?? ""} key={`d${risk.id}`} onBlur={(e) => e.target.value !== (risk.description ?? "") && void saveText(e.target, risk.description ?? "", { description: e.target.value.trim() || null })} /></Field>
      <Field label="À préciser"><textarea className="input" rows={2} defaultValue={risk.open_questions ?? ""} key={`q${risk.id}`} onBlur={(e) => e.target.value !== (risk.open_questions ?? "") && void saveText(e.target, risk.open_questions ?? "", { open_questions: e.target.value.trim() || null })} /></Field>

        </div>
      </details>

      <div className="card flush list">
        <div className="head"><span className="label">Corrélations</span></div>
        {links.map((l) => <LinkRow key={l.id} m={m} l={l} self={risk.id} />)}
        <AddLink m={m} self={risk.id} others={others} />
      </div>

      <HistoryList id={risk.id} />
      {confirm ? (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn grow" onClick={() => setConfirm(false)}>Garder</button>
          <button className="btn danger grow" onClick={() => { store.put("risks", { ...risk, archived: !risk.archived }); setConfirm(false); toast(risk.archived ? "Risque rétabli" : "Risque archivé"); if (!risk.archived) onClose(); }}>{risk.archived ? "Confirmer : rétablir" : "Confirmer l'archivage"}</button>
        </div>
      ) : <button className="btn danger" onClick={() => setConfirm(true)}>{risk.archived ? "Rétablir" : "Archiver"}</button>}
      {editing && <MeasureSheet m={m} x={editing} onClose={() => setEditing(null)} />}
    </div>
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

// Add a measure to this risk: one already in the plan, or a new one; with its effect here (P and I: 0, −1, −2)
function AddMeasure({ m, riskId }: { m: RiskModel; riskId: string }) {
  const [pick, setPick] = useState(""), [title, setTitle] = useState(""), [dp, setDp] = useState("0"), [di, setDi] = useState("-1");
  const linked = new Set(m.effectRows.filter((e) => e.risk_id === riskId).map((e) => e.mitigation_id));
  const choices = m.mitigationRows.filter((x) => !linked.has(x.id)).sort((a, b) => (a.code ?? 0) - (b.code ?? 0));
  const ready = pick === "new" ? !!title.trim() : !!pick;
  const add = () => {
    let id = pick;
    if (pick === "new") {
      id = store.put("risk_mitigations", { code: Math.max(0, ...m.mitigationRows.map((y) => y.code ?? 0)) + 1, title: title.trim(), description: null, status: "a_faire",
        owner_ids: [], due_date: null, is_reserve: false, cost_estimate: null, note: null, chore_occurrence_id: null }).id;
    }
    store.put("risk_mitigation_effects", { mitigation_id: id, risk_id: riskId, delta_p: Number(dp), delta_i: Number(di) });
    setPick(""); setTitle(""); setDp("0"); setDi("-1");
  };
  return (
    <div className="col risk-add-measure" style={{ alignItems: "stretch", gap: 8 }}>
      <span className="small" style={{ fontWeight: 700 }}>Ajouter une mesure</span>
      <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Mesure à ajouter">
        <option value="">Choisir une mesure du plan…</option>
        <option value="new">Nouvelle mesure…</option>
        {choices.map((x) => <option key={x.id} value={x.id}>{mitigationCode(x.code ?? 0)} · {x.title} ({STATUS_LABEL[x.status].toLowerCase()})</option>)}
      </select>
      {pick === "new" && <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre de la nouvelle mesure (à faire)" autoFocus />}
      {pick && (
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <span className="small muted">Effet · P</span><Segmented value={dp} onChange={setDp} options={DELTAS} />
          <span className="small muted">I</span><Segmented value={di} onChange={setDi} options={DELTAS} />
          <button className="btn small primary" disabled={!ready} onClick={add}><Plus />Ajouter</button>
        </div>
      )}
      {pick && <span className="tiny muted">Prévention : baisse la probabilité (P). Protection : baisse l'impact (I). Les deux à 0 : un prérequis.</span>}
    </div>
  );
}

const KIND: Record<string, string> = { contagion: "Contagion", aggravation: "Aggravation", couverture: "Couverture" };
export function LinkRow({ m, l, self }: { m: RiskModel; l: RiskLink; self?: string }) {
  const a = m.riskById.get(l.risk_a_id), b = m.riskById.get(l.risk_b_id);
  const named = `${riskCode(a?.code ?? 0)} ${l.kind === "aggravation" ? "aggrave" : l.kind === "contagion" ? "et" : "compense"} ${riskCode(b?.code ?? 0)}`;
  const ask = (title: string, label: string, from: string, to: string, danger?: boolean) =>
    confirmDialog({ title, changes: [{ label, from, to }], ok: danger ? "Retirer" : "Enregistrer", danger });
  const label = self ? (l.kind === "aggravation" ? (l.risk_a_id === self ? `aggrave ${riskCode(b?.code ?? 0)}` : `aggravé par ${riskCode(a?.code ?? 0)}`) : `${KIND[l.kind].toLowerCase()} avec ${riskCode((l.risk_a_id === self ? b : a)?.code ?? 0)}`)
    : `${riskCode(a?.code ?? 0)} ${l.kind === "aggravation" ? "aggrave" : l.kind === "contagion" ? "↔" : "compense"} ${riskCode(b?.code ?? 0)}`;
  return (
    <div className="col" style={{ alignItems: "stretch", gap: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="grow"><b>{label}</b>{self && <span className="tiny muted"> · {(l.risk_a_id === self ? b : a)?.title}</span>}</span>
        {l.kind !== "couverture" && <Segmented value={String(l.strength)} onChange={async (v) => { if (await ask(`Modifier le lien ${named} ?`, `${KIND[l.kind]} · force`, String(l.strength), v)) store.put("risk_links", { ...l, strength: Number(v) }); }} options={[{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]} />}
        <button type="button" className="icon-btn plain" aria-label="Retirer le lien" onClick={async () => { if (await ask(`Retirer le lien ${named} ?`, KIND[l.kind], `force ${Math.abs(l.strength)}${l.rationale ? ` · ${l.rationale}` : ""}`, "retiré", true)) store.remove("risk_links", l.id); }}><X /></button>
      </div>
      <input className="input compact" defaultValue={l.rationale ?? ""} key={l.id} placeholder="Raison" onBlur={async (e) => {
        const el = e.target, v = el.value.trim() || null;
        if (v === (l.rationale ?? null)) return;
        if (await ask(`Modifier le lien ${named} ?`, "Raison", l.rationale ?? "(vide)", v ?? "(vide)")) store.put("risk_links", { ...l, rationale: v }); else el.value = l.rationale ?? "";
      }} />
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
        {!self && <select className="input grow link-pick" value={a} onChange={(e) => setA(e.target.value)} aria-label="Risque A"><option value="">Risque A…</option>{all.map((r) => <option key={r.id} value={r.id}>{riskCode(r.code)} · {r.title}</option>)}</select>}
        <select className="input compact" value={kind} onChange={(e) => setKind(e.target.value as RiskLink["kind"])} aria-label="Type">
          <option value="contagion">Contagion</option><option value="aggravation">{self ? "Aggrave" : "Aggravation (A → B)"}</option><option value="couverture">Couverture</option>
        </select>
        <select className="input grow link-pick" value={b} onChange={(e) => setB(e.target.value)} aria-label="Risque lié"><option value="">{self ? "Avec le risque…" : "Risque B…"}</option>{all.filter((r) => r.id !== a).map((r) => <option key={r.id} value={r.id}>{riskCode(r.code)} · {r.title}</option>)}</select>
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
    store.put("risks", { code, title: title.trim(), subcategory_id: sub, p_gross: p, i_gross: i, nature: "evenement", description: null, open_questions: null, owner_id: null, sort_order: 0, archived: false });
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
      <Rating p={p} i={i} onP={setP} onI={setI} />
    </Sheet>
  );
}
