// Immeuble › Journal, Grand livre, Balance, and an entry on its own page: the books as an accountant reads them on a
// computer, dense, every figure a link to what makes it up (src/lib/books-nav.tsx). The filters live in the address, so
// that a tab, a link or a window opened apart shows the same thing.
import { type Col, SortHead, useColumns } from "../lib/table";
import { AccountPicker } from "../components/AccountPicker";
import { DriveIcons } from "../components/DriveLinks";
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { type AccountKind, type JournalEntry, checkEntry, inClosedPeriod, accountLedger, amountOf, balanceSheet, cents, dollars, trialBalance } from "@shared/ledger.ts";
import { Empty, Segmented, confirmDialog, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { plural } from "../lib/domain";
import { type Evidence, KINDS as DOC_KINDS, evidenceIndex } from "@shared/documents.ts";
import { reversed } from "../lib/entry-form";
import { RowHistory } from "./BooksHistory";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const SOURCES: Record<string, string> = { manual: "Saisie", bank: "Banque", rent: "Loyer", bill: "Facture", adjustment: "Ajustement", opening: "Ouverture", import: "Reprise" };
const KINDS: [AccountKind, string][] = [["actif", "Actif"], ["passif", "Passif"], ["capitaux", "Capitaux propres"], ["revenu", "Revenus"], ["depense", "Dépenses"]];
const num = (x: number) => (x ? money(x) : "");

function useParam() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = (o: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: true });
  };
  return { get, set };
}
function useYears(buildingId: string) {
  const entries = useTable("journal_entries");
  return useMemo(() => [...new Set(entries.filter((e) => e.building_id === buildingId).map((e) => Number(e.entry_date.slice(0, 4))))].sort((a, b) => b - a), [entries, buildingId]);
}
// A period: a year, everything, or two dates
function Period({ years, du, au, onChange }: { years: number[]; du: string; au: string; onChange: (du: string, au: string) => void }) {
  const year = du.endsWith("-01-01") && au === `${du.slice(0, 4)}-12-31` ? du.slice(0, 4) : du || au ? "autre" : "";
  return (
    <>
      <label className="filter"><span>Période</span>
        <select className="input" value={year} onChange={(e) => {
          const v = e.target.value;
          if (!v) onChange("", ""); else if (v !== "autre") onChange(`${v}-01-01`, `${v}-12-31`); else onChange(du || `${years[0]}-01-01`, au || `${years[0]}-12-31`);
        }}>
          <option value="">Depuis le début</option>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
          <option value="autre">Du… au…</option>
        </select></label>
      {year === "autre" && <>
        <label className="filter"><span>Du</span><input type="date" className="input" value={du} onChange={(e) => onChange(e.target.value, au)} /></label>
        <label className="filter"><span>Au</span><input type="date" className="input" value={au} onChange={(e) => onChange(du, e.target.value)} /></label>
      </>}
    </>
  );
}

