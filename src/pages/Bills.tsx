// Immeuble › Factures: the suppliers and their bills (_shared/bills.ts). A bill is kept "au comptant" (nothing in the
// books until it is paid, then the expenses as they are paid) or "aux fournisseurs" (the expenses on its date, against
// accounts payable, settled by the payments). A payment from a statement line is recorded from Banque.
import { AccountPicker, pickable } from "../components/AccountPicker";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PAYABLE, type Bill, type BillLine, type BillPayment, type CostKind, type PaymentMethod, type Supplier, billEntry, billState, computeLine, computeTotals, lineProject,
  paymentEntry } from "@shared/bills.ts";
import type { RuleAllocation } from "@shared/bank.ts";
import { checkEntry, inClosedPeriod, type JournalEntry } from "@shared/ledger.ts";
import { AllocationPicker } from "../components/AllocationPicker";
import { Attachments } from "../components/Attachments";
import { Empty, Field, Segmented, Sheet, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

export const METHODS: Record<PaymentMethod, string> = { eft: "Virement ou prélèvement", interac: "Interac", check: "Chèque", cash: "Comptant", card: "Carte",
  other: "Autre", contrib_conjointes: "Payé par nous deux (contributions)" };
const STATES = { a_payer: "À payer", partielle: "Payée en partie", payee: "Payée", trop_payee: "Payée en trop" } as const;

export function useBills(buildingId: string) {
  const suppliers = useTable("suppliers").filter((s) => s.building_id === buildingId).sort((a, b) => a.name.localeCompare(b.name));
  const bills = useTable("bills").filter((b) => b.building_id === buildingId), payments = useTable("bill_payments");
  const projects = useTable("capital_projects").filter((p) => p.building_id === buildingId);
  const accounts = useTable("ledger_accounts"), units = useTable("building_units").filter((u) => u.building_id === buildingId && u.active);
  const periods = useTable("fiscal_periods"), entries = useTable("journal_entries"), banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId);
  const transactions = useTable("bank_transactions"), keys = useTable("allocation_keys");
  return { buildingId, suppliers, bills, payments, projects, accounts, units, periods, entries, banks, transactions, keys };
}
export type Books = ReturnType<typeof useBills>;
const check = (b: Books, e: Omit<JournalEntry, "id">, before?: JournalEntry) =>
  checkEntry(e, { accounts: new Map(b.accounts.map((a) => [a.id, a])), units: b.units, periods: b.periods }, before);

// Its entry is in a closed year: the server keeps it, so what hangs from it (a payment, a bill) stays too
const isClosed = (b: Books, entryId: string | null | undefined) => {
  const e = entryId ? b.entries.find((x) => x.id === entryId) : undefined;
  return !!e && inClosedPeriod(e.entry_date, b.periods);
};

