// Immeuble › Banque. The bank: a statement's lines (Desjardins' CSV read in the browser, or a PDF read by Claude), each
// waiting for the entry that records it; the first rule that matches drafts it, the adult accepts, changes or sets it
// aside. Everything goes through the store: it works offline and is sent when the network comes back.
import { type Col, SortHead, useColumns } from "../lib/table";
import { useDesktop } from "../lib/desktop";
import { AccountPicker } from "../components/AccountPicker";
import { FileUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type BankRule, type BankTransaction, type RuleAllocation, type RuleTemplate, type SectionCheck, type StatementLine, checkStatement, describeTemplate, draftEntry, draftsInTurn, matchRule, newLines, parseDesjardinsCsv } from "@shared/bank.ts";
import { checkEntry, inClosedPeriod, type JournalEntry } from "@shared/ledger.ts";
import { tenantFor } from "@shared/rent.ts";
import { type Bill, billState, paymentEntry, supplierFor } from "@shared/bills.ts";
import { AllocationPicker } from "../components/AllocationPicker";
import { confirmDialog, Empty, Field, Segmented, Sheet, toast } from "../components/ui";
import { readPdf } from "../lib/bank-pdf";
import { addDocument } from "../lib/documents";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { useTable } from "../lib/hooks";
import { store } from "../lib/store";

type Filter = "todo" | "done" | "aside";

function useBooks(buildingId: string) {
  const banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId && !b.deleted_at);
  const accounts = useTable("ledger_accounts"), units = useTable("building_units"), periods = useTable("fiscal_periods");
  const transactions = useTable("bank_transactions"), rules = useTable("bank_rules").filter((r) => r.building_id === buildingId);
  const entries = useTable("journal_entries"), leases = useTable("leases"), tenants = useTable("tenants");
  const suppliers = useTable("suppliers").filter((s) => s.building_id === buildingId), bills = useTable("bills").filter((b) => b.building_id === buildingId);
  const payments = useTable("bill_payments"), keys = useTable("allocation_keys");
  return { banks, accounts, units, periods, transactions, rules, entries, leases, tenants, suppliers, bills, payments, keys };
}

// The draft a line gets: from its rule, or from a template given by hand; with why it would be refused, if it would
function draftFor(tx: BankTransaction, template: RuleTemplate | null, books: ReturnType<typeof useBooks>) {
  const bank = books.banks.find((b) => b.id === tx.bank_account_id);
  if (!bank || !template) return null;
  const d = draftEntry(tx, template, { bank, banks: books.banks, accounts: books.accounts, units: books.units, transactions: books.transactions, leases: books.leases, keys: books.keys });
  if ("error" in d) return { error: d.error };
  const why = checkEntry(d.entry, { accounts: new Map(books.accounts.map((a) => [a.id, a])), units: books.units, periods: books.periods });
  return why ? { error: why } : d;
}

function record(d: { entry: Omit<JournalEntry, "id">; links: string[] }) {
  const e = store.put("journal_entries", d.entry as JournalEntry);
  for (const id of d.links) store.put("bank_transactions", { id, entry_id: e.id, ignored_at: null });
}