// ---------- Journal ----------
const ALL = [{ value: "", label: "Tous les comptes" }];
export function JournalView({ buildingId }: { buildingId: string }) {
  const navigate = useNavigate();
  const entries = useTable("journal_entries"), accounts = useTable("ledger_accounts"), years = useYears(buildingId);
  const p = useParam(), du = p.get("du"), au = p.get("au"), source = p.get("source"), q = p.get("q"), compte = p.get("compte");
  const [limit, setLimit] = useState(300);
  const acc = accounts.find((a) => a.code === compte);
  const code = (id: string) => accounts.find((a) => a.id === id)?.code ?? "?";
  const list = useMemo(() => {
    const words = q.trim().toLowerCase(), amount = words ? amountOf(words) : null;
    return entries.filter((e) => e.building_id === buildingId && (!du || e.entry_date >= du) && (!au || e.entry_date <= au) && (!source || e.source === source)
      && (!acc || e.lines.some((l) => l.account_id === acc.id))
      && (!words || (amount != null ? e.lines.some((l) => cents(l.debit || l.credit || 0) === cents(amount)) : [e.description, e.note, ...e.lines.map((l) => l.memo)].some((x) => x?.toLowerCase().includes(words)))))
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id.localeCompare(a.id));
  }, [entries, buildingId, du, au, source, acc, q]);
  const several = useTable("buildings").length > 1;
  const total = (e: JournalEntry) => dollars(e.lines.reduce((s, l) => s + cents(l.debit || 0), 0));
  const codes = (e: JournalEntry) => [...new Set(e.lines.map((l) => code(l.account_id)))].join(", ");
  const cols: Col<JournalEntry>[] = [
    { key: "date", label: "Date", kind: "date", value: (e) => e.entry_date },
    { key: "desc", label: "Description", value: (e) => e.description, className: "left" },
    { key: "comptes", label: "Comptes", value: codes, className: "left" },
    { key: "origine", label: "Origine", value: (e) => SOURCES[e.source] ?? e.source, className: "left" },
    { key: "montant", label: "Montant", kind: "number", value: total },
  ];
  const t = useColumns(list, cols);
  return (
    <>
      <div className="filters">
        <Period years={years} du={du} au={au} onChange={(a, b) => p.set({ du: a, au: b })} />
        <label className="filter account"><span>Compte</span><AccountPicker accounts={accounts} value={compte} onChange={(v) => p.set({ compte: v })} extra={ALL} /></label>
        <label className="filter"><span>Origine</span><select className="input" value={source} onChange={(e) => p.set({ source: e.target.value })}>
          <option value="">Toutes</option>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="filter grow"><span>Chercher</span><input className="input" value={q} placeholder="Mots, ou un montant (1262,53)" onChange={(e) => p.set({ q: e.target.value })} /></label>
        <button className="btn primary" onClick={() => navigate(booksPath.edit(several ? { immeuble: buildingId } : {}))}><Plus />Nouvelle écriture</button>
      </div>
      <p className="tiny muted">{plural(t.rows.length, "écriture")}{t.filtered && <> · <button className="link" onClick={t.clear}>effacer les filtres des colonnes</button></>}</p>
      <div className="card flush scroll-x">
        <table className="dense">
          <SortHead cols={cols} t={t} />
          <tbody>
            {t.rows.slice(0, limit).map((e) => (
              <tr key={e.id}>
                <td>{e.entry_date}</td>
                <td className="left wrap"><Drill to={booksPath.entry(e.id)}>{e.description || "(sans description)"}</Drill></td>
                <td className="left">{codes(e)}</td>
                <td className="left muted">{SOURCES[e.source] ?? e.source}</td>
                <td><Drill to={booksPath.entry(e.id)}>{money(total(e))}</Drill></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!t.rows.length && <Empty>Aucune écriture.</Empty>}
      </div>
      {t.rows.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 1000)}>Voir plus ({list.length - limit})</button>}
    </>
  );
}