export function BillsView({ buildingId }: { buildingId: string }) {
  const b = useBills(buildingId), { tz } = useHousehold(), today = useToday(tz);
  const [filter, setFilter] = useState<"todo" | "paid" | "suppliers">("todo");
  const [bill, setBill] = useState<Partial<Bill> | null>(null), [supplier, setSupplier] = useState<Partial<Supplier> | null>(null);
  const [limit, setLimit] = useState(40);
  // ?facture=<id>: a bill a figure led to opens at once
  const [params, setParams] = useSearchParams(), asked = params.get("facture");
  useEffect(() => { const x = asked && b.bills.find((y) => y.id === asked); if (x) setBill(x); }, [asked, b.bills.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setBill(null); if (asked) { const p = new URLSearchParams(params); p.delete("facture"); setParams(p, { replace: true }); } };
  const rows = useMemo(() => b.bills.map((x) => ({ bill: x, state: billState(x, b.payments), supplier: b.suppliers.find((s) => s.id === x.supplier_id) }))
    .sort((x, y) => y.bill.issued_on.localeCompare(x.bill.issued_on)), [b.bills, b.payments, b.suppliers]);
  const todo = rows.filter((r) => r.state.state === "a_payer" || r.state.state === "partielle"), paid = rows.filter((r) => !todo.includes(r));
  const owed = todo.reduce((s, r) => s + r.state.left, 0);
  const shown = filter === "todo" ? todo : paid;

  return (
    <>
      <div className="row wrap" style={{ gap: 8 }}>
        <Segmented value={filter} onChange={(f) => { setFilter(f); setLimit(40); }} options={[{ value: "todo", label: `À payer (${todo.length})` },
          { value: "paid", label: "Payées" }, { value: "suppliers", label: `Fournisseurs (${b.suppliers.length})` }]} />
        <span className="grow" />
        {filter === "suppliers"
          ? <button className="btn" onClick={() => setSupplier({ building_id: buildingId, active: true, has_bills: true })}><Plus />Fournisseur</button>
          : <button className="btn" disabled={!b.suppliers.length} onClick={() => setBill(blank(buildingId, today))}><Plus />Facture</button>}
      </div>
      {filter === "todo" && todo.length > 0 && <span className="small muted">Reste à payer : <b className="num">{money(owed)}</b></span>}
      {filter === "suppliers" ? (
        <div className="card flush list">
          {b.suppliers.map((s) => {
            const mine = rows.filter((r) => r.bill.supplier_id === s.id);
            return (
              <button key={s.id} onClick={() => setSupplier(s)}>
                <span className="grow">{s.name}{!s.active ? " (ancien)" : ""}</span>
                <span className="small muted">{mine.length ? `${mine.length} factures · ${money(mine.reduce((t, r) => t + r.bill.total, 0))}` : "Aucune facture"}</span>
              </button>
            );
          })}
          {!b.suppliers.length && <Empty>Aucun fournisseur.</Empty>}
        </div>
      ) : (
        <div className="card flush list">
          {shown.slice(0, limit).map(({ bill: x, state, supplier: s }) => (
            <button key={x.id} onClick={() => setBill(x)}>
              <span className="col grow" style={{ alignItems: "flex-start", gap: 2 }}>
                <span>{s?.name ?? "?"}{x.number ? ` · ${x.number}` : ""}</span>
                <span className="small muted">{x.issued_on} · {x.mode === "accrual" ? "aux fournisseurs" : "au comptant"}{x.project_id ? ` · ${b.projects.find((p) => p.id === x.project_id)?.name ?? ""}` : ""}</span>
              </span>
              <span className="col" style={{ alignItems: "flex-end", gap: 2 }}>
                <b className="num">{money(x.total)}</b>
                <span className="small" style={state.state === "partielle" || state.state === "trop_payee" ? { color: "var(--warn)" } : state.state === "a_payer" ? undefined : { color: "var(--muted)" }}>
                  {state.state === "partielle" ? `Reste ${money(state.left)}` : STATES[state.state]}</span>
              </span>
            </button>
          ))}
          {!shown.length && <Empty>{filter === "todo" ? "Aucune facture à payer." : "Aucune facture payée."}</Empty>}
          {shown.length > limit && <button className="small" onClick={() => setLimit(limit + 80)}>Voir plus ({shown.length - limit})</button>}
        </div>
      )}
      {bill && <BillSheet bill={bill} b={b} today={today} onClose={close} />}
      {supplier && <SupplierSheet supplier={supplier} b={b} onClose={() => setSupplier(null)} />}
    </>
  );
}

export const blank = (building_id: string, today: string, project_id: string | null = null): Partial<Bill> => ({ building_id, issued_on: today, mode: "cash", lines: [], project_id });
const newLine = (account = ""): BillLine => ({ description: "", quantity: 1, unit_price: 0, gst: true, qst: true, account, allocation: "all" });

export function BillSheet({ bill, b, today, onClose }: { bill: Partial<Bill>; b: Books; today: string; onClose: () => void }) {
  const [f, setF] = useState<Partial<Bill>>(() => ({ ...bill, lines: bill.lines?.length ? bill.lines.map((l) => ({ ...l })) : [newLine(b.suppliers.find((s) => s.id === bill.supplier_id)?.default_account ?? "")] }));
  const lines = f.lines!, totals = computeTotals(lines), supplier = b.suppliers.find((s) => s.id === f.supplier_id);
  const payments = b.payments.filter((p) => p.bill_id === f.id).sort((x, y) => x.paid_on.localeCompare(y.paid_on));
  const choices = pickable(b.accounts, lines.map((l) => l.account)).filter((a) => (a.kind === "depense" || (a.kind === "actif" && !b.banks.some((k) => k.ledger_account_id === a.id))))
    .sort((x, y) => x.code.localeCompare(y.code));
  const ctx = { accounts: b.accounts, units: b.units, keys: b.keys };
  const was = f.entry_id ? b.entries.find((e) => e.id === f.entry_id) : undefined;
  const full = { ...f, ...totals } as Bill, closed = isClosed(b, f.entry_id);
  const draft = f.mode === "accrual" && lines.length ? billEntry(full, supplier, ctx) : null;
  const why = !f.supplier_id ? "Choisis le fournisseur." : !f.issued_on ? "Donne la date de la facture." : !lines.length ? "Une facture a au moins une ligne."
    : lines.some((l) => !l.description.trim() || !l.account) ? "Chaque ligne a une description et un compte."
    : closed && f.mode !== "accrual" ? "Exercice fermé : l'écriture de cette facture reste, la facture aussi."
    : draft && "error" in draft ? draft.error : draft ? check(b, draft, was) : null;
  const setLine = (i: number, patch: Partial<BillLine>) => setF({ ...f, lines: lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) });

  const save = () => {
    if (why) return;
    const id = f.id ?? crypto.randomUUID();
    const clean = { ...f, id, ...totals, number: f.number?.trim() || null, due_on: f.due_on || null, note: f.note?.trim() || null, document_url: f.document_url?.trim() || null,
      lines: lines.map((l) => ({ ...l, description: l.description.trim(), quantity: Number(l.quantity) || 0, unit_price: Number(l.unit_price) || 0,
        allocation: b.accounts.find((a) => a.code === l.account)?.allocatable ? l.allocation ?? "all" : undefined,
        project_id: l.project_id || undefined, cost_kind: l.cost_kind === "accessoire" ? "accessoire" : undefined, fee: l.fee || undefined })) } as Bill;
    let entry_id = f.entry_id ?? null;
    if (clean.mode === "accrual") {
      const e = billEntry(clean, supplier, ctx);
      if ("error" in e) return;
      entry_id = store.put("journal_entries", { ...e, id: entry_id ?? undefined } as JournalEntry).id; // the entry before the bill that points to it
    } else if (entry_id) { store.remove("journal_entries", entry_id); entry_id = null; }
    store.put("bills", { ...clean, entry_id });
    toast(f.id ? "Facture modifiée" : "Facture ajoutée"); onClose();
  };
  const remove = () => {
    if (closed) return;
    if (f.entry_id) store.remove("journal_entries", f.entry_id);
    store.remove("bills", f.id!); toast("Facture retirée"); onClose();
  };

  return (
    <Sheet title={f.id ? `Facture ${supplier?.name ?? ""}${f.number ? ` · ${f.number}` : ""}` : "Nouvelle facture"} onClose={onClose}
      footer={<>
        {f.id && !payments.length && !closed && <button className="btn danger" onClick={remove}>Retirer</button>}
        <button className="btn primary grow" disabled={!!why} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Fournisseur"><select className="input" value={f.supplier_id ?? ""} onChange={(e) => {
        const s = b.suppliers.find((x) => x.id === e.target.value);
        setF({ ...f, supplier_id: e.target.value, lines: lines.map((l) => (l.account ? l : { ...l, account: s?.default_account ?? "" })) });
      }}>
        <option value="" disabled>Choisir</option>
        {b.suppliers.filter((s) => s.active || s.id === f.supplier_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Numéro"><input className="input" value={f.number ?? ""} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
        <Field label="Date"><input type="date" className="input" value={f.issued_on ?? ""} onChange={(e) => setF({ ...f, issued_on: e.target.value })} /></Field>
        <Field label="Échéance"><input type="date" className="input" value={f.due_on ?? ""} onChange={(e) => setF({ ...f, due_on: e.target.value || null })} /></Field>
      </div>
      <Field label="Comptabilisée" hint={payments.length ? "Elle a déjà des paiements : sa façon d'être comptabilisée ne change plus." : "Au comptant : rien n'entre aux livres avant le paiement. Aux fournisseurs : la dépense à la date de la facture, le paiement solde le compte fournisseurs."}>
        <select className="input" value={f.mode} disabled={!!payments.length} onChange={(e) => setF({ ...f, mode: e.target.value as Bill["mode"] })}>
          <option value="cash">Au comptant (au paiement)</option><option value="accrual">Aux fournisseurs (à sa date)</option></select></Field>
      {f.entry_id && <span className="small">Son écriture : <Drill to={booksPath.entry(f.entry_id)}>{f.issued_on} · {money(bill.total ?? 0)}</Drill></span>}
      {b.projects.length > 0 && <Field label="Travaux"><select className="input" value={f.project_id ?? ""} onChange={(e) => setF({ ...f, project_id: e.target.value || null })}>
        <option value="">Aucun</option>{b.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}

      {lines.map((l, i) => {
        const acc = b.accounts.find((a) => a.code === l.account), c = computeLine(l);
        return (
          <div key={i} className="card col" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 6 }}>
              <div className="grow"><Field label={`Ligne ${i + 1}`}><input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></Field></div>
              {lines.length > 1 && <button className="icon-btn" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => setF({ ...f, lines: lines.filter((_, k) => k !== i) })}><Trash2 /></button>}
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <Field label="Quantité"><input type="number" step="any" inputMode="decimal" className="input" style={{ width: 90 }} value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value === "" ? 0 : Number(e.target.value) })} /></Field>
              <Field label="Prix ($, avant taxes)"><input type="number" step="0.01" inputMode="decimal" className="input" style={{ width: 130 }} value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value === "" ? 0 : Number(e.target.value) })} /></Field>
              <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={l.gst} onChange={(e) => setLine(i, { gst: e.target.checked })} />TPS</label>
              <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={l.qst} onChange={(e) => setLine(i, { qst: e.target.checked })} />TVQ</label>
            </div>
            <Field label="Compte"><AccountPicker accounts={choices} value={l.account} onChange={(v) => setLine(i, { account: v })} /></Field>
            {b.projects.length > 0 && <div className="row wrap" style={{ gap: 8 }}>
              <Field label="Travaux de la ligne"><select className="input" value={l.project_id ?? ""} onChange={(e) => setLine(i, { project_id: e.target.value || undefined })}>
                <option value="">{f.project_id ? `Ceux de la facture (${b.projects.find((p) => p.id === f.project_id)?.name ?? "?"})` : "Aucun"}</option>
                {b.projects.filter((p) => p.id !== f.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
              {lineProject(f as Bill, l) && <>
                <Field label="Nature"><select className="input" value={l.cost_kind ?? "travaux"} onChange={(e) => setLine(i, { cost_kind: e.target.value as CostKind })}>
                  <option value="travaux">Travaux</option><option value="accessoire">Coût accessoire (permis, plans, évaluation)</option></select></Field>
                <label className="row" style={{ gap: 6, alignSelf: "flex-end", minHeight: 44 }}><input type="checkbox" checked={!!l.fee} onChange={(e) => setLine(i, { fee: e.target.checked })} />Frais de gestion</label>
              </>}
            </div>}
            {lineProject(f as Bill, l) && acc && <span className="small muted">{acc.kind === "actif" ? "Dépense en capital (compte d'actif) : elle s'ajoute au coût de l'immeuble."
              : "Dépense courante : elle se déduit des revenus de l'année."} Le compte en décide.</span>}
            {acc?.allocatable && <AllocationPicker value={l.allocation ?? "all"} onChange={(s) => setLine(i, { allocation: s as RuleAllocation })} units={b.units} keys={b.keys}
              buildingId={b.buildingId} amount={c.total} noAmounts />}
            <span className="small muted num">{money(c.subtotal)}{c.gst ? ` + TPS ${money(c.gst)}` : ""}{c.qst ? ` + TVQ ${money(c.qst)}` : ""} = {money(c.total)}</span>
          </div>
        );
      })}
      <button className="btn small" onClick={() => setF({ ...f, lines: [...lines, newLine(supplier?.default_account ?? "")] })}><Plus />Ligne</button>
      <div className="row"><span className="grow">Total{totals.gst || totals.qst ? ` (dont taxes ${money(totals.gst + totals.qst)})` : ""}</span><b className="num">{money(totals.total)}</b></div>
      <p className="small muted">L'immeuble n'est pas inscrit aux taxes : la TPS et la TVQ font partie de la dépense.</p>
      {why && <p className="small" style={{ color: "var(--danger)" }}>{why}</p>}
      {f.id ? <Attachments buildingId={b.buildingId} kind="facture" link={{ bill_id: f.id }} title={`Facture ${supplier?.name ?? ""}${f.number ? ` n° ${f.number}` : ""}`.trim()} date={f.issued_on} />
        : <span className="small muted">Enregistre la facture pour y joindre son PDF.</span>}
      <Field label="Lien vers le document (ailleurs)"><input className="input" inputMode="url" value={f.document_url ?? ""} onChange={(e) => setF({ ...f, document_url: e.target.value })} placeholder="https://…" /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      {f.id && <Payments bill={bill as Bill} payments={payments} b={b} today={today} />}
    </Sheet>
  );
}