export function BankView({ buildingId }: { buildingId: string }) {
  const books = useBooks(buildingId);
  const current = books.banks.filter((b) => b.kind === "courant");
  // ?ligne=<id>: the line a figure led to, shown in its account and its list, marked
  const [params] = useSearchParams(), target = books.transactions.find((t) => t.id === params.get("ligne"));
  const [bankId, setBankId] = useState<string | null>(target?.bank_account_id ?? null);
  const bank = books.banks.find((b) => b.id === bankId) ?? current[0] ?? books.banks[0];
  const [filter, setFilter] = useState<Filter>(target ? (target.entry_id ? "done" : target.ignored_at ? "aside" : "todo") : "todo");
  useEffect(() => {
    if (!target) return;
    setBankId(target.bank_account_id);
    setFilter(target.entry_id ? "done" : target.ignored_at ? "aside" : "todo");
  }, [target?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<BankTransaction | null>(null);
  const mine = useMemo(() => books.transactions.filter((t) => t.bank_account_id === bank?.id).sort((a, b) => b.posted_on.localeCompare(a.posted_on) || (b.seq ?? 0) - (a.seq ?? 0)), [books.transactions, bank?.id]);
  const todo = mine.filter((t) => !t.entry_id && !t.ignored_at), done = mine.filter((t) => t.entry_id), aside = mine.filter((t) => t.ignored_at);
  const shown = filter === "todo" ? todo : filter === "done" ? done : aside;
  const at = target ? shown.findIndex((t) => t.id === target.id) : -1;
  const [limit, setLimit] = useState(60);
  useEffect(() => { if (at >= 0) document.getElementById(`tx-${target!.id}`)?.scrollIntoView({ block: "center" }); }, [at, target?.id]);
  const desk = useDesktop();
  // Every line waiting whose rule gives an entry that passes: classed at once, after one look at the list
  const ready = useMemo(() => filter !== "todo" ? [] : draftsInTurn(todo, books.transactions, (t, free) => {
    const r = suggestion(t, books), d = r && draftFor(t, r.template, { ...books, transactions: free });
    return d && !("error" in d) ? { ...d, name: r!.name } : null;
  }), [filter, todo, books]); // eslint-disable-line react-hooks/exhaustive-deps
  const classAll = async () => {
    if (!(await confirmDialog({ title: `Classer ${plural(ready.length, "ligne")} ?`, ok: "Classer",
      changes: ready.slice(0, 12).map((x) => ({ label: `${x.tx.posted_on} · ${x.tx.description}`, to: x.draft.name })),
      note: ready.length > 12 ? `Et ${ready.length - 12} autres. Chacune devient son écriture, comme avec « Classer ».` : "Chacune devient son écriture, comme avec « Classer »." }))) return;
    for (const x of ready) record(x.draft);
    toast(plural(ready.length, "ligne classée", "lignes classées"));
  };

  if (!books.banks.length) return <><Empty>Aucun compte bancaire. Ils arrivent avec la reprise des données de Brique.</Empty><ImportStatement buildingId={buildingId} /></>;
  return (
    <>
      {books.banks.length > 1 && <Segmented value={bank.id} onChange={setBankId} options={books.banks.map((b) => ({ value: b.id, label: b.code }))} />}
      <div className="row"><span className="grow small muted">{bank.label}</span>
        {mine[0]?.balance != null && <span className="small">Solde au {mine[0].posted_on} : <b className="num">{money(mine[0].balance)}</b></span>}</div>
      <Segmented value={filter} onChange={(f) => { setFilter(f); setLimit(60); }} options={[
        { value: "todo", label: `À classer (${todo.length})` }, { value: "done", label: `Classées (${done.length})` }, { value: "aside", label: `De côté (${aside.length})` }]} />
      {filter === "todo" && ready.length > 1 && <div className="row"><span className="grow small muted">{plural(ready.length, "ligne a", "lignes ont")} une règle qui passe.</span>
        <button className="btn primary" onClick={() => void classAll()}>Classer les {ready.length}</button></div>}
      {desk ? <BankTable rows={shown} books={books} target={target?.id} onOpen={setOpen} /> : <>
        <div className="card flush list">
          {shown.slice(0, Math.max(limit, at + 20)).map((t) => <Line key={t.id} tx={t} books={books} marked={t.id === target?.id} onOpen={() => setOpen(t)} />)}
          {!shown.length && <Empty>{filter === "todo" ? "Tout est classé." : "Rien ici."}</Empty>}
        </div>
        {shown.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 120)}>Voir plus ({shown.length - limit})</button>}
      </>}
      <ImportStatement buildingId={buildingId} />
      {open && <ClassifySheet tx={open} books={books} onClose={() => setOpen(null)} />}
    </>
  );
}

// The rule for a line, or, without one, the rent of the tenant whose transfers it reads like
function suggestion(tx: BankTransaction, books: ReturnType<typeof useBooks>): { name: string; template: RuleTemplate } | null {
  const rule = matchRule(tx.description, books.rules);
  if (rule) return rule;
  const tenant = tx.amount > 0 ? tenantFor(tx.description, books.tenants) : null;
  const lease = tenant && books.leases.filter((l) => !l.deleted_at && l.tenant_ids.includes(tenant.id) && l.start_date <= tx.posted_on)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
  const unit = lease && books.units.find((u) => u.id === lease.unit_id);
  return unit ? { name: `Loyer de ${tenant!.name}`, template: { kind: "rent", unit: unit.code } } : null;
}

