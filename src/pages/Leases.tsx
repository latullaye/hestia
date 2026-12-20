// Immeuble › Baux: each rented unit, its lease and its tenants, and what it owes, read from the books (_shared/rent.ts):
// the months due by the leases, paid by the rent the bank received for the unit, oldest first. From here: accrue the
// month's rents (receivable against revenue) and apply a credit held for a unit to whole months.
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type BuildingUnit, checkEntry, type JournalEntry } from "@shared/ledger.ts";
import { type Lease, type LeaseKind, type Tenant, RENT_ACCOUNTS, accrualEntry, accrualsToMake, leaseEnd, leaseState, monthOf, prepaidToApply, tenantLedger } from "@shared/rent.ts";
import { BuildingPlan } from "../components/BuildingPlan";
import { Empty, Field, Segmented, Sheet, confirmDialog, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const KINDS: Record<LeaseKind, string> = { initial: "Bail initial", renouvellement: "Renouvellement", cession: "Cession", nouveau: "Nouveau bail" };
const REASONS: Record<string, string> = { fin_normale: "Fin normale", non_renouvellement: "Non renouvelé", cession: "Cédé", eviction: "Éviction", depart: "Départ du locataire" };

function useRenting(buildingId: string) {
  const units = useTable("building_units").filter((u) => u.building_id === buildingId && u.active).sort((a, b) => a.sort_order - b.sort_order);
  const leases = useTable("leases").filter((l) => l.building_id === buildingId && !l.deleted_at);
  const tenants = useTable("tenants").filter((t) => t.building_id === buildingId && !t.deleted_at).sort((a, b) => a.name.localeCompare(b.name));
  const accounts = useTable("ledger_accounts"), periods = useTable("fiscal_periods"), all = useTable("journal_entries");
  const entries = useMemo(() => all.filter((e) => e.building_id === buildingId), [all, buildingId]);
  const building = useTable("buildings").find((b) => b.id === buildingId), banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId && b.kind === "courant");
  const lines = useTable("bank_transactions");
  const bankUntil = lines.filter((t) => banks.some((b) => b.id === t.bank_account_id)).reduce((m, t) => (t.posted_on > m ? t.posted_on : m), "");
  return { units, leases, tenants, accounts, periods, entries, from: building?.rent_tracking_from ? monthOf(building.rent_tracking_from) : null, bankUntil };
}

