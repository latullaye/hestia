// The plan of measures: by status (en cours, à faire, en place, abandonnée), then by gain (what the measure would take
// off today's exposure if it were in place). A measure may become a chore of Hestia; when that chore is done, we ask
// before putting the measure in place.
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { type MitigationStatus, STATUS_LABEL, gain, mitigationCode, riskCode, score, total } from "@shared/risks.ts";
import { fmtDay } from "@shared/time.ts";
import { Empty, Field, MemberChips, Segmented, Sheet, toast } from "../components/ui";
import { useHousehold, useMembers, useTable, useToday } from "../lib/hooks";
import { addDays } from "../lib/domain";
import { Kpi, type RiskModel } from "../lib/risks";
import { DollarNote, GlossaryButton, useRiskDollars } from "../components/RiskDollars";
import { money } from "@shared/risk-var.ts";
import { useDesktop } from "../lib/desktop";
import { store } from "../lib/store";
import type { RiskMitigation } from "../lib/types";

const ORDER: MitigationStatus[] = ["en_cours", "a_faire", "en_place", "abandonnee"];
type Due = "all" | "late" | "30";
const fx = (p: number, i: number) => [p ? `P ${p}` : "", i ? `I ${i}` : ""].filter(Boolean).join(" ") || "prérequis";