function Line({ tx, books, marked, onOpen }: { tx: BankTransaction; books: ReturnType<typeof useBooks>; marked?: boolean; onOpen: () => void }) {
  const rule = !tx.entry_id && !tx.ignored_at ? suggestion(tx, books) : null;
  const bill = !rule && !tx.entry_id && !tx.ignored_at ? billsFor(tx, books)[0] : undefined;
  const draft = draftFor(tx, rule?.template ?? null, books);
  const entry = tx.entry_id ? books.entries.find((e) => e.id === tx.entry_id) : undefined;
  const accountsOf = (e: JournalEntry) => [...new Set(e.lines.map((l) => books.accounts.find((a) => a.id === l.account_id)?.code ?? "?"))].join(", ");
  return (
    <div id={`tx-${tx.id}`} className={`col${marked ? " marked" : ""}`} style={{ alignItems: "stretch", gap: 4 }}>
      <div className="row" style={{ gap: 10 }}>
        <span className="small muted num" style={{ minWidth: 86 }}>{tx.posted_on}</span>
        <span className="grow">{tx.description}</span>
        <span className="col" style={{ gap: 0, alignItems: "flex-end" }}>{tx.document_id
          ? <Drill to={booksPath.document(tx.document_id, tx.page)} title={`Voir le relevé${tx.page ? `, page ${tx.page}` : ""}`}><b className="num">{money(tx.amount)}</b></Drill>
          : <b className="num" style={{ color: tx.amount < 0 ? undefined : "var(--accent)" }}>{money(tx.amount)}</b>}
          {tx.balance != null && <span className="tiny muted num">Solde {money(tx.balance)}</span>}</span>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {entry && <span className="grow small muted">Écriture : <Drill to={booksPath.entry(entry.id)}>{accountsOf(entry)}</Drill></span>}
        {tx.entry_id && !entry && <span className="grow small muted">Écriture absente de cet appareil</span>}
        {tx.ignored_at && <span className="grow small muted">Mise de côté{tx.note ? ` : ${tx.note}` : ""}</span>}
        {!tx.entry_id && !tx.ignored_at && (
          <span className="grow small" style={{ color: draft && "error" in draft ? "var(--danger)" : undefined }}>
            {!rule ? <span className="muted">{bill ? `Facture de ${books.suppliers.find((s) => s.id === bill.supplier_id)?.name ?? "?"} à payer : Autrement` : "Aucune règle"}</span> : draft && "error" in draft ? draft.error : `${rule.name} : ${describeTemplate(rule.template, books.accounts, books.keys)}`}
          </span>
        )}
        {!tx.entry_id && !tx.ignored_at && draft && !("error" in draft) && <button className="btn small primary" onClick={() => { record(draft); toast("Classée"); }}>Classer</button>}
        <button className="btn small" onClick={onOpen}>{tx.entry_id || tx.ignored_at ? "Détails" : "Autrement"}</button>
      </div>
    </div>
  );
}