export function LeasesView({ buildingId }: { buildingId: string }) {
  const r = useRenting(buildingId), { tz } = useHousehold(), today = useToday(tz), now = monthOf(today);
  const [year, setYear] = useState(today.slice(0, 4));
  const [lease, setLease] = useState<Partial<Lease> | null>(null), [tenant, setTenant] = useState<Partial<Tenant> | null>(null);
  const rented = r.units.filter((u) => !u.owner_occupied);
  // Come from the drawing: the unit's card, in view
  const focus = useSearchParams()[0].get("logement");
  useEffect(() => { if (focus) document.getElementById(`logement-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [focus]);
  const ledgers = useMemo(() => new Map(rented.map((u) => [u.id, tenantLedger(u.id, r.leases, r.entries, r.accounts, now, undefined, r.from)])), [rented, r.leases, r.entries, r.accounts, now, r.from]);
  const years = [...new Set([...ledgers.values()].flatMap((l) => l.months.map((m) => m.month.slice(0, 4))))].sort().slice(-6);
  const ctx = { accounts: new Map(r.accounts.map((a) => [a.id, a])), units: r.units, periods: r.periods };

  // What "Constater les loyers" would write, and why some could not be
  const accruals = useMemo(() => accrualsToMake(r.units, r.leases, r.entries, r.accounts, now).map((m) => {
    const unit = r.units.find((u) => u.id === m.lease.unit_id)!, e = accrualEntry(m, unit, r.accounts);
    return "error" in e ? { m, unit, why: e.error } : { m, unit, entry: e, why: checkEntry(e, ctx) };
  }), [r.units, r.leases, r.entries, r.accounts, r.periods, now]);
  const credits = useMemo(() => rented.map((u) => prepaidToApply(u, r.leases, r.entries, r.accounts, `${now}-01`)).filter((e): e is Omit<JournalEntry, "id"> => !!e && !checkEntry(e, ctx)),
    [rented, r.leases, r.entries, r.accounts, now]);
  const writable = accruals.filter((a) => a.entry && !a.why);

  const accrue = async () => {
    const ok = await confirmDialog({ title: "Constater les loyers ?", ok: "Constater",
      changes: writable.map((a) => ({ label: `${a.unit.code} · ${a.m.month}`, to: money(a.m.due) })),
      note: "Chaque mois devient une écriture : loyer à recevoir au débit, loyer au crédit, au premier du mois. Le virement du locataire la soldera." });
    if (!ok) return;
    for (const a of writable) store.put("journal_entries", a.entry as JournalEntry);
    toast(plural(writable.length, "loyer constaté", "loyers constatés"));
  };
  const apply = async () => {
    const ok = await confirmDialog({ title: "Appliquer les loyers payés d'avance ?", ok: "Appliquer",
      changes: credits.map((e) => ({ label: e.description, to: money(e.lines[0].debit) })),
      note: "Seulement des mois complets : un petit crédit reste en attente." });
    if (!ok) return;
    for (const e of credits) store.put("journal_entries", e as JournalEntry);
    toast("Avances appliquées");
  };

  if (!rented.length) return <Empty>Aucun logement loué dans cet immeuble.</Empty>;
  return (
    <>
      <div className="row wrap" style={{ gap: 8 }}>
        {years.length > 1 && <Segmented value={year} onChange={setYear} options={years.map((y) => ({ value: y, label: y }))} />}
        <span className="grow" />
        <button className="btn" disabled={!writable.length} onClick={() => void accrue()}>Constater les loyers{writable.length ? ` (${writable.length})` : ""}</button>
        {!!credits.length && <button className="btn" onClick={() => void apply()}>Appliquer les avances ({credits.length})</button>}
      </div>
      <BuildingPlan buildingId={buildingId} compact />
      <TrackingFrom buildingId={buildingId} from={r.from} bankUntil={r.bankUntil} />
      {accruals.filter((a) => a.why).slice(0, 3).map((a, i) => <span key={i} className="small" style={{ color: "var(--danger)" }}>{a.unit.code} · {a.m.month} : {a.why}</span>)}
      <div className="days-grid">
        {rented.map((u) => <UnitCard key={u.id} focus={u.code === focus} unit={u} r={r} ledger={ledgers.get(u.id)!} year={year} today={today}
          onLease={(l) => setLease(l)} />)}
      </div>
      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><b className="grow">Locataires</b>
          <button className="btn small" onClick={() => setTenant({ building_id: buildingId, active: true })}><Plus />Ajouter</button></div>
        <div className="list flush">
          {r.tenants.map((t) => {
            const where = r.leases.filter((l) => l.tenant_ids.includes(t.id)).sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
            return (
              <button key={t.id} onClick={() => setTenant(t)}>
                <span className="grow">{t.name}{!t.active ? " (ancien)" : ""}</span>
                {where && <span className="small muted">{r.units.find((u) => u.id === where.unit_id)?.code}</span>}
              </button>
            );
          })}
          {!r.tenants.length && <Empty>Aucun locataire.</Empty>}
        </div>
      </div>
      {lease && <LeaseSheet lease={lease} r={r} today={today} onClose={() => setLease(null)} />}
      {tenant && <TenantSheet tenant={tenant} onClose={() => setTenant(null)} />}
    </>
  );
}

function UnitCard({ unit, focus, r, ledger, year, today, onLease }: { unit: BuildingUnit; focus: boolean; r: ReturnType<typeof useRenting>; ledger: ReturnType<typeof tenantLedger>;
  year: string; today: string; onLease: (l: Partial<Lease>) => void }) {
  const mine = r.leases.filter((l) => l.unit_id === unit.id).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const current = mine.find((l) => leaseState(l, today) === "actif") ?? null, next = mine.find((l) => leaseState(l, today) === "futur") ?? null;
  const names = (l: Lease) => l.tenant_ids.map((id) => r.tenants.find((t) => t.id === id)?.name ?? "?").join(", ") || "Aucun locataire";
  const months = ledger.months.filter((m) => m.month.startsWith(year));
  const elsewhere = ledger.months.filter((m) => m.state !== "paye" && !m.month.startsWith(year)); // the chips show the year
  const [open, setOpen] = useState(false);
  return (
    <div id={`logement-${unit.code}`} className={`card col${focus ? " accent" : ""}`} style={{ gap: 8 }}>
      <div className="row"><b className="grow">Logement {unit.code}</b>
        {ledger.balance > 0.004 ? <span style={{ color: "var(--danger)" }}>Doit <b className="num">{money(ledger.balance)}</b></span>
          : ledger.balance < -0.004 ? <span>Crédit <b className="num">{money(-ledger.balance)}</b></span>
          : ledger.months.length ? <span className="small muted">À jour</span> : null}
      </div>
      {current ? (
        <button className="tap col" style={{ alignItems: "flex-start", gap: 2, textAlign: "left" }} onClick={() => onLease(current)}>
          <span>{names(current)}</span>
          <span className="small muted">{money(current.monthly_rent)} par mois · depuis le {current.start_date}{leaseEnd(current) ? `, jusqu'au ${leaseEnd(current)}` : ""}</span>
        </button>
      ) : <span className="small muted">Pas de bail en cours.</span>}
      {next && <button className="tap small" style={{ textAlign: "left" }} onClick={() => onLease(next)}>À venir : {money(next.monthly_rent)} par mois dès le {next.start_date}</button>}
      {!!months.length && (
        <div className="row wrap" style={{ gap: 4 }} aria-label={`Loyers ${year}`}>
          {months.map((m) => (
            <span key={m.month} className="chip small" title={`${m.month} : ${money(m.paid)} sur ${money(m.due)}`}
              style={m.state === "du" ? { borderColor: "var(--danger)", color: "var(--danger)" } : m.state === "partiel" ? { borderColor: "var(--warn)", color: "var(--warn)" } : undefined}>
              {MONTHS[Number(m.month.slice(5)) - 1]}{m.state === "paye" ? "" : m.state === "partiel" ? " partiel" : " dû"}
            </span>
          ))}
        </div>
      )}
      {elsewhere.length > 0 && <span className="small" style={{ color: "var(--danger)" }}>Aussi non payé : {elsewhere.slice(0, 6).map((m) => m.month).join(", ")}{elsewhere.length > 6 ? `, et ${elsewhere.length - 6} autres` : ""}</span>}
      <div className="row wrap" style={{ gap: 8 }}>
        {current && <button className="btn small" onClick={() => onLease(renewal(current))}>Renouveler</button>}
        <button className="btn small" onClick={() => onLease({ building_id: unit.building_id, unit_id: unit.id, tenant_ids: [], kind: "nouveau", monthly_rent: current?.monthly_rent ?? 0, start_date: today })}>Nouveau bail</button>
        <button className="btn small" onClick={() => setOpen(!open)}>{open ? "Masquer" : "Historique"}</button>
      </div>
      {open && (
        <div className="col" style={{ gap: 4 }}>
          {mine.map((l) => <button key={l.id} className="tap small" style={{ textAlign: "left" }} onClick={() => onLease(l)}>{KINDS[l.kind]} · {l.start_date} → {leaseEnd(l) ?? "…"} · {money(l.monthly_rent)} · {names(l)}</button>)}
          <span className="small muted">Reçu en tout : {money(ledger.paid)} sur {money(ledger.due)} dus depuis le début.</span>
          {ledger.payments.slice(-8).reverse().map((p) => <span key={p.entry_id + p.discount} className="small muted"><Drill to={booksPath.entry(p.entry_id)}>{p.date} · {p.description} · {money(p.amount)}</Drill>{p.discount ? " (rabais)" : ""}</span>)}
          <span className="small"><Drill to={booksPath.ledger({ compte: RENT_ACCOUNTS.revenue, logement: unit.code, ...booksPath.year(Number(year)) })}>Loyers {year} du {unit.code} au grand livre</Drill></span>
        </div>
      )}
    </div>
  );
}