// A bill's payments. One made here gets its entry here; one from a statement line was recorded from Banque, with the line's entry.
function Payments({ bill, payments, b, today }: { bill: Bill; payments: BillPayment[]; b: Books; today: string }) {
  const state = billState(bill, b.payments), supplier = b.suppliers.find((s) => s.id === bill.supplier_id);
  const from = b.banks.filter((k) => k.ledger_account_id);
  const [p, setP] = useState<{ paid_on: string; amount: number; method: PaymentMethod; bank: string; note: string } | null>(null);
  const id = useMemo(() => crypto.randomUUID(), [p === null]); // the payment's id, known before its entry
  const draft = p ? paymentEntry(bill, { id, ...p }, supplier, b.banks.find((k) => k.id === p.bank)?.ledger_account_id ?? null, { accounts: b.accounts, units: b.units, keys: b.keys }, state.paid) : null;
  const why = !draft ? null : "error" in draft ? draft.error : check(b, draft);
  const add = () => {
    if (!p || !draft || "error" in draft || why) return;
    const e = store.put("journal_entries", draft as JournalEntry);
    store.put("bill_payments", { id, bill_id: bill.id, paid_on: p.paid_on, amount: p.amount, method: p.method, bank_transaction_id: null, entry_id: e.id, note: p.note.trim() || null });
    toast("Paiement ajouté"); setP(null);
  };
  const remove = (x: BillPayment) => {
    if (isClosed(b, x.entry_id)) return;
    if (x.bank_transaction_id) {
      // recorded from a statement line: the line goes back to "à classer"
      if (x.entry_id) store.remove("journal_entries", x.entry_id);
      for (const t of b.transactions.filter((t) => t.entry_id && t.entry_id === x.entry_id)) store.put("bank_transactions", { id: t.id, entry_id: null });
    } else if (x.entry_id) store.remove("journal_entries", x.entry_id);
    store.remove("bill_payments", x.id); toast("Paiement retiré");
  };
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row"><b className="grow">Paiements</b><span className="small muted">{STATES[state.state]}{state.left > 0 ? ` · reste ${money(state.left)}` : ""}</span></div>
      {payments.map((x) => (
        <div key={x.id} className="row" style={{ gap: 8 }}>
          <span className="grow small">{x.paid_on} · {METHODS[x.method]}{x.bank_transaction_id ? <> · <Drill to={booksPath.bankLine(x.bank_transaction_id)}>ligne de relevé</Drill></> : ""}{x.entry_id ? "" : " · sans écriture"}{isClosed(b, x.entry_id) ? " · exercice fermé" : ""}</span>
          <span className="num">{x.entry_id ? <Drill to={booksPath.entry(x.entry_id)}>{money(x.amount)}</Drill> : money(x.amount)}</span>
          {!isClosed(b, x.entry_id) && <button className="icon-btn" aria-label={`Retirer le paiement du ${x.paid_on}`} onClick={() => remove(x)}><Trash2 /></button>}
        </div>
      ))}
      {p ? (
        <div className="card col" style={{ gap: 6 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <Field label="Date"><input type="date" className="input" value={p.paid_on} onChange={(e) => setP({ ...p, paid_on: e.target.value })} /></Field>
            <Field label="Montant ($)"><input type="number" step="0.01" inputMode="decimal" className="input" style={{ width: 130 }} value={p.amount} onChange={(e) => setP({ ...p, amount: Number(e.target.value) || 0 })} /></Field>
          </div>
          <Field label="Comment"><select className="input" value={p.method} onChange={(e) => setP({ ...p, method: e.target.value as PaymentMethod })}>
            {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {p.method !== "contrib_conjointes" && <Field label="Payé du compte"><select className="input" value={p.bank} onChange={(e) => setP({ ...p, bank: e.target.value })}>
            {from.map((k) => <option key={k.id} value={k.id}>{k.code} {k.label}</option>)}</select></Field>}
          <Field label="Note"><input className="input" value={p.note} onChange={(e) => setP({ ...p, note: e.target.value })} /></Field>
          <span className="small muted">Un paiement qui apparaît sur un relevé se classe plutôt depuis Banque : la ligne et le paiement restent liés.</span>
          {p.amount - Math.max(0, state.left) > 0.004 && <span className="small muted">{money(p.amount - Math.max(0, state.left))} de trop : inscrits au compte {PAYABLE}, à récupérer du fournisseur, pas en dépense.</span>}
          {why && <span className="small" style={{ color: "var(--danger)" }}>{why}</span>}
          <div className="row" style={{ gap: 8 }}><button className="btn grow" onClick={() => setP(null)}>Annuler</button>
            <button className="btn primary grow" disabled={!!why || !draft} onClick={add}>Ajouter</button></div>
        </div>
      ) : state.left > 0 && <button className="btn small" onClick={() => setP({ paid_on: today, amount: state.left, method: "eft", bank: from[0]?.id ?? "", note: "" })}><Plus />Paiement</button>}
    </div>
  );
}

function SupplierSheet({ supplier, b, onClose }: { supplier: Partial<Supplier>; b: Books; onClose: () => void }) {
  const [f, setF] = useState<Partial<Supplier>>(supplier);
  const clash = b.suppliers.some((s) => s.id !== f.id && s.name.trim().toLowerCase() === f.name?.trim().toLowerCase());
  const choices = pickable(b.accounts, [supplier.default_account]).filter((a) => a.kind === "depense" || a.kind === "actif").sort((x, y) => x.code.localeCompare(y.code));
  const save = () => {
    const clean = (s?: string | null) => s?.trim() || null;
    store.put("suppliers", { ...f, name: f.name!.trim(), contact: clean(f.contact), phone: clean(f.phone), email: clean(f.email), address: clean(f.address),
      bank_pattern: clean(f.bank_pattern), default_account: f.default_account || null, note: clean(f.note) } as Supplier);
    toast(f.id ? "Fournisseur modifié" : "Fournisseur ajouté"); onClose();
  };
  return (
    <Sheet title={f.id ? f.name! : "Nouveau fournisseur"} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!f.name?.trim() || clash} onClick={save}>Enregistrer</button>}>
      <Field label="Nom"><input className="input" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      {clash && <span className="small" style={{ color: "var(--danger)" }}>Un fournisseur porte déjà ce nom.</span>}
      <Field label="Personne-ressource"><input className="input" value={f.contact ?? ""} onChange={(e) => setF({ ...f, contact: e.target.value })} /></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Téléphone"><input className="input" inputMode="tel" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Courriel"><input className="input" inputMode="email" value={f.email ?? ""} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      </div>
      <Field label="Adresse"><input className="input" value={f.address ?? ""} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <Field label="Compte habituel"><AccountPicker accounts={choices} value={f.default_account ?? ""} onChange={(v) => setF({ ...f, default_account: v || null })}
        extra={[{ value: "", label: "Aucun" }]} /></Field>
      <Field label="Ses prélèvements au relevé" hint="Un ou plusieurs mots séparés par |, sans égard aux majuscules : la banque propose alors de classer ses retraits comme le paiement de sa facture.">
        <input className="input" value={f.bank_pattern ?? ""} onChange={(e) => setF({ ...f, bank_pattern: e.target.value })} /></Field>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.has_bills !== false} onChange={(e) => setF({ ...f, has_bills: e.target.checked })} /><span>Envoie des factures</span></label>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /><span>Fournisseur actuel</span></label>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}