// On a computer: the lines as a table that sorts and filters, as in the former app
function BankTable({ rows, books, target, onOpen }: { rows: BankTransaction[]; books: ReturnType<typeof useBooks>; target?: string; onOpen: (t: BankTransaction) => void }) {
  const [limit, setLimit] = useState(200);
  const what = (t: BankTransaction) => {
    if (t.ignored_at) return `De côté${t.note ? ` : ${t.note}` : ""}`;
    const e = t.entry_id ? books.entries.find((x) => x.id === t.entry_id) : undefined;
    if (e) return [...new Set(e.lines.map((l) => books.accounts.find((a) => a.id === l.account_id)).filter((a) => a && a.id !== books.banks.find((b) => b.id === t.bank_account_id)?.ledger_account_id).map((a) => `${a!.code} ${a!.name}`))].join(", ");
    const r = suggestion(t, books);
    return r ? `${r.name} : ${describeTemplate(r.template, books.accounts, books.keys)}` : "Aucune règle";
  };
  const cols: Col<BankTransaction>[] = [
    { key: "date", label: "Date", kind: "date", value: (t) => t.posted_on, className: "left" },
    { key: "desc", label: "Description", value: (t) => t.description, className: "left" },
    { key: "montant", label: "Montant", kind: "number", value: (t) => t.amount },
    { key: "solde", label: "Solde", kind: "number", value: (t) => t.balance },
    { key: "classe", label: "Classement", value: what, className: "left" },
  ];
  const t = useColumns(rows, cols, "b_");
  const at = target ? t.rows.findIndex((x) => x.id === target) : -1;
  return (
    <>
      {t.filtered && <p className="tiny muted">{plural(t.rows.length, "ligne")} · <button className="link" onClick={t.clear}>effacer les filtres</button></p>}
      <div className="card flush scroll-x">
        <table className="dense bank-table">
          <SortHead cols={cols} t={t} extra={1} />
          <tbody>{t.rows.slice(0, Math.max(limit, at + 20)).map((x) => <BankRow key={x.id} tx={x} books={books} what={what(x)} marked={x.id === target} onOpen={() => onOpen(x)} />)}</tbody>
        </table>
        {!t.rows.length && <Empty>Rien ici.</Empty>}
      </div>
      {t.rows.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 400)}>Voir plus ({t.rows.length - limit})</button>}
    </>
  );
}

function BankRow({ tx, books, what, marked, onOpen }: { tx: BankTransaction; books: ReturnType<typeof useBooks>; what: string; marked: boolean; onOpen: () => void }) {
  const waiting = !tx.entry_id && !tx.ignored_at;
  const rule = waiting ? suggestion(tx, books) : null, draft = rule ? draftFor(tx, rule.template, books) : null;
  return (
    <tr id={`tx-${tx.id}`} className={marked ? "marked" : undefined}>
      <td className="left">{tx.posted_on}</td>
      <td className="left wrap">{tx.description}</td>
      <td className="num">{tx.document_id ? <Drill to={booksPath.document(tx.document_id, tx.page)} title={`Voir le relevé${tx.page ? `, page ${tx.page}` : ""}`}>{money(tx.amount)}</Drill> : money(tx.amount)}</td>
      <td className="num muted">{tx.balance != null ? money(tx.balance) : ""}</td>
      <td className="left wrap small">{tx.entry_id ? <Drill to={booksPath.entry(tx.entry_id)}>{what}</Drill>
        : <span style={draft && "error" in draft ? { color: "var(--danger)" } : waiting && !rule ? { color: "var(--muted)" } : undefined}>{draft && "error" in draft ? draft.error : what}</span>}</td>
      <td className="actions">
        {waiting && draft && !("error" in draft) && <button className="btn small primary" onClick={() => { record(draft); toast("Classée"); }}>Classer</button>}
        <button className="btn small" onClick={onOpen}>{waiting ? "Autrement" : "Détails"}</button>
      </td>
    </tr>
  );
}

type Hand = { account: string; allocation: RuleAllocation; unit?: string; bill?: string }; // unit: whose rent
const RENT = "__rent"; // the "account" choice for a unit's rent (kind "rent": receivable, and prepaid for what is over)
const BILL = "__bill"; // the "account" choice for a supplier's bill being paid (_shared/bills.ts)

const owed = (books: ReturnType<typeof useBooks>) =>
  books.bills.filter((b) => { const s = billState(b, books.payments).state; return s === "a_payer" || s === "partielle"; });
// The bills a withdrawal may pay: of the supplier it reads like, or of exactly what is left to pay; the likeliest first
function billsFor(tx: BankTransaction, books: ReturnType<typeof useBooks>): Bill[] {
  if (tx.amount >= 0) return [];
  const who = supplierFor(tx.description, books.suppliers);
  const score = (b: Bill) => (who && b.supplier_id === who.id ? 2 : 0) + (Math.abs(billState(b, books.payments).left + tx.amount) < 0.005 ? 1 : 0);
  return owed(books).filter((b) => score(b) > 0).sort((a, b) => score(b) - score(a) || a.issued_on.localeCompare(b.issued_on));
}