// Where the count of what is owed starts, and how far the bank goes: a month after the last statement imported is
// "dû" until that statement comes in
function TrackingFrom({ buildingId, from, bankUntil }: { buildingId: string; from: string | null; bankUntil: string }) {
  const [edit, setEdit] = useState(false), [value, setValue] = useState(from ?? "");
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="small muted">
        {bankUntil ? `Relevés de banque importés jusqu'au ${bankUntil} : ce qui est payé après n'apparaît pas encore. ` : "Aucun relevé de banque importé : rien n'apparaît payé. "}
        Les loyers se comptent {from ? `depuis ${from}` : "depuis le premier bail"}.{" "}
        <button className="link" onClick={() => setEdit(!edit)}>Changer</button>
      </span>
      {edit && (
        <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
          <Field label="Compter les loyers depuis" hint="Les mois et les paiements d'avant sont laissés de côté, par exemple quand d'anciens dépôts de plusieurs loyers ont été répartis entre les logements sans dire à qui ils étaient.">
            <input type="month" className="input" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <button className="btn" onClick={() => { store.put("buildings", { id: buildingId, rent_tracking_from: value ? `${value}-01` : null }); setEdit(false); }}>Enregistrer</button>
        </div>
      )}
    </div>
  );
}

// A renewal: the day after the end, a year, the same tenants and rent
function renewal(l: Lease): Partial<Lease> {
  const end = leaseEnd(l) ?? l.start_date, d = new Date(`${end}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const start = d.toISOString().slice(0, 10), e = new Date(d);
  e.setUTCFullYear(e.getUTCFullYear() + 1); e.setUTCDate(e.getUTCDate() - 1);
  return { building_id: l.building_id, unit_id: l.unit_id, tenant_ids: l.tenant_ids, start_date: start, end_date: e.toISOString().slice(0, 10),
    monthly_rent: l.monthly_rent, kind: "renouvellement", previous_id: l.id };
}

function LeaseSheet({ lease, r, today, onClose }: { lease: Partial<Lease>; r: ReturnType<typeof useRenting>; today: string; onClose: () => void }) {
  const [f, setF] = useState<Partial<Lease>>({ tenant_ids: [], kind: "nouveau", ...lease });
  const [ending, setEnding] = useState(false);
  const unit = r.units.find((u) => u.id === f.unit_id);
  const ok = !!f.start_date && f.monthly_rent != null && f.monthly_rent >= 0 && (!f.end_date || f.end_date >= f.start_date);
  const save = () => {
    store.put("leases", { ...f, monthly_rent: Math.round(Number(f.monthly_rent) * 100) / 100, end_date: f.end_date || null,
      conditions: f.conditions?.trim() || null, note: f.note?.trim() || null } as Lease);
    toast(f.id ? "Bail modifié" : "Bail ajouté"); onClose();
  };
  const toggle = (id: string) => setF({ ...f, tenant_ids: f.tenant_ids!.includes(id) ? f.tenant_ids!.filter((x) => x !== id) : [...f.tenant_ids!, id] });
  return (
    <Sheet title={`${f.id ? KINDS[f.kind as LeaseKind] : "Nouveau bail"} · logement ${unit?.code ?? ""}`} onClose={onClose}
      footer={<>
        {f.id && !f.terminated_on && <button className="btn grow" onClick={() => setEnding(!ending)}>Terminer</button>}
        {f.id && <button className="btn danger" onClick={() => { store.remove("leases", f.id!); toast("Bail retiré"); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Locataires (le premier coché est le contact)">
        <div className="row wrap" style={{ gap: 6 }}>
          {r.tenants.filter((t) => t.active || f.tenant_ids!.includes(t.id)).map((t) => (
            <button key={t.id} type="button" className={`chip${f.tenant_ids!.includes(t.id) ? " on" : ""}`} aria-pressed={f.tenant_ids!.includes(t.id)} onClick={() => toggle(t.id)}>{t.name}</button>
          ))}
          {!r.tenants.length && <span className="small muted">Ajoute d'abord un locataire.</span>}
        </div>
      </Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Début"><input type="date" className="input" value={f.start_date ?? ""} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
        <Field label="Fin"><input type="date" className="input" value={f.end_date ?? ""} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></Field>
      </div>
      <Field label="Loyer par mois ($)"><input type="number" step="0.01" min="0" inputMode="decimal" className="input" value={f.monthly_rent ?? ""} onChange={(e) => setF({ ...f, monthly_rent: e.target.value === "" ? undefined : Number(e.target.value) })} /></Field>
      <Field label="Genre"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LeaseKind })}>
        {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      {(ending || f.terminated_on) && <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Terminé le"><input type="date" className="input" value={f.terminated_on ?? today} onChange={(e) => setF({ ...f, terminated_on: e.target.value || null })} /></Field>
        <Field label="Raison"><select className="input" value={f.termination_reason ?? "depart"} onChange={(e) => setF({ ...f, terminated_on: f.terminated_on ?? today, termination_reason: e.target.value })}>
          {Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      </div>}
      <Field label="Conditions"><textarea className="input" rows={2} value={f.conditions ?? ""} onChange={(e) => setF({ ...f, conditions: e.target.value })} /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <p className="small muted">Changer le loyer d'un bail change ce qui est dû pour tous ses mois. Pour une hausse au renouvellement, fais plutôt un nouveau bail.</p>
    </Sheet>
  );
}

function TenantSheet({ tenant, onClose }: { tenant: Partial<Tenant>; onClose: () => void }) {
  const [f, setF] = useState<Partial<Tenant>>(tenant);
  const save = () => {
    const clean = (s?: string | null) => s?.trim() || null;
    store.put("tenants", { ...f, name: f.name!.trim(), phone: clean(f.phone), email: clean(f.email), bank_pattern: clean(f.bank_pattern), note: clean(f.note) } as Tenant);
    toast(f.id ? "Locataire modifié" : "Locataire ajouté"); onClose();
  };
  return (
    <Sheet title={f.id ? f.name! : "Nouveau locataire"} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!f.name?.trim()} onClick={save}>Enregistrer</button>}>
      <Field label="Nom"><input className="input" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Téléphone"><input className="input" inputMode="tel" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Courriel"><input className="input" inputMode="email" value={f.email ?? ""} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Ses virements au relevé" hint="Un ou plusieurs mots séparés par |, sans égard aux majuscules : la banque propose alors de classer ses virements comme son loyer.">
        <input className="input" value={f.bank_pattern ?? ""} onChange={(e) => setF({ ...f, bank_pattern: e.target.value })} /></Field>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /><span>Locataire actuel</span></label>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}