export function RiskPlan({ m, onOpen }: { m: RiskModel; onOpen: (code: number) => void }) {
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers(), occurrences = useTable("chore_occurrences"), desk = useDesktop();
  const [status, setStatus] = useState<MitigationStatus | "all">("all"), [who, setWho] = useState<string[]>([]), [due, setDue] = useState<Due>("all");
  const [editing, setEditing] = useState<RiskMitigation | "new" | null>(null);
  const late = (x: RiskMitigation) => !!x.due_date && x.due_date < today && (x.status === "a_faire" || x.status === "en_cours");
  const { report } = useRiskDollars(m), usd = useMemo(() => new Map((report?.gains ?? []).map((g) => [g.id, g])), [report]);
  const gains = useMemo(() => new Map(m.mitigationRows.filter((x) => x.code != null).map((x) => [x.id, x.status === "en_place" || x.status === "abandonnee" ? 0 : gain(m.data, x.id)])), [m.data, m.mitigationRows]);
  const famOk = (x: RiskMitigation) => !m.prefs.families.length || m.effectRows.some((e) => e.mitigation_id === x.id && m.shown(m.riskById.get(e.risk_id) ?? { subcategory_id: "" }));
  const cards = m.mitigationRows.filter((x) => (status === "all" || x.status === status) && (!who.length || x.owner_ids.some((id) => who.includes(id))) && famOk(x)
    && (due === "all" || (due === "late" ? late(x) : !!x.due_date && x.due_date <= addDays(today, 30) && (x.status === "a_faire" || x.status === "en_cours"))))
    // by what the measure would take off the hard times (CVaR 95), then the expected loss, then the points
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (usd.get(b.id)?.cvar ?? 0) - (usd.get(a.id)?.cvar ?? 0)
      || (usd.get(b.id)?.el ?? 0) - (usd.get(a.id)?.el ?? 0) || (gains.get(a.id) ?? 0) - (gains.get(b.id) ?? 0) || (a.code ?? 0) - (b.code ?? 0));
  const now = total(score(m.data, "actuel")), target = total(score(m.data, "cible"));
  const inPlace = m.mitigationRows.filter((x) => x.status === "en_place").length;
  // A chore made from a measure, now done: ask before putting the measure in place
  const doneChores = m.mitigationRows.filter((x) => x.chore_occurrence_id && x.status !== "en_place" && occurrences.find((o) => o.id === x.chore_occurrence_id)?.status === "done");

  const makeChore = (x: RiskMitigation) => {
    // Seen by the whole family (kiosk included): a title that says nothing
    const o = store.put("chore_occurrences", { chore_id: null, title: `Plan des risques : ${mitigationCode(x.code ?? 0)}`, emoji: "list-checks", due_date: x.due_date && x.due_date > today ? x.due_date : today,
      due_until: null, time_of_day: "anytime", assignee_ids: x.owner_ids, status: "todo", done_by: null, done_at: null, note: null } as never);
    store.put("risk_mitigations", { ...x, chore_occurrence_id: o.id });
    toast("Tâche créée");
  };

  const card = (x: RiskMitigation) => {
    const g = gains.get(x.id) ?? 0, d = usd.get(x.id), mine = m.effectRows.filter((e) => e.mitigation_id === x.id);
          return (
            <div key={x.id} className={`card col risk-plan-card s-${x.status}`} style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <button type="button" className="grow plain-btn" onClick={() => setEditing(x)} style={{ textAlign: "left" }}>
                  <b>{mitigationCode(x.code ?? 0)}</b> · {x.title}{x.is_reserve && <span className="tag" style={{ marginLeft: 6 }}>réserve partagée</span>}
                </button>
                {d && Math.round(d.cvar / 1e3) > 0 ? <span className="gain" title="Ce que la mesure retirerait à la CVaR 95 actuelle (les coups durs), sur 5 ans">−{money(d.cvar)}</span>
                  : g < 0 && <span className="gain points" title="Ce que la mesure retirerait à l'exposition actuelle">{g} pts</span>}
              </div>
              {d && Math.round(d.cvar / 1e3) > 0 && <span className="tiny muted">Gain : CVaR 95 −{money(d.cvar)}, perte attendue −{money(d.el)}{g < 0 ? `, ${g} pts` : ""}</span>}
              <div className="chips">{mine.map((e) => { const r = m.riskById.get(e.risk_id); return r ? <button key={e.id} type="button" className="chip small" onClick={() => onOpen(r.code)}>{riskCode(r.code)} · {fx(e.delta_p, e.delta_i)}</button> : null; })}</div>
              <div className="row small" style={{ gap: 8, flexWrap: "wrap" }}>
                <select className="input compact" value={x.status} onChange={(e) => store.put("risk_mitigations", { ...x, status: e.target.value as MitigationStatus })} aria-label="Statut">
                  {ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
                <span className="muted">{x.owner_ids.length ? members.names(x.owner_ids) : "personne"}</span>
                {x.due_date && <span className={`tag ${late(x) ? "warn" : ""}`}>{late(x) ? "en retard · " : ""}{fmtDay(x.due_date)}</span>}
                {(x.status === "a_faire" || x.status === "en_cours") && !x.chore_occurrence_id && <button className="btn small" onClick={() => makeChore(x)}>Créer une tâche Hestia</button>}
                {x.chore_occurrence_id && <span className="tag accent">tâche créée</span>}
              </div>
            </div>
          );

  };
  return (
    <>
      <div className="card kpis">
        <Kpi label="En place" value={inPlace} /><Kpi label="Restantes" value={m.mitigationRows.filter((x) => x.status === "a_faire" || x.status === "en_cours").length} />
        {report && <Kpi label="CVaR 95 sur 5 ans" value={`${money(report.views.actuel.cvar95)} → ${money(report.views.cible.cvar95)}`} hint="actuelle → cible" />}
        <Kpi label="Exposition" value={`${now} → ${target}`} hint="points, actuelle → cible" />
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>Le gain d'une mesure : ce qu'elle retirerait à la CVaR 95 actuelle (la perte moyenne des 5 % pires cas sur 5 ans) si elle passait en place, puis à la perte attendue. Les points restent en petit.</p>
      {doneChores.map((x) => (
        <div key={x.id} className="card row" style={{ gap: 10 }}>
          <span className="grow small">La tâche de <b>{mitigationCode(x.code ?? 0)} · {x.title}</b> est faite. Passer la mesure en place ?</span>
          <button className="btn small primary" onClick={() => store.put("risk_mitigations", { ...x, status: "en_place" })}>En place</button>
        </div>
      ))}
      <Segmented value={status} onChange={setStatus} options={[{ value: "all", label: "Toutes" }, ...ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} />
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <MemberChips value={who} onChange={setWho} options={members.adults} none="Tous" />
        <Segmented value={due} onChange={setDue} options={[{ value: "all", label: "Toute échéance" }, { value: "late", label: "En retard" }, { value: "30", label: "30 jours" }]} />
      </div>
      <button className="btn" onClick={() => setEditing("new")}><Plus />Ajouter une mesure</button>
      {!cards.length && <Empty>Aucune mesure pour ces filtres.</Empty>}
      {desk && status === "all" ? (
        <div className="risk-kanban">
          {ORDER.map((st) => { const col = cards.filter((x) => x.status === st); return (
            <div key={st} className="kanban-col">
              <div className="kanban-head"><span className="label grow">{STATUS_LABEL[st]}</span><span className="tag">{col.length}</span></div>
              {col.map(card)}
              {!col.length && <span className="small muted">Aucune.</span>}
            </div>); })}
        </div>
      ) : (
      <div className="risk-cards">
        {cards.map(card)}
      </div>
      )}
      <div className="row" style={{ gap: 8, alignItems: "flex-end" }}><DollarNote /><GlossaryButton m={m} /></div>
      {editing && <MeasureSheet m={m} x={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function MeasureSheet({ m, x, onClose }: { m: RiskModel; x: RiskMitigation | null; onClose: () => void }) {
  const members = useMembers();
  const [title, setTitle] = useState(x?.title ?? ""), [statusV, setStatusV] = useState<MitigationStatus>(x?.status ?? "a_faire"), [owners, setOwners] = useState<string[]>(x?.owner_ids ?? []);
  const [dueV, setDueV] = useState(x?.due_date ?? ""), [reserve, setReserve] = useState(!!x?.is_reserve), [note, setNote] = useState(x?.note ?? ""), [desc, setDesc] = useState(x?.description ?? "");
  const [cost, setCost] = useState(x?.cost_estimate != null ? String(x.cost_estimate) : "");
  const save = () => {
    const row = store.put("risk_mitigations", { ...(x ?? { code: Math.max(0, ...m.mitigationRows.map((y) => y.code ?? 0)) + 1, chore_occurrence_id: null }), title: title.trim(), status: statusV, owner_ids: owners,
      due_date: dueV || null, is_reserve: reserve, note: note.trim() || null, description: desc.trim() || null, cost_estimate: cost ? Number(cost.replace(",", ".")) : null } as never);
    if (!x) toast(`${mitigationCode((row as RiskMitigation).code ?? 0)} ajoutée : lie-la à ses risques depuis leur fiche`);
    onClose();
  };
  return (
    <Sheet title={x ? `${mitigationCode(x.code ?? 0)} · ${x.title}` : "Nouvelle mesure"} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!title.trim()} onClick={save}>Enregistrer</button></>}>
      <Field label="Titre"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Statut"><Segmented value={statusV} onChange={setStatusV} options={ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} /></Field>
      <Field label="Responsables"><MemberChips value={owners} onChange={setOwners} options={members.adults} none="Personne" /></Field>
      <Field label="Échéance"><input className="input" type="date" value={dueV} onChange={(e) => setDueV(e.target.value)} /></Field>
      <label className="pref-row"><span className="grow col" style={{ gap: 1 }}><span>Réserve partagée</span><span className="small muted">Une ressource qui se consomme (coussin, fonds) : elle ne sert qu'une fois quand des risques liés arrivent ensemble.</span></span>
        <input type="checkbox" role="switch" className="toggle" checked={reserve} onChange={(e) => setReserve(e.target.checked)} /></label>
      <Field label="Coût estimé ($)"><input className="input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
      <Field label="Description"><textarea className="input" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
      <Field label="Note"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Sheet>
  );
}
