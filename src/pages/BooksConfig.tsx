// Immeuble › Configuration, as the former app had it: the units and where they are in the drawing, the chart of
// accounts, the bank's rules, the fiscal years (closing one locks its entries), the allocation keys, the bank accounts,
// the documents kept, and the check against the former app. One subject at a time (?vue=).
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type BankRule, type RuleAllocation, type RuleTemplate, describeTemplate, matchRule } from "@shared/bank.ts";
import { type AccountKind, trialBalance } from "@shared/ledger.ts";
import { AccountPicker, KIND_LABELS, fold, pickable } from "../components/AccountPicker";
import { AllocationKeys } from "../components/AllocationKeys";
import { AllocationPicker } from "../components/AllocationPicker";
import { BuildingPlan } from "../components/BuildingPlan";
import { DocumentsCard } from "../components/DocumentsCard";
import { Empty, Field, Segmented, Sheet, confirmDialog, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { overlaps, planOf } from "../lib/building-plan";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { useHousehold, useMembers, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";
import type { BuildingUnitRow, LedgerAccountRow } from "../lib/types";
import { BriqueCheck } from "./Building";

const VIEWS = [["logements", "Logements"], ["comptes", "Plan comptable"], ["regles", "Règles de banque"], ["exercices", "Exercices"],
  ["cles", "Clés de répartition"], ["banques", "Comptes bancaires"], ["pieces", "Pièces"], ["brique", "Reprise de Brique"]] as const;
type View = (typeof VIEWS)[number][0];
export const configLabel = (v: string | null) => VIEWS.find(([k]) => k === v)?.[1] ?? null;

export function ConfigView({ buildingId }: { buildingId: string }) {
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.some(([k]) => k === params.get("vue")) ? params.get("vue") : "logements") as View;
  const go = (v: View) => { const p = new URLSearchParams(params); p.set("vue", v); setParams(p, { replace: true }); };
  return (
    <>
      <div className="tabs-scroll"><Segmented value={view} onChange={go} options={VIEWS.map(([value, label]) => ({ value, label }))} /></div>
      {view === "logements" ? <Units buildingId={buildingId} /> : view === "comptes" ? <Accounts buildingId={buildingId} /> : view === "regles" ? <Rules buildingId={buildingId} />
        : view === "exercices" ? <Years buildingId={buildingId} /> : view === "cles" ? <AllocationKeys buildingId={buildingId} /> : view === "banques" ? <Banks buildingId={buildingId} />
        : view === "pieces" ? <DocumentsCard buildingId={buildingId} /> : <BriqueCheck id={buildingId} />}
    </>
  );
}

// ---------- The units, and their place in the drawing ----------
const FLOORS = [1, 2, 3, 4, 5, 6];
const floorName = (f: number) => (f === 1 ? "Rez-de-chaussée" : `${f}e étage`);

function Units({ buildingId }: { buildingId: string }) {
  const units = useTable("building_units").filter((u) => u.building_id === buildingId).sort((a, b) => a.sort_order - b.sort_order);
  const [edit, setEdit] = useState<Partial<BuildingUnitRow> | null>(null);
  const live = units.filter((u) => u.active), plan = planOf(live), clash = overlaps(plan);
  const placed = live.some((u) => u.plan_floor);
  const place = (u: BuildingUnitRow, o: Partial<BuildingUnitRow>) => store.put("building_units", { id: u.id, ...o });
  const fix = () => { for (const c of plan.cells) store.put("building_units", { id: c.unit.id, plan_floor: c.floor, plan_col: c.col, plan_span: c.span }); toast("Places enregistrées"); };
  return (
    <>
      <BuildingPlan buildingId={buildingId} compact />
      {clash.length > 0 && <p className="small" style={{ color: "var(--danger)" }}>{clash.map(([a, b]) => `${a.code} et ${b.code}`).join(", ")} occupent la même place.</p>}
      <div className="card flush books-table">
        <table>
          <thead><tr><th className="left">Logement</th><th className="left">Occupé par</th><th className="left">Étage</th><th className="left">Colonne</th><th className="left">Largeur</th><th /></tr></thead>
          <tbody>{units.map((u) => (
            <tr key={u.id}>
              <td className="left" data-label="Logement"><b>{u.code}</b>{u.label ? <span className="muted"> · {u.label}</span> : null}{!u.active && <span className="tag" style={{ marginLeft: 6 }}>Inactif</span>}</td>
              <td className="left" data-label="Occupé par">{u.owner_occupied ? "La famille (non déductible)" : "Locataires"}</td>
              <td className="left" data-label="Étage"><select className="input compact" aria-label={`Étage du ${u.code}`} value={u.plan_floor ?? ""}
                onChange={(e) => place(u, e.target.value ? { plan_floor: Number(e.target.value), plan_col: u.plan_col ?? 1 } : { plan_floor: null, plan_col: null })}>
                <option value="">Placé par l'app</option>{FLOORS.map((f) => <option key={f} value={f}>{floorName(f)}</option>)}</select></td>
              <td className="left" data-label="Colonne"><select className="input compact" aria-label={`Colonne du ${u.code}`} value={u.plan_col ?? ""} disabled={!u.plan_floor}
                onChange={(e) => place(u, { plan_col: Number(e.target.value), plan_span: Math.min(u.plan_span ?? 1, 9 - Number(e.target.value)) })}>
                {!u.plan_floor && <option value="" />}{[1, 2, 3, 4].map((c) => <option key={c} value={c}>{c === 1 ? "1 (à gauche)" : c}</option>)}</select></td>
              <td className="left" data-label="Largeur"><select className="input compact" aria-label={`Largeur du ${u.code}`} value={u.plan_span ?? 1} disabled={!u.plan_floor}
                onChange={(e) => place(u, { plan_span: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((c) => <option key={c} value={c}>{plural(c, "colonne")}</option>)}</select></td>
              <td><button className="btn small" onClick={() => setEdit(u)}>Modifier</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn" onClick={() => setEdit({ building_id: buildingId, owner_occupied: false, active: true, sort_order: (units.at(-1)?.sort_order ?? 0) + 1 })}><Plus />Logement</button>
        {!placed && live.length > 0 && <button className="btn" onClick={fix}>Garder ces places pour les ajuster</button>}
      </div>
      <p className="small muted">Sans place donnée, le dessin met deux logements par étage, du haut vers le bas dans l'ordre, et le dernier seul au
        rez-de-chaussée. L'étage 1 est le rez-de-chaussée, la colonne 1 est à gauche ; un logement qui fait toute la largeur prend toutes les colonnes.</p>
      {edit && <UnitSheet unit={edit} taken={units.filter((u) => u.id !== edit.id).map((u) => u.code.toLowerCase())} onClose={() => setEdit(null)} />}
    </>
  );
}

function UnitSheet({ unit, taken, onClose }: { unit: Partial<BuildingUnitRow>; taken: string[]; onClose: () => void }) {
  const [f, setF] = useState(unit);
  const code = f.code?.trim() ?? "", ok = !!code && !taken.includes(code.toLowerCase());
  const save = () => { store.put("building_units", { ...f, code, label: f.label?.trim() || null, note: f.note?.trim() || null } as BuildingUnitRow); toast("Logement enregistré"); onClose(); };
  return (
    <Sheet title={f.id ? `Logement ${unit.code}` : "Nouveau logement"} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>}>
      <Field label="Code" hint={f.id ? "Les règles de banque et les écritures reprises nomment le logement par ce code : le changer, c'est les changer aussi." : "Ce que la famille l'appelle : un numéro de porte, « A », « rez »."}>
        <input className="input" value={f.code ?? ""} disabled={!!f.id} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
      <Field label="Description"><input className="input" value={f.label ?? ""} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!f.owner_occupied} onChange={(e) => setF({ ...f, owner_occupied: e.target.checked })} />
        <span>La famille y habite (sa part n'est pas déductible)</span></label>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active ?? true} onChange={(e) => setF({ ...f, active: e.target.checked })} />
        <span>Actif (un logement inactif garde son passé, ne reçoit plus de part)</span></label>
      <Field label="Ordre"><input type="number" className="input" style={{ width: 90 }} value={f.sort_order ?? 0} onChange={(e) => setF({ ...f, sort_order: Number(e.target.value) })} /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}

// ---------- The chart of accounts ----------
const KIND_ORDER: AccountKind[] = ["actif", "passif", "capitaux", "revenu", "depense"];

function Accounts({ buildingId }: { buildingId: string }) {
  const accounts = useTable("ledger_accounts"), all = useTable("journal_entries"), members = useMembers();
  const { tz } = useHousehold(), today = useToday(tz);
  const entries = useMemo(() => all.filter((e) => e.building_id === buildingId), [all, buildingId]);
  const balances = useMemo(() => new Map(trialBalance(entries, accounts, { to: today }).map((r) => [r.account.id, r.balance])), [entries, accounts, today]);
  const used = useMemo(() => { const n = new Map<string, number>(); for (const e of entries) for (const l of e.lines) n.set(l.account_id, (n.get(l.account_id) ?? 0) + 1); return n; }, [entries]);
  const [q, setQ] = useState(""), [withOld, setWithOld] = useState(false), [edit, setEdit] = useState<Partial<LedgerAccountRow> | null>(null);
  // Inactive accounts keep the past of the books: out of the way until asked for, or searched
  const hidden = accounts.filter((a) => !a.active).length;
  const shown = accounts.filter((a) => (q ? fold(`${a.code} ${a.name} ${a.note ?? ""}`).includes(fold(q.trim())) : a.active || withOld)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  return (
    <>
      <div className="filters">
        <label className="filter grow"><span>Chercher</span><input className="input" value={q} placeholder="Code, nom ou usage" onChange={(e) => setQ(e.target.value)} /></label>
        <button className="btn" onClick={() => setEdit({ kind: "depense", allocatable: true, active: true })}><Plus />Compte</button>
      </div>
      {hidden > 0 && !q && <div className="row"><span className="grow small muted">{plural(accounts.length - hidden, "compte")} à choisir. {plural(hidden, "compte inactif garde le passé et compte", "comptes inactifs gardent le passé et comptent")} toujours dans les rapports.</span>
        <button className="btn small" aria-pressed={withOld} onClick={() => setWithOld(!withOld)}>{withOld ? "Cacher les inactifs" : "Montrer les inactifs"}</button></div>}
      {KIND_ORDER.map((k) => {
        const rows = shown.filter((a) => a.kind === k);
        if (!rows.length) return null;
        return (
          <div key={k} className="card flush books-table">
            <table>
              <thead><tr><th className="left">{KIND_LABELS[k]}</th><th className="left">{k === "capitaux" ? "Appartient à" : "Réparti entre les logements"}</th><th>Écritures</th><th>Solde au {today}</th><th /></tr></thead>
              <tbody>{rows.map((a) => (
                <tr key={a.id} className={a.active ? undefined : "muted"}>
                  <td className="left" data-label="Compte"><b className="num">{a.code}</b> {a.name}{!a.active && <span className="tag" style={{ marginLeft: 6 }}>Inactif</span>}{a.note && <div className="small muted" style={{ whiteSpace: "normal", maxWidth: 520 }}>{a.note}</div>}</td>
                  <td className="left" data-label={k === "capitaux" ? "Appartient à" : "Réparti"}>{k === "capitaux" ? (a.owner_id ? members.byId.get(a.owner_id)?.name ?? "Ancien membre" : "Commun") : a.allocatable ? "Oui" : ""}</td>
                  <td data-label="Écritures" className="num">{used.get(a.id) ?? ""}</td>
                  <td data-label="Solde" className="num"><Drill to={booksPath.ledger({ compte: a.code, au: today })}>{money(balances.get(a.id) ?? 0)}</Drill></td>
                  <td><button className="btn small" onClick={() => setEdit(a)}>Modifier</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        );
      })}
      {!shown.length && <Empty>Aucun compte.</Empty>}
      {edit && <AccountSheet account={edit} used={edit.id ? used.get(edit.id) ?? 0 : 0} taken={accounts.filter((a) => a.id !== edit.id).map((a) => a.code)} onClose={() => setEdit(null)} />}
    </>
  );
}

function AccountSheet({ account, used, taken, onClose }: { account: Partial<LedgerAccountRow>; used: number; taken: string[]; onClose: () => void }) {
  const [f, setF] = useState(account);
  const code = f.code?.trim() ?? "", name = f.name?.trim() ?? "";
  const why = !/^[0-9A-Za-z.-]{1,12}$/.test(code) ? "Un code de 1 à 12 chiffres ou lettres." : taken.includes(code) ? "Ce code est déjà pris." : !name ? "Un nom." : null;
  const adults = useMembers().adults;
  const save = () => {
    store.put("ledger_accounts", { ...f, code, name, parent_id: f.parent_id ?? null, owner_id: f.kind === "capitaux" ? f.owner_id ?? null : null, note: f.note?.trim() || null } as LedgerAccountRow);
    toast("Compte enregistré"); onClose();
  };
  return (
    <Sheet title={f.id ? `${account.code} ${account.name}` : "Nouveau compte"} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!!why} onClick={save}>Enregistrer</button>}>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Code" hint={f.id ? "Les règles et les factures nomment le compte par son code : il ne change plus." : undefined}>
          <input className="input num" style={{ width: 120 }} value={f.code ?? ""} disabled={!!f.id} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Nature"><select className="input" value={f.kind} disabled={!!f.id && used > 0} onChange={(e) => setF({ ...f, kind: e.target.value as AccountKind })}>
          {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select></Field>
      </div>
      <Field label="Nom"><input className="input" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {f.kind === "capitaux" && (
        <Field label="Appartient à" hint="Sa mise de fonds, ses contributions. Le reste des capitaux (contributions conjointes, résultats) se partage à parts égales entre les propriétaires.">
          <select className="input" value={f.owner_id ?? ""} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
            <option value="">Personne en particulier (commun)</option>
            {adults.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></Field>)}
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!f.allocatable} onChange={(e) => setF({ ...f, allocatable: e.target.checked })} />
        <span>Se répartit entre les logements (revenus et dépenses, en général)</span></label>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active ?? true} onChange={(e) => setF({ ...f, active: e.target.checked })} />
        <span>Actif (un compte inactif garde son passé et n'est plus proposé)</span></label>
      {f.id && used > 0 && <p className="small muted">{plural(used, "ligne d'écriture", "lignes d'écritures")} sur ce compte : sa nature ne change plus. Changer « réparti »
        vaut pour les écritures à venir ; celles qui existent gardent leur répartition.</p>}
      {why && code && <p className="small" style={{ color: "var(--danger)" }}>{why}</p>}
      <Field label="À quoi il sert" hint="Affiché sous son nom ; ses mots servent aussi à le trouver en tapant (« plombier », « peinture »)."><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}

// ---------- The bank's rules ----------
// The accounts a rule names already
const held = (t?: RuleTemplate) => (t ? Object.values(t).filter((v): v is string => typeof v === "string") : []);
const MATCH = { contains: "contient", exact: "est exactement", regex: "correspond à l'expression" } as const;

function Rules({ buildingId }: { buildingId: string }) {
  const rules = useTable("bank_rules").filter((r) => r.building_id === buildingId).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const accounts = useTable("ledger_accounts"), keys = useTable("allocation_keys");
  const banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId);
  const lines = useTable("bank_transactions").filter((t) => !t.deleted_at && banks.some((b) => b.id === t.bank_account_id));
  const [edit, setEdit] = useState<Partial<BankRule> | null>(null);
  // How many lines each rule takes, as they are tried in order: a rule that takes none is never reached
  const takes = useMemo(() => { const n = new Map<string, number>(); for (const t of lines) { const r = matchRule(t.description, rules); if (r) n.set(r.id, (n.get(r.id) ?? 0) + 1); } return n; }, [lines, rules]);
  return (
    <>
      <div className="row"><span className="grow small muted">Les règles s'essaient dans l'ordre de leur priorité (la plus petite d'abord) ; la première qui reconnaît la description propose l'écriture.</span>
        <button className="btn" onClick={() => setEdit({ building_id: buildingId, match: "contains", priority: 100, active: true, template: { account: "" } })}><Plus />Règle</button></div>
      <div className="card flush books-table">
        <table>
          <thead><tr><th>Priorité</th><th className="left">Quand la description</th><th className="left">Classer en</th><th>Lignes</th><th /></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.id} className={r.active ? undefined : "muted"}>
              <td data-label="Priorité" className="num">{r.priority}</td>
              <td className="left" data-label="Quand">{MATCH[r.match]} <code>{r.pattern}</code>{!r.active && <span className="tag" style={{ marginLeft: 6 }}>Inactive</span>}</td>
              <td className="left" data-label="Classer en">{describeTemplate(r.template, accounts, keys)}</td>
              <td data-label="Lignes" className="num">{takes.get(r.id) ?? 0}</td>
              <td><button className="btn small" onClick={() => setEdit(r)}>Modifier</button></td>
            </tr>
          ))}</tbody>
        </table>
        {!rules.length && <Empty>Aucune règle.</Empty>}
      </div>
      {edit && <RuleSheet rule={edit} lines={lines} rules={rules} onClose={() => setEdit(null)} />}
    </>
  );
}

function RuleSheet({ rule, lines, rules, onClose }: { rule: Partial<BankRule>; lines: { description: string }[]; rules: BankRule[]; onClose: () => void }) {
  const accounts = pickable(useTable("ledger_accounts"), held(rule.template)), units = useTable("building_units"), keys = useTable("allocation_keys");
  const [f, setF] = useState(rule), t = f.template ?? { account: "" };
  const kind = t.kind ?? "account", set = (template: RuleTemplate) => setF({ ...f, template });
  const acc = (code: string | undefined) => accounts.find((a) => a.code === code);
  let bad: string | null = null;
  if (f.match === "regex") { try { new RegExp(f.pattern ?? ""); } catch { bad = "Expression invalide."; } }
  const complete = kind === "rent" ? !!(t as { unit?: string }).unit : kind === "mortgage" ? !!acc((t as { interest: string }).interest) && !!acc((t as { capital: string }).capital) : !!acc((t as { account: string }).account);
  const ok = !!f.pattern?.trim() && !bad && complete && Number.isFinite(f.priority);
  // What it would take now, before the other rules (a test, nothing is classed)
  const trial = { ...f, id: f.id ?? "essai", name: f.name || f.pattern || "", pattern: f.pattern ?? "", active: true } as BankRule;
  const hits = ok ? lines.filter((l) => matchRule(l.description, [trial])) : [];
  const first = ok ? lines.filter((l) => matchRule(l.description, [...rules.filter((r) => r.id !== f.id), trial])?.id === trial.id).length : 0;
  const save = () => { store.put("bank_rules", { ...f, name: (f.name?.trim() || f.pattern!.trim()).slice(0, 60), pattern: f.pattern!.trim(), note: (f as { note?: string }).note?.trim() || null } as BankRule); toast("Règle enregistrée"); onClose(); };
  const split = (s: RuleAllocation | undefined, onChange: (s: RuleAllocation) => void, buildingId: string) =>
    <AllocationPicker value={s ?? "all"} onChange={(x) => onChange(x as RuleAllocation)} units={units} keys={keys} buildingId={buildingId} noAmounts />;
  return (
    <Sheet title={f.id ? `Règle « ${rule.name} »` : "Nouvelle règle"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={async () => { if (await confirmDialog({ title: "Retirer cette règle ?", ok: "Retirer", danger: true, changes: [{ label: "Règle", from: rule.name ?? "", to: "Retirée" }], note: "Les lignes déjà classées le restent." })) { store.remove("bank_rules", f.id!); onClose(); } }}>Retirer</button>}
        <button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>
      </>}>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Quand la description"><select className="input" value={f.match} onChange={(e) => setF({ ...f, match: e.target.value as BankRule["match"] })}>
          {Object.entries(MATCH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Priorité" hint="Plus petite : essayée d'abord."><input type="number" className="input" style={{ width: 100 }} value={f.priority ?? 100} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></Field>
      </div>
      <Field label={f.match === "regex" ? "Expression" : "Texte"} hint="Les majuscules ne comptent pas."><input className="input" value={f.pattern ?? ""} onChange={(e) => setF({ ...f, pattern: e.target.value })} /></Field>
      {bad && <p className="small" style={{ color: "var(--danger)" }}>{bad}</p>}
      <Field label="Nom"><input className="input" value={f.name ?? ""} placeholder={f.pattern} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Classer comme"><select className="input" value={kind} onChange={(e) => set(e.target.value === "rent" ? { kind: "rent", unit: "" } : e.target.value === "mortgage" ? { kind: "mortgage", interest: "5100", capital: "2300" } : { account: "" })}>
        <option value="account">Un compte</option><option value="rent">Le loyer d'un logement</option><option value="mortgage">Un versement hypothécaire (intérêts et capital)</option></select></Field>
      {kind === "account" && (() => { const a = t as { account: string; allocation?: RuleAllocation }; return <>
        <Field label="Compte"><AccountPicker accounts={accounts} value={a.account} onChange={(v) => set({ ...a, account: v })} /></Field>
        {acc(a.account)?.allocatable && split(a.allocation, (s) => set({ ...a, allocation: s }), f.building_id!)}</>; })()}
      {kind === "rent" && (() => { const r = t as { kind: "rent"; unit: string }; return (
        <Field label="Logement"><select className="input" value={r.unit} onChange={(e) => set({ ...r, unit: e.target.value })}>
          <option value="" disabled>Choisir</option>{units.filter((u) => u.building_id === f.building_id && !u.owner_occupied && u.active).map((u) => <option key={u.id} value={u.code}>{u.code}</option>)}</select></Field>); })()}
      {kind === "mortgage" && (() => { const m = t as { kind: "mortgage"; interest: string; capital: string; allocation?: RuleAllocation }; return <>
        <Field label="Intérêts au compte"><AccountPicker accounts={accounts} value={m.interest} onChange={(v) => set({ ...m, interest: v })} /></Field>
        {acc(m.interest)?.allocatable && split(m.allocation, (s) => set({ ...m, allocation: s }), f.building_id!)}
        <Field label="Capital au compte"><AccountPicker accounts={accounts} value={m.capital} onChange={(v) => set({ ...m, capital: v })} /></Field></>; })()}
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active ?? true} onChange={(e) => setF({ ...f, active: e.target.checked })} /><span>Active</span></label>
      {ok && <p className="small muted">Reconnaît {plural(hits.length, "ligne")} des relevés ; à sa priorité, {first === hits.length ? "toutes lui reviennent" : `${first} lui reviendraient (les autres vont à une règle essayée avant)`}.</p>}
    </Sheet>
  );
}

// ---------- The fiscal years ----------
function Years({ buildingId }: { buildingId: string }) {
  const periods = useTable("fiscal_periods").filter((p) => !p.deleted_at).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const entries = useTable("journal_entries").filter((e) => e.building_id === buildingId);
  const years = [...new Set(entries.map((e) => Number(e.entry_date.slice(0, 4))))].sort((a, b) => b - a);
  const missing = years.filter((y) => !periods.some((p) => p.start_date <= `${y}-12-31` && p.end_date >= `${y}-01-01`));
  const count = (s: string, e: string) => entries.filter((x) => x.entry_date >= s && x.entry_date <= e).length;
  const toggle = async (p: (typeof periods)[number]) => {
    const closing = !p.closed_at;
    if (!(await confirmDialog({ title: closing ? `Fermer l'exercice ${p.start_date.slice(0, 4)} ?` : `Rouvrir l'exercice ${p.start_date.slice(0, 4)} ?`, ok: closing ? "Fermer" : "Rouvrir", danger: !closing,
      changes: [{ label: "Exercice", from: closing ? "Ouvert" : "Fermé", to: closing ? "Fermé" : "Ouvert" }],
      note: closing ? "Ses écritures ne pourront plus être écrites, changées ni retirées : une erreur se corrige alors par une écriture datée d'un exercice ouvert."
        : "Ses écritures redeviennent modifiables : les rapports déjà remis pourraient ne plus correspondre." }))) return;
    store.put("fiscal_periods", { id: p.id, closed_at: closing ? new Date().toISOString() : null });
    toast(closing ? "Exercice fermé" : "Exercice rouvert");
  };
  return (
    <>
      <div className="card flush books-table">
        <table>
          <thead><tr><th className="left">Exercice</th><th className="left">Du</th><th className="left">Au</th><th>Écritures</th><th className="left">État</th><th /></tr></thead>
          <tbody>{periods.map((p) => (
            <tr key={p.id}>
              <td className="left" data-label="Exercice"><b>{p.start_date.slice(0, 4)}</b></td>
              <td className="left num" data-label="Du">{p.start_date}</td><td className="left num" data-label="Au">{p.end_date}</td>
              <td className="num" data-label="Écritures"><Drill to={`/immeuble/journal?du=${p.start_date}&au=${p.end_date}`}>{count(p.start_date, p.end_date)}</Drill></td>
              <td className="left" data-label="État">{p.closed_at ? <span className="tag">Fermé le {p.closed_at.slice(0, 10)}</span> : <span className="tag accent">Ouvert</span>}</td>
              <td><button className="btn small" onClick={() => void toggle(p)}>{p.closed_at ? "Rouvrir" : "Fermer"}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {!periods.length && <Empty>Aucun exercice : toutes les écritures restent modifiables.</Empty>}
      </div>
      {missing.length > 0 && <div className="row wrap" style={{ gap: 8 }}>
        {missing.map((y) => <button key={y} className="btn" onClick={() => { store.put("fiscal_periods", { start_date: `${y}-01-01`, end_date: `${y}-12-31`, closed_at: null, note: null }); toast(`Exercice ${y} ajouté`); }}>
          <Plus />Exercice {y}</button>)}
      </div>}
      <p className="small muted">Fermer un exercice une fois la déclaration faite : ses chiffres ne bougent plus.</p>
    </>
  );
}

// ---------- The bank accounts ----------
function Banks({ buildingId }: { buildingId: string }) {
  const banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId), accounts = useTable("ledger_accounts");
  const lines = useTable("bank_transactions");
  const [edit, setEdit] = useState<(typeof banks)[number] | null>(null);
  const KINDS: Record<string, string> = { courant: "Opérations ou épargne", pret: "Prêt", parts: "Parts de qualification" };
  return (
    <>
      <div className="card flush books-table">
        <table>
          <thead><tr><th className="left">Compte au relevé</th><th className="left">Nature</th><th className="left">Compte comptable</th><th>Lignes</th><th /></tr></thead>
          <tbody>{banks.map((b) => {
            const a = accounts.find((x) => x.id === b.ledger_account_id);
            return (
              <tr key={b.id}>
                <td className="left" data-label="Compte"><b>{b.code}</b> · {b.label}{!b.active && <span className="tag" style={{ marginLeft: 6 }}>Inactif</span>}</td>
                <td className="left" data-label="Nature">{KINDS[b.kind] ?? b.kind}</td>
                <td className="left" data-label="Comptable">{a ? <Drill to={booksPath.ledger({ compte: a.code })}>{a.code} {a.name}</Drill> : "?"}</td>
                <td className="num" data-label="Lignes">{lines.filter((t) => t.bank_account_id === b.id && !t.deleted_at).length}</td>
                <td><button className="btn small" onClick={() => setEdit(b)}>Modifier</button></td>
              </tr>
            );
          })}</tbody>
        </table>
        {!banks.length && <Empty>Aucun compte bancaire : l'import d'un relevé les crée.</Empty>}
      </div>
      {edit && <BankSheet bank={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function BankSheet({ bank, onClose }: { bank: { id: string; code: string; label: string; ledger_account_id: string; active: boolean }; onClose: () => void }) {
  const accounts = useTable("ledger_accounts").filter((a) => (a.active || a.id === bank.ledger_account_id) && (a.kind === "actif" || a.kind === "passif"));
  const [f, setF] = useState(bank), code = accounts.find((a) => a.id === f.ledger_account_id)?.code ?? "";
  const save = () => { store.put("bank_accounts", { id: f.id, label: f.label.trim() || f.code, ledger_account_id: f.ledger_account_id, active: f.active }); toast("Compte enregistré"); onClose(); };
  return (
    <Sheet title={`Compte ${bank.code}`} onClose={onClose} footer={<button className="btn primary grow" onClick={save}>Enregistrer</button>}>
      <Field label="Libellé"><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
      <Field label="Compte comptable" hint="Ses lignes de relevé y sont inscrites."><AccountPicker accounts={accounts} value={code}
        onChange={(v) => setF({ ...f, ledger_account_id: accounts.find((a) => a.code === v)?.id ?? f.ledger_account_id })} /></Field>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /><span>Actif</span></label>
    </Sheet>
  );
}