// ---------- Grand livre ----------
export function LedgerView({ buildingId }: { buildingId: string }) {
  const entries = useTable("journal_entries"), accounts = useTable("ledger_accounts"), years = useYears(buildingId);
  const units = useTable("building_units").filter((u) => u.building_id === buildingId).sort((a, b) => a.sort_order - b.sort_order);
  const p = useParam(), compte = p.get("compte"), du = p.get("du"), au = p.get("au"), logement = p.get("logement"), q = p.get("q");
  const [limit, setLimit] = useState(500);
  const account = accounts.find((a) => a.code === compte), unit = units.find((u) => u.code === logement);
  const led = useMemo(() => (account ? accountLedger(entries, account, { building_id: buildingId, from: du || null, to: au || null, unit_id: unit?.id, search: q }) : null),
    [entries, account, buildingId, du, au, unit?.id, q]);
  const code = (id: string) => accounts.find((a) => a.id === id)?.code ?? "?";
  const period = { du: du || null, au: au || null };
  const evidence = useEvidence();
  return (
    <>
      <div className="filters">
        <label className="filter account"><span>Compte</span><AccountPicker accounts={accounts} value={compte} onChange={(v) => p.set({ compte: v })} /></label>
        <Period years={years} du={du} au={au} onChange={(a, b) => p.set({ du: a, au: b })} />
        {account?.allocatable && <label className="filter"><span>Logement</span><select className="input" value={logement} onChange={(e) => p.set({ logement: e.target.value })}>
          <option value="">Tous (montant entier)</option>{units.map((u) => <option key={u.id} value={u.code}>{u.code}{u.owner_occupied ? " (la famille)" : ""} : sa part</option>)}</select></label>}
        <label className="filter grow"><span>Chercher</span><input className="input" value={q} placeholder="Mots, ou un montant" onChange={(e) => p.set({ q: e.target.value })} /></label>
      </div>
      {!account ? <Empty>Choisis un compte, ou pars de la <Drill to={booksPath.balance({})}>balance</Drill>.</Empty> : led && (
        <>
          <div className="row" style={{ gap: 12 }}>
            <h2 className="grow">{account.code} {account.name}{unit ? ` · part du ${unit.code}` : ""}</h2>
            <span className="small">Solde {au ? `au ${au}` : "actuel"} : <b className="num">{money(led.closing)}</b></span>
          </div>
          <div className="card flush scroll-x">
            <table className="dense">
              <thead><tr><th>Date</th><th className="left">Écriture</th><th className="left">Contrepartie</th><th className="left">Mémo</th><th className="left">Pièce</th><th>Débit</th><th>Crédit</th><th>Solde</th></tr></thead>
              <tbody>
                {du && <tr className="muted"><td>{du}</td><td className="left" colSpan={6}>Solde reporté</td><td>{money(led.opening)}</td></tr>}
                {led.rows.slice(0, limit).map((r) => (
                  <tr key={`${r.entry.id}:${r.line}`}>
                    <td>{r.date}</td>
                    <td className="left wrap"><Drill to={booksPath.entry(r.entry.id)}>{r.description || "(sans description)"}</Drill></td>
                    <td className="left">{r.others.map((id, k) => <span key={id}>{k ? ", " : ""}<Drill to={booksPath.ledger({ compte: code(id), ...period })}>{code(id)}</Drill></span>)}</td>
                    <td className="left wrap muted">{r.memo}</td>
                    <td className="left"><EvidenceLinks list={evidence.get(r.entry.id)} /></td>
                    <td>{r.debit ? <Drill to={booksPath.entry(r.entry.id)}>{money(r.debit)}</Drill> : ""}</td>
                    <td>{r.credit ? <Drill to={booksPath.entry(r.entry.id)}>{money(r.credit)}</Drill> : ""}</td>
                    <td>{money(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="sum"><td /><td className="left" colSpan={4}>{plural(led.rows.length, "ligne")}{q ? " trouvée" + (led.rows.length > 1 ? "s" : "") : ""}</td>
                <td>{money(led.debit)}</td><td>{money(led.credit)}</td><td>{money(led.closing)}</td></tr></tfoot>
            </table>
          </div>
          {led.rows.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 2000)}>Voir plus ({led.rows.length - limit})</button>}
          {q && <p className="tiny muted">Le solde de chaque ligne est celui du compte entier, recherche ou non.</p>}
        </>
      )}
    </>
  );
}

// ---------- Balance ----------
// Two readings of a year: the balances at its end (the balance sheet's accounts since the start, the income and expenses
// of the year, the earlier years' results as one line), or what moved during it.
export function TrialView({ buildingId }: { buildingId: string }) {
  const entries = useTable("journal_entries"), accounts = useTable("ledger_accounts"), years = useYears(buildingId);
  const p = useParam(), annee = Number(p.get("annee")) || years[0] || new Date().getFullYear(), vue = p.get("vue") === "mouvements" ? "mouvements" : "soldes";
  const from = `${annee}-01-01`, end = `${annee}-12-31`;
  const t = useMemo(() => {
    if (vue === "mouvements") return { rows: trialBalance(entries, accounts, { from, to: end, building_id: buildingId }), retained: 0 };
    const sheet = trialBalance(entries, accounts, { to: end, building_id: buildingId }).filter((r) => ["actif", "passif", "capitaux"].includes(r.account.kind));
    const result = trialBalance(entries, accounts, { from, to: end, building_id: buildingId }).filter((r) => r.account.kind === "revenu" || r.account.kind === "depense");
    return { rows: [...sheet, ...result], retained: balanceSheet(entries, accounts, end, from, buildingId).retained };
  }, [entries, accounts, vue, from, end, buildingId]);
  // In the "soldes" reading, a balance sits on its natural side (a negative one on the other)
  const side = (r: (typeof t.rows)[number]) => {
    if (vue === "mouvements") return { d: r.debit, c: r.credit };
    const v = dollars(cents(r.debit) - cents(r.credit));
    return v >= 0 ? { d: v, c: 0 } : { d: 0, c: -v };
  };
  const totalD = dollars(t.rows.reduce((s, r) => s + cents(side(r).d), 0)), totalC = dollars(t.rows.reduce((s, r) => s + cents(side(r).c), 0) + Math.max(0, cents(t.retained)));
  const totalD2 = dollars(cents(totalD) + Math.max(0, -cents(t.retained)));
  const period = (k: AccountKind) => vue === "mouvements" || k === "revenu" || k === "depense" ? { du: from, au: end } : { au: end };
  return (
    <>
      <div className="filters">
        <label className="filter"><span>Année</span><select className="input" value={annee} onChange={(e) => p.set({ annee: e.target.value })}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <Segmented value={vue} onChange={(v) => p.set({ vue: v === "soldes" ? null : v })} options={[{ value: "soldes", label: `Soldes au 31 décembre` }, { value: "mouvements", label: "Mouvements de l'année" }]} />
        <span className="grow" />
        <span className={`tag ${cents(totalD2) === cents(totalC) ? "accent" : "danger"}`}>{cents(totalD2) === cents(totalC) ? "Équilibrée" : `Écart de ${money(dollars(cents(totalD2) - cents(totalC)))}`}</span>
      </div>
      <div className="card flush scroll-x">
        <table className="dense">
          <thead><tr><th className="left">Compte</th><th className="left">Nom</th><th>Débit</th><th>Crédit</th></tr></thead>
          {KINDS.map(([k, label]) => {
            const rows = t.rows.filter((r) => r.account.kind === k);
            if (!rows.length && !(k === "capitaux" && t.retained)) return null;
            return (
              <tbody key={k}>
                <tr className="group"><td className="left" colSpan={4}><span className="stay">{label}</span></td></tr>
                {rows.map((r) => {
                  const s = side(r), to = booksPath.ledger({ compte: r.account.code, ...period(k) });
                  return (
                    <tr key={r.account.id}>
                      <td className="left"><Drill to={to}>{r.account.code}</Drill></td>
                      <td className="left">{r.account.name}</td>
                      <td>{s.d ? <Drill to={to}>{money(s.d)}</Drill> : ""}</td>
                      <td>{s.c ? <Drill to={to}>{money(s.c)}</Drill> : ""}</td>
                    </tr>
                  );
                })}
                {k === "capitaux" && vue === "soldes" && !!t.retained && (
                  <tr><td className="left muted">—</td><td className="left">Résultats des années passées (calculés)</td>
                    <td>{t.retained < 0 ? money(-t.retained) : ""}</td><td>{t.retained > 0 ? money(t.retained) : ""}</td></tr>
                )}
              </tbody>
            );
          })}
          <tfoot><tr className="sum"><td className="left" colSpan={2}><span className="stay">Total</span></td><td>{money(totalD2)}</td><td>{money(totalC)}</td></tr></tfoot>
        </table>
        {!t.rows.length && <Empty>Aucune écriture en {annee}.</Empty>}
      </div>
      <p className="tiny muted">{vue === "soldes"
        ? "Actif, passif et capitaux : depuis le début, au 31 décembre. Revenus et dépenses : ceux de l'année. Hestia ne ferme pas les résultats par une écriture : ceux des années passées sont calculés."
        : "Le total des débits et des crédits de chaque compte pendant l'année."} Chaque montant mène au grand livre du compte.</p>
    </>
  );
}

// ---------- Evidence: the statement or the bill behind an entry ----------
function useEvidence() {
  const documents = useTable("documents"), transactions = useTable("bank_transactions"), payments = useTable("bill_payments"), bills = useTable("bills");
  return useMemo(() => evidenceIndex({ documents, transactions, payments, bills }), [documents, transactions, payments, bills]);
}
const evidenceLabel = (e: Evidence) => (e.document.kind === "releve" ? `Relevé${e.page ? ` p. ${e.page}` : ""}` : DOC_KINDS[e.document.kind]);
function EvidenceLinks({ list }: { list?: Evidence[] }) {
  if (!list?.length) return null;
  return <>{list.map((e, k) => <span key={k}>{k ? ", " : ""}<Drill to={booksPath.document(e.document.id, e.page)} title={e.document.title}>{evidenceLabel(e)}</Drill></span>)}</>;
}

// ---------- An entry ----------
export function EntryView({ id }: { id: string }) {
  const entries = useTable("journal_entries"), accounts = useTable("ledger_accounts"), allUnits = useTable("building_units");
  const transactions = useTable("bank_transactions"), banks = useTable("bank_accounts"), payments = useTable("bill_payments"), bills = useTable("bills"), suppliers = useTable("suppliers");
  const keys = useTable("allocation_keys"), periods = useTable("fiscal_periods"), navigate = useNavigate(), { tz } = useHousehold(), today = useToday(tz);
  const evidence = useEvidence();
  const e = entries.find((x) => x.id === id);
  if (!e) return <Empty>Cette écriture n'est pas sur cet appareil (supprimée, ou pas encore reçue).</Empty>;
  const units = allUnits.filter((u) => u.building_id === e.building_id).sort((a, b) => a.sort_order - b.sort_order);
  const shown = units.filter((u) => e.lines.some((l) => l.allocation?.some((a) => a.unit_id === u.id)));
  const year = booksPath.year(Number(e.entry_date.slice(0, 4)));
  const acc = (aid: string) => accounts.find((a) => a.id === aid);
  const supplierOf = (billId: string) => { const b = bills.find((x) => x.id === billId); return b ? `${suppliers.find((s) => s.id === b.supplier_id)?.name ?? "?"}${b.number ? ` n° ${b.number}` : ""} du ${b.issued_on}` : "Facture"; };
  const bankLines = transactions.filter((t) => t.entry_id === id);
  const paid = payments.filter((x) => x.entry_id === id), accrued = bills.filter((b) => b.entry_id === id);
  const reversedBy = entries.filter((x) => x.reverses_id === id), original = e.reverses_id ? entries.find((x) => x.id === e.reverses_id) : undefined;
  const d = dollars(e.lines.reduce((s, l) => s + cents(l.debit || 0), 0)), c = dollars(e.lines.reduce((s, l) => s + cents(l.credit || 0), 0));
  const brique = e.source_ref?.match(/^brique:(\d+)$/)?.[1];
  const closed = inClosedPeriod(e.entry_date, periods), billOf = paid[0]?.bill_id ?? accrued[0]?.id;
  // Undoing an entry of a closed year: its reversal, dated today
  const reverse = async () => {
    const back = { building_id: e.building_id, entry_date: today, description: `Contrepassation : ${e.description}`, source: "adjustment", source_ref: null,
      lines: reversed(e.lines), reverses_id: e.id, note: `Annule l'écriture du ${e.entry_date}` };
    const why = checkEntry(back, { accounts: new Map(accounts.map((a) => [a.id, a])), units: allUnits, periods });
    if (why) { toast(why); return; }
    if (!await confirmDialog({ title: "Contrepasser cette écriture ?", ok: "Contrepasser", changes: [{ label: "Écriture", to: `${back.description}, au ${today}` }],
      note: "L'écriture reste dans son exercice ; la contrepassation l'annule à la date d'aujourd'hui." })) return;
    navigate(booksPath.entry(store.put("journal_entries", back as JournalEntry).id));
  };
  const remove = async () => {
    if (!await confirmDialog({ title: "Supprimer cette écriture ?", ok: "Supprimer", danger: true, changes: [{ label: "Écriture", from: `${e.entry_date} · ${e.description}`, to: "Supprimée" }],
      note: "Elle reste au journal des modifications ; ses lignes ne comptent plus." })) return;
    store.remove("journal_entries", e.id); toast("Écriture supprimée");
    navigate("/immeuble/journal", { replace: true });
  };
  return (
    <>
      <div className="card col" style={{ gap: 4 }}>
        <h2>{e.description || "(sans description)"}</h2>
        <span className="small muted">{e.entry_date} · {SOURCES[e.source] ?? e.source}{brique ? ` · écriture n° ${brique} de Brique` : ""}{closed ? " · exercice fermé" : ""}</span>
        {e.note && <span className="small">{e.note}</span>}
        <div className="row wrap" style={{ gap: 8, marginTop: 6 }}>
          {billOf ? <button className="btn small" onClick={() => navigate(booksPath.bill(billOf))}>Modifier avec la facture</button>
            : closed ? !reversedBy.length && <>{/* once only: a second reversal would take it away twice */}
                <button className="btn small" onClick={() => navigate(booksPath.edit({ corrige: e.id }))}>Corriger</button>
                <button className="btn small" onClick={() => void reverse()}>Contrepasser</button>
              </>
            : <button className="btn small" onClick={() => navigate(booksPath.edit({ de: e.id }))}>Modifier</button>}
          <button className="btn small" onClick={() => navigate(booksPath.edit({ copie: e.id }))}>Copier</button>
          {!closed && !billOf && !bankLines.length && !reversedBy.length && <button className="btn small danger" onClick={() => void remove()}>Supprimer</button>}
        </div>
      </div>
      <div className="card flush scroll-x">
        <table className="dense">
          <thead><tr><th className="left">Compte</th><th className="left">Mémo</th><th>Débit</th><th>Crédit</th>{shown.map((u) => <th key={u.id}>{u.code}{u.owner_occupied ? " (famille)" : ""}</th>)}</tr></thead>
          <tbody>
            {e.lines.map((l, k) => {
              const a = acc(l.account_id);
              return (
                <tr key={k}>
                  <td className="left">{a ? <Drill to={booksPath.ledger({ compte: a.code, ...year })}>{a.code} {a.name}</Drill> : "?"}</td>
                  <td className="left wrap muted">{l.memo}{l.key_id && <span className="tag" style={{ marginLeft: l.memo ? 6 : 0 }}>Clé {keys.find((k) => k.id === l.key_id)?.name ?? "retirée"}</span>}</td>
                  <td>{num(l.debit)}</td><td>{num(l.credit)}</td>
                  {shown.map((u) => {
                    const al = l.allocation?.find((x) => x.unit_id === u.id);
                    return <td key={u.id}>{al && a ? <Drill to={booksPath.ledger({ compte: a.code, logement: u.code, ...year })} title={`${al.percent} %`}>{money(al.amount)}</Drill> : ""}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr className="sum"><td className="left" colSpan={2}><span className="stay">{d === c ? "Équilibrée" : "Déséquilibrée"}</span></td><td>{money(d)}</td><td>{money(c)}</td>{shown.map((u) => <td key={u.id} />)}</tr></tfoot>
        </table>
      </div>
      {!!evidence.get(e.id)?.length && (
        <>
          <div className="section-title"><h2>Pièces</h2></div>
          <div className="card flush list">
            {evidence.get(e.id)!.map((x, k) => (
              <div key={k} className="row" style={{ gap: 10 }}>
                <span className="small muted row-kind">{evidenceLabel(x)}</span>
                <span className="grow"><Drill to={booksPath.document(x.document.id, x.page)}>{x.document.title}</Drill></span>
                <span className="small muted">{x.what !== x.document.title ? x.what : ""}</span>
                <DriveIcons d={x.document} />
              </div>
            ))}
          </div>
        </>
      )}
      {!!(bankLines.length || paid.length || accrued.length || original || reversedBy.length) && (
        <>
          <div className="section-title"><h2>D'où elle vient, ce qui s'y rattache</h2></div>
          <div className="card flush list">
            {bankLines.map((t) => (
              <div key={t.id} className="row" style={{ gap: 10 }}>
                <span className="small muted row-kind">Relevé {banks.find((b) => b.id === t.bank_account_id)?.code ?? ""}</span>
                <span className="grow"><Drill to={booksPath.bankLine(t.id)}>{t.posted_on} · {t.description}</Drill></span>
                <span className="num">{money(t.amount)}</span>
              </div>
            ))}
            {paid.map((x) => (
              <div key={x.id} className="row" style={{ gap: 10 }}>
                <span className="small muted row-kind">Paiement</span>
                <span className="grow"><Drill to={booksPath.bill(x.bill_id)}>{supplierOf(x.bill_id)}</Drill></span><span className="num">{money(x.amount)}</span>
              </div>
            ))}
            {accrued.map((b) => (
              <div key={b.id} className="row" style={{ gap: 10 }}>
                <span className="small muted row-kind">Facture</span>
                <span className="grow"><Drill to={booksPath.bill(b.id)}>{supplierOf(b.id)}</Drill></span><span className="num">{money(b.total)}</span>
              </div>
            ))}
            {original && <div className="row" style={{ gap: 10 }}><span className="small muted row-kind">Corrige</span>
              <span className="grow"><Drill to={booksPath.entry(original.id)}>{original.entry_date} · {original.description}</Drill></span></div>}
            {reversedBy.map((x) => <div key={x.id} className="row" style={{ gap: 10 }}><span className="small muted row-kind">Corrigée par</span>
              <span className="grow"><Drill to={booksPath.entry(x.id)}>{x.entry_date} · {x.description}</Drill></span></div>)}
          </div>
        </>
      )}
      <RowHistory id={e.id} />
    </>
  );
}