function ClassifySheet({ tx, books, onClose }: { tx: BankTransaction; books: ReturnType<typeof useBooks>; onClose: () => void }) {
  const bank = books.banks.find((b) => b.id === tx.bank_account_id)!;
  const choices = books.accounts.filter((a) => a.active && a.id !== bank.ledger_account_id).sort((a, b) => a.code.localeCompare(b.code));
  const units = books.units.filter((u) => u.building_id === bank.building_id && u.active).sort((a, b) => a.sort_order - b.sort_order);
  const likely = billsFor(tx, books)[0];
  const [hand, setHand] = useState<Hand>(likely ? { account: BILL, allocation: "all", bill: likely.id }
    : { account: choices.find((a) => a.kind === (tx.amount < 0 ? "depense" : "revenu"))?.code ?? choices[0]?.code ?? "", allocation: "all" });
  const openBills = owed(books).sort((a, b) => a.issued_on.localeCompare(b.issued_on));
  const supplierName = (b: Bill) => books.suppliers.find((s) => s.id === b.supplier_id)?.name ?? "?";
  const paying = hand.account === BILL ? books.bills.find((b) => b.id === (hand.bill ?? openBills[0]?.id)) : undefined;
  const paymentId = useMemo(() => crypto.randomUUID(), []); // known before the entry, which names it
  const [rule, setRule] = useState<{ on: boolean; pattern: string }>({ on: false, pattern: tx.description });
  const [note, setNote] = useState(tx.note ?? "");
  const acc = books.accounts.find((a) => a.code === hand.account);
  const rentUnit = hand.account === RENT ? (units.find((u) => u.code === hand.unit) ?? units.find((u) => !u.owner_occupied)) : undefined;
  const template: RuleTemplate = hand.account === RENT ? { kind: "rent", unit: rentUnit?.code ?? "" }
    : acc?.allocatable ? { account: hand.account, allocation: hand.allocation } : { account: hand.account };
  const draft = hand.account === BILL ? billDraft() : draftFor(tx, template, books);
  function billDraft() {
    if (!paying) return { error: "Choisis la facture." };
    const e = paymentEntry(paying, { id: paymentId, paid_on: tx.posted_on, amount: -tx.amount, method: "eft" }, books.suppliers.find((s) => s.id === paying.supplier_id),
      bank.ledger_account_id, { accounts: books.accounts, units: books.units, keys: books.keys }, billState(paying, books.payments).paid);
    if ("error" in e) return { error: e.error };
    const why = checkEntry(e, { accounts: new Map(books.accounts.map((a) => [a.id, a])), units: books.units, periods: books.periods });
    return why ? { error: why } : { entry: e, links: [tx.id] };
  }
  const entry = tx.entry_id ? books.entries.find((e) => e.id === tx.entry_id) : undefined;
  const name = (id: string) => { const a = books.accounts.find((x) => x.id === id); return a ? `${a.code} ${a.name}` : "?"; };
  const unitCode = (id: string) => units.find((u) => u.id === id)?.code ?? "?";

  const save = () => {
    if (!draft || "error" in draft) return;
    if (hand.account === BILL && paying) {
      const e = store.put("journal_entries", draft.entry as JournalEntry);
      store.put("bank_transactions", { id: tx.id, entry_id: e.id, ignored_at: null });
      store.put("bill_payments", { id: paymentId, bill_id: paying.id, paid_on: tx.posted_on, amount: -tx.amount, method: "eft", bank_transaction_id: tx.id, entry_id: e.id, note: null });
      toast("Paiement de la facture enregistré"); onClose(); return;
    }
    record(draft);
    if (rule.on && rule.pattern.trim()) {
      store.put("bank_rules", { building_id: bank.building_id, name: rule.pattern.trim().slice(0, 60), pattern: rule.pattern.trim(), match: "contains",
        template, priority: 100, active: true, note: null } as BankRule & { note: null });
    }
    toast("Classée"); onClose();
  };
  // The server keeps an entry of a closed year: taking its line or its payment away would let it be recorded twice
  const closed = !!entry && inClosedPeriod(entry.entry_date, books.periods);
  const unrecord = () => {
    if (!entry || closed) return;
    store.remove("journal_entries", entry.id);
    for (const p of books.payments.filter((x) => x.entry_id === entry.id)) store.remove("bill_payments", p.id); // a bill's payment goes with it
    for (const t of books.transactions.filter((x) => x.entry_id === entry.id)) store.put("bank_transactions", { id: t.id, entry_id: null });
    toast("Classement annulé"); onClose();
  };

  return (
    <Sheet title={tx.description} onClose={onClose} footer={closed ? undefined : entry ? <button className="btn danger grow" onClick={unrecord}>Annuler le classement</button>
      : tx.ignored_at ? <button className="btn grow" onClick={() => { store.put("bank_transactions", { id: tx.id, ignored_at: null }); onClose(); }}>Remettre à classer</button>
      : <>
          <button className="btn grow" onClick={() => { store.put("bank_transactions", { id: tx.id, ignored_at: new Date().toISOString(), note: note.trim() || null }); toast("Mise de côté"); onClose(); }}>Mettre de côté</button>
          <button className="btn primary grow" disabled={!draft || "error" in draft} onClick={save}>Classer</button>
        </>}>
      <p className="small muted">{tx.posted_on} · {bank.code} · <b className="num">{money(tx.amount)}</b>{tx.balance != null ? ` · solde ${money(tx.balance)}` : ""}
        {tx.document_id && <> · <Drill to={booksPath.document(tx.document_id, tx.page)}>le relevé{tx.page ? `, page ${tx.page}` : ""}</Drill></>}</p>
      {closed && <p className="small muted">Exercice fermé : le classement ne s'annule plus. Une erreur se corrige depuis <Drill to={booksPath.entry(entry.id)}>son écriture</Drill>.</p>}
      {entry ? (
        <div className="card flush list">
          {entry.lines.map((l, k) => (
            <div key={k} className="col" style={{ alignItems: "stretch", gap: 2 }}>
              <div className="row"><span className="grow">{name(l.account_id)}</span><span className="num">{l.debit ? `Débit ${money(l.debit)}` : `Crédit ${money(l.credit)}`}</span></div>
              {!!l.allocation?.length && <span className="small muted">{l.allocation.map((a) => `${unitCode(a.unit_id)} ${money(a.amount)}`).join(" · ")}</span>}
            </div>
          ))}
        </div>
      ) : !tx.ignored_at && <>
        <Field label="Compte"><AccountPicker accounts={choices} value={hand.account} onChange={(v) => setHand({ ...hand, account: v })}
          extra={[...(tx.amount > 0 ? [{ value: RENT, label: "Loyer d'un logement (avec trop-perçu)", search: "locataire" }] : []),
            ...(tx.amount < 0 && openBills.length > 0 ? [{ value: BILL, label: "Paiement d'une facture", search: "fournisseur" }] : [])]} /></Field>
        {hand.account === RENT && <Field label="Logement"><select className="input" value={rentUnit?.code ?? ""} onChange={(e) => setHand({ ...hand, unit: e.target.value })}>
          {units.filter((u) => !u.owner_occupied).map((u) => <option key={u.id} value={u.code}>{u.code}</option>)}</select></Field>}
        {hand.account === BILL && <Field label="Facture"><select className="input" value={paying?.id ?? ""} onChange={(e) => setHand({ ...hand, bill: e.target.value })}>
          {openBills.map((b) => <option key={b.id} value={b.id}>{supplierName(b)}{b.number ? ` ${b.number}` : ""} · {b.issued_on} · reste {money(billState(b, books.payments).left)}</option>)}</select></Field>}
        {hand.account === BILL && paying && Math.abs(billState(paying, books.payments).left + tx.amount) > 0.004 && <p className="small muted">Le retrait ne paie pas exactement ce qui reste : la facture restera {billState(paying, books.payments).left + tx.amount > 0 ? "payée en partie" : "payée en trop, et l'excédent inscrit au compte 2100, à récupérer du fournisseur"}.</p>}
        {hand.account !== RENT && hand.account !== BILL && acc?.allocatable && <AllocationPicker value={hand.allocation} onChange={(a) => setHand({ ...hand, allocation: a as RuleAllocation })}
          units={units} keys={books.keys} buildingId={bank.building_id} amount={Math.abs(tx.amount)} noAmounts />}
        {draft && "error" in draft && <p className="small" style={{ color: "var(--danger)" }}>{draft.error}</p>}
        {hand.account !== BILL && <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={rule.on} onChange={(e) => setRule({ ...rule, on: e.target.checked })} /><span>Faire de même la prochaine fois</span></label>}
        {rule.on && hand.account !== BILL && <Field label="Quand la description contient" hint="Les majuscules ne comptent pas. Une règle plus précise passe avant."><input className="input" value={rule.pattern} onChange={(e) => setRule({ ...rule, pattern: e.target.value })} /></Field>}
        <p className="small"><Drill to={booksPath.edit({ ligne: tx.id })}>Partager entre plusieurs comptes, ou saisir l'écriture à la main</Drill></p>
        <Field label="Note (si mise de côté)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. virement entre mes comptes" /></Field>
      </>}
    </Sheet>
  );
}

// A statement from Desjardins (AccèsD › Relevés › CSV): new lines added, those already there left alone
type Group = { key: string; code: string; title: string; lines: StatementLine[]; check: SectionCheck | null };
type Read = { file: string; groups: Group[]; skipped: number; notes: string[]; pdf?: { file: File; start: string | null; end: string | null } };
const norm = (code: string) => code.replace(/\s/g, "").toUpperCase();

// A statement, CSV (read here, offline) or PDF (read by Claude, then checked here): one group per account, each added
// to the account chosen for it. A PDF section whose balances do not follow cannot be added.
function ImportStatement({ buildingId }: { buildingId: string }) {
  const banks = useTable("bank_accounts").filter((b) => b.building_id === buildingId && !b.deleted_at), transactions = useTable("bank_transactions");
  const [read, setRead] = useState<Read | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const pick = async (f: File | undefined) => {
    setRead(null); setError("");
    if (!f) return;
    let r: Read;
    try {
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
        setBusy(true);
        const st = await readPdf(f);
        r = { file: f.name, skipped: 0, notes: st.notes ?? [], pdf: { file: f, start: st.period_start, end: st.period_end },
          groups: checkStatement(st).map((c, i) => ({ key: `${i}`, code: c.section.code, title: c.section.title, lines: c.lines, check: c })) };
      } else {
        const { lines, skipped } = parseDesjardinsCsv(await f.text());
        const codes = [...new Set(lines.map((l) => l.account))];
        r = { file: f.name, skipped, notes: [], groups: codes.map((code) => ({ key: code, code, title: "", lines: lines.filter((l) => l.account === code), check: null })) };
      }
    } catch (e) { setError((e as Error).message); return; } finally { setBusy(false); }
    const byCode = new Map(banks.map((b) => [norm(b.code), b.id]));
    setChosen(Object.fromEntries(r.groups.map((g) => [g.key, byCode.get(norm(g.code)) ?? ""])));
    setRead(r);
  };
  const plan = (read?.groups ?? []).map((g) => {
    const bankId = chosen[g.key] ?? "", { fresh, known, matched } = bankId ? newLines(g.lines, bankId, transactions) : { fresh: [], known: 0, matched: [] };
    return { g, bankId, fresh, known, matched, blocked: !!g.check && !g.check.ok };
  });
  const adding = plan.filter((p) => p.bankId && !p.blocked).reduce((n, p) => n + p.fresh.length, 0);
  // a PDF is kept as the statement: the lines already there are tied to it too, with their page
  const linking = read?.pdf ? plan.filter((p) => p.bankId && !p.blocked).reduce((n, p) => n + p.matched.length, 0) : 0;
  const add = async () => {
    if (!read) return;
    let doc: { id: string } | null = null;
    if (read.pdf) {
      const { file, start, end } = read.pdf;
      try {
        doc = await addDocument(file, { building_id: buildingId, kind: "releve", title: start && end ? `Relevé du ${start} au ${end}` : `Relevé ${file.name}`,
          period_start: start, period_end: end, doc_date: end });
      } catch (e) { setError((e as Error).message); return; }
    }
    const on = (l: StatementLine) => (doc ? { document_id: doc.id, page: l.page ?? null } : {});
    for (const p of plan) if (p.bankId && !p.blocked) {
      for (const l of p.fresh)
        store.put("bank_transactions", { bank_account_id: p.bankId, posted_on: l.posted_on, seq: l.seq, description: l.description, amount: l.amount, balance: l.balance,
          interest: l.interest, capital: l.capital, entry_id: null, ignored_at: null, file: read.file, note: null, ...on(l) } as BankTransaction);
      if (doc) for (const m of p.matched) store.put("bank_transactions", { id: m.id, ...on(m.line) });
    }
    toast([adding && plural(adding, "ligne ajoutée", "lignes ajoutées"), doc && "relevé gardé"].filter(Boolean).join(", ") || "Rien à ajouter"); setRead(null);
  };
  const where = (g: Group, i: number) => { const l = g.check!.section.lines[i]; return l ? `Le ${l.date}, « ${l.description} »` : "Au solde final"; };
  return (
    <div className="card col" style={{ gap: 8 }}>
      <div className="row"><FileUp /><b className="grow">Importer un relevé</b></div>
      <p className="small muted">Le CSV de Desjardins est lu ici, dans le navigateur, même hors ligne. Un PDF est lu par Claude (le fichier passe par
        l'API d'Anthropic, qui ne le garde pas), puis l'app vérifie que les soldes se suivent du solde reporté au solde final avant de proposer quoi que ce soit ;
        le PDF est ensuite gardé dans Hestia, et chaque montant l'ouvre à sa page. Les lignes déjà là ne sont pas ajoutées deux fois : un relevé PDF d'un mois
        déjà importé en CSV s'y rattache.</p>
      <Field label="Relevé (CSV ou PDF)"><input type="file" accept=".csv,text/csv,.pdf,application/pdf" className="input" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} /></Field>
      {busy && <span className="small muted" role="status">Claude lit le relevé… (une minute environ)</span>}
      {error && <span className="small" style={{ color: "var(--danger)" }}>{error}</span>}
      {read && <>
        {!read.groups.length && <span className="small">Aucune ligne trouvée dans ce relevé.</span>}
        {plan.map(({ g, bankId, fresh, known, blocked }) => (
          <div key={g.key} className="col" style={{ gap: 4, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
            <Field label={`Compte ${g.code}${g.title ? ` · ${g.title}` : ""}`}>
              <select className="input" value={bankId} onChange={(e) => setChosen({ ...chosen, [g.key]: e.target.value })}>
                <option value="">Ne pas importer</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.label}</option>)}
              </select>
            </Field>
            <span className="small">{plural(g.lines.length, "ligne")}{bankId ? ` · ${plural(fresh.length, "nouvelle", "nouvelles")} · ${known} déjà là` : ""}</span>
            {g.check?.ok && <span className="small muted">{g.check.unchecked ? "Pas de solde reporté : les soldes se suivent à partir de la première ligne, jusqu'au solde final." : "Les soldes se suivent, du solde reporté au solde final."}</span>}
            {g.check && [...g.check.breaks, ...(g.check.closing ? [g.check.closing] : [])].slice(0, 6).map((b) => (
              <span key={b.index} className="small" style={{ color: "var(--danger)" }}>{where(g, b.index)} : solde attendu {money(b.expected)}, imprimé {money(b.printed)}.</span>
            ))}
            {g.check && g.check.outside.slice(0, 4).map((i) => <span key={`o${i}`} className="small" style={{ color: "var(--danger)" }}>{where(g, i)} : date hors de la période du relevé.</span>)}
            {blocked && <span className="small" style={{ color: "var(--warn)" }}>Cette section ne sera pas ajoutée : une ligne a été mal lue, ou manque. Réessaie, ou importe le CSV de ces jours.</span>}
          </div>
        ))}
        {read.notes.map((n, i) => <span key={i} className="small" style={{ color: "var(--warn)" }}>Claude : {n}</span>)}
        {!!read.skipped && <span className="small">{plural(read.skipped, "ligne illisible", "lignes illisibles")}</span>}
        <button className="btn primary" disabled={!adding && !linking} onClick={() => void add()}>
          {read.pdf ? `Garder le relevé${adding ? ` et ajouter ${plural(adding, "ligne")}` : ""}` : `Ajouter ${plural(adding, "ligne")}`}</button>
        {read.pdf && <span className="small muted">Le PDF est gardé dans Hestia (privé) : chaque montant de ce relevé l'ouvre à sa page{linking ? `, y compris les ${plural(linking, "ligne déjà là", "lignes déjà là")}` : ""}.</span>}
      </>}
    </div>
  );
}
