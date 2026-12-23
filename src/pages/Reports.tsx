// Immeuble › Rapports: a year's rental income as the tax return wants it (the family's unit apart, the DPA within its
// limit), per unit, the balance sheet, the analysis (value, equity, return, what living there costs), and the archives
// to download onto a trusted device (_shared/reports.ts). Everything is computed on the device, from the books.
import { Download, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { type Books, type OwnerRent, type PropertyValuation, analysis, journalCsv, rentalYear, yearBalance } from "@shared/reports.ts";
import { type IncomeRow, type TrialRow, equityByOwner } from "@shared/ledger.ts";
import { cashFlow, financingLabels, flowLabel } from "@shared/cash-flow.ts";
import { Empty, Field, Segmented, Sheet, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { archiveName, yearDocuments } from "@shared/documents.ts";
import { money } from "../lib/building";
import { fileOf } from "../lib/documents";
import { plural } from "../lib/domain";
import { type ZipEntry, zip } from "../lib/zip";
import { useHousehold, useMembers, useTable, useToday } from "../lib/hooks";
import { useSession } from "../lib/session";
import { store } from "../lib/store";
import { supabase } from "../lib/supabase";
import { TABLES } from "../lib/types";

const VALUATION = { externe: "Évaluation externe", municipale: "Rôle municipal", autre: "Autre" } as const;
const pct = (x: number) => `${(x * 100).toLocaleString("fr-CA", { maximumFractionDigits: 2 })} %`;

function useReportBooks(buildingId: string): Books {
  const entries = useTable("journal_entries"), accounts = useTable("ledger_accounts"), units = useTable("building_units");
  const cca = useTable("cca_classes"), projects = useTable("capital_projects"), bills = useTable("bills");
  const valuations = useTable("property_valuations"), ownerRents = useTable("owner_rents");
  const banks = useTable("bank_accounts"), payments = useTable("bill_payments");
  return useMemo(() => ({ building_id: buildingId, entries, accounts, units, cca, projects, bills, valuations, ownerRents, banks, payments }),
    [buildingId, entries, accounts, units, cca, projects, bills, valuations, ownerRents, banks, payments]);
}

export function ReportsView({ buildingId }: { buildingId: string }) {
  const b = useReportBooks(buildingId), { tz } = useHousehold(), today = useToday(tz);
  const years = useMemo(() => [...new Set(b.entries.filter((e) => e.building_id === buildingId).map((e) => e.entry_date.slice(0, 4)))].sort(), [b.entries, buildingId]);
  // the year is in the address (?annee=), so that a link or a tab shows the same one
  const [params, setParams] = useSearchParams();
  const year = params.get("annee") ?? String(Math.min(Number(today.slice(0, 4)) - 1, Number(years.at(-1) ?? today.slice(0, 4))));
  const setYear = (v: string) => { const p = new URLSearchParams(params); p.set("annee", v); setParams(p, { replace: true }); };
  const y = Number(year), period = booksPath.year(y);
  const family = b.units.filter((u) => u.building_id === buildingId && u.owner_occupied);
  const r = useMemo(() => rentalYear(b, y), [b, y]), bs = useMemo(() => yearBalance(b, y), [b, y]), an = useMemo(() => analysis(b, y, r), [b, y, r]);
  if (!years.length) return <Empty>Aucune écriture.</Empty>;
  const rows = (xs: IncomeRow[]) => xs.map((x) => (
    <tr key={x.account.id}><td><Drill to={booksPath.ledger({ compte: x.account.code, ...period })}>{x.account.code} {x.account.name}</Drill></td>
      <td><Drill to={booksPath.ledger({ compte: x.account.code, ...period })}>{money(x.total)}</Drill></td>
      <td>{x.personal ? family.length === 1 ? <Drill to={booksPath.ledger({ compte: x.account.code, logement: family[0].code, ...period })}>{money(x.personal)}</Drill> : money(x.personal) : ""}</td>
      <td>{money(x.deductible)}</td></tr>));
  const t = r.statement.totals;

  return (
    <>
      <div className="tabs-scroll"><Segmented value={year} onChange={setYear} options={years.slice(-8).map((v) => ({ value: v, label: v }))} /></div>
      <div className="card col" style={{ gap: 8 }}>
        <b>État des résultats {y}</b> <span className="small muted">Revenus de location, comme la déclaration les veut</span>
        <div style={{ overflowX: "auto" }}>
          <table className="report small num">
            <thead><tr><th /><th>Total</th><th>Logement de la famille</th><th>Déductible</th></tr></thead>
            <tbody>
              {rows(r.statement.revenue)}
              <tr className="sum"><td>Revenus</td><td>{money(t.revenue)}</td><td>{money(t.revenue - t.revenueDeductible)}</td><td>{money(t.revenueDeductible)}</td></tr>
              {rows(r.statement.expenses)}
              <tr className="sum"><td>Dépenses</td><td>{money(t.expenses)}</td><td>{money(t.expenses - t.expensesDeductible)}</td><td>{money(t.expensesDeductible)}</td></tr>
              <tr className="sum"><td>Résultat avant DPA</td><td>{money(t.net)}</td><td /><td>{money(r.netBeforeCca)}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="col" style={{ gap: 4 }}>
          {r.cca.map((c) => <span key={c.code} className="small">{c.label} : maximum {money(c.max)}, demandée {c.claimed == null ? "non inscrite" : money(c.claimed)}</span>)}
          {!r.cca.length && <span className="small muted">Aucune catégorie de DPA (Travaux).</span>}
          <span>DPA demandée : <b className="num">{money(r.ccaClaimed)}</b> · résultat après DPA : <b className="num">{money(r.netAfterCca)}</b></span>
          {r.ccaClaimed > r.ccaLimit + 0.004 && <span className="small" style={{ color: "var(--danger)" }}>La DPA demandée dépasse le résultat avant DPA ({money(r.ccaLimit)}) : elle ne peut pas créer ni augmenter une perte locative.</span>}
          <span className="small muted">La part du logement de la famille (ses revenus et dépenses répartis) n'est pas déductible. Un aide-mémoire pour le formulaire T776, pas une déclaration.</span>
        </div>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <b>Par logement</b>
        <table className="report small num">
          <thead><tr><th /><th>Revenus</th><th>Dépenses</th><th>Résultat</th></tr></thead>
          <tbody>{r.units.map((u) => <tr key={u.unit.id}><td>{u.unit.code}{u.unit.owner_occupied ? " (la famille)" : ""}</td><td>{money(u.revenue)}</td><td>{money(u.expenses)}</td><td>{money(u.net)}</td></tr>)}</tbody>
        </table>
        <span className="small muted">Ce qui n'est pas réparti entre les logements (les comptes qui ne se répartissent pas) n'y paraît pas.</span>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><b className="grow">Bilan au 31 décembre {y}</b>
          {bs.balanced ? <span className="small muted">Équilibré</span> : <span className="small" style={{ color: "var(--danger)" }}>Déséquilibré : à corriger</span>}</div>
        <BalanceRows title="Actif" rows={bs.assets} total={bs.totals.assets} end={period.au} />
        <BalanceRows title="Passif" rows={bs.liabilities} total={bs.totals.liabilities} end={period.au} />
        <BalanceRows title="Capitaux propres" rows={bs.equity} total={bs.totals.equity} end={period.au} extra={[["Résultats des années passées", bs.retained], [`Résultat ${y}`, bs.current]]} />
        <span className="small muted">Chaque solde mène au grand livre du compte ; la <Drill to={booksPath.balance({ annee: y })}>balance {y}</Drill> les donne tous.</span>
      </div>

      <CashFlowCard b={b} y={y} />

      <OwnersEquity b={b} bs={bs} y={y} end={period.au} />

      <Analysis b={b} an={an} y={y} buildingId={buildingId} />
      <Archives b={b} y={y} buildingId={buildingId} />
    </>
  );
}

// The cash flow statement (_shared/cash-flow.ts): from the year's result to what the current account moved by
function CashFlowCard({ b, y }: { b: Books; y: number }) {
  const f = useMemo(() => cashFlow(b, y), [b, y]);
  const [open, setOpen] = useState(false);
  const period = booksPath.year(y);
  const row = (key: string, label: string, amount: number, to?: string) => (amount ? (
    <tr key={key}><td>{to ? <Drill to={to}>{label}</Drill> : label}</td><td>{to ? <Drill to={to}>{money(amount)}</Drill> : money(amount)}</td></tr>) : null);
  const ledger = (compte: string) => booksPath.ledger({ compte, ...period });
  const sum = (label: string, amount: number) => <tr className="sum"><td>{label}</td><td>{money(amount)}</td></tr>;
  const o = f.operating;
  return (
    <div className="card col" style={{ gap: 8 }}>
      <b>État des flux de trésorerie {y}</b>
      {!f.cash.length ? <span className="small muted">Aucun compte bancaire courant n'est relié aux livres (Configuration › Comptes bancaires).</span> : <>
        <table className="report small num">
          <tbody>
            <tr><td>Résultat net (état des résultats)</td><td>{money(o.net)}</td></tr>
            {o.working.map((r) => row(r.account.id, `Variation : ${r.account.code} ${r.account.name}`, r.amount, ledger(r.account.code)))}
            {row("owners", "Réglé directement par les propriétaires, hors du compte", o.paidByOwners)}
            {row("other", "Autres éléments sans effet sur la trésorerie", o.otherNonCash)}
            {sum("Exploitation", o.total)}
          </tbody>
        </table>
        <table className="report small num">
          <tbody>
            {f.investing.rows.map((r) => row(`${r.account.id}${r.for_account?.id ?? ""}`, `${r.account.code} ${flowLabel(r)}`, r.amount, ledger(r.account.code)))}
            {sum("Investissement", f.investing.total)}
          </tbody>
        </table>
        <table className="report small num">
          <tbody>
            {f.financing.rows.map((r) => {
              const [received, paid] = financingLabels(r.account), name = `${r.account.code} ${r.account.name}`;
              return [row(`${r.account.id}+`, `${name} : ${received}`, r.received, ledger(r.account.code)), row(`${r.account.id}-`, `${name} : ${paid}`, r.paid, ledger(r.account.code))];
            })}
            {sum("Financement", f.financing.total)}
          </tbody>
        </table>
        <table className="report small num">
          <tbody>
            {sum("Variation de la trésorerie", f.change)}
            <tr><td>Trésorerie au début de l'année</td><td>{money(f.opening)}</td></tr>
            <tr className="sum"><td>Trésorerie au 31 décembre {y} ({f.cash.map((a, i) => <span key={a.id}>{i ? ", " : ""}<Drill to={ledger(a.code)}>{a.code}</Drill></span>)})</td><td>{money(f.closing)}</td></tr>
          </tbody>
        </table>
        {f.first && <span className="small muted">Première année des livres : les soldes d'ouverture (achat, hypothèque, mises de fonds) comptent comme des flux de l'année.</span>}
        {!!f.nonCash.length && <>
          <button className="btn small" style={{ alignSelf: "flex-start" }} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Masquer" : "Voir"} {plural(f.nonCash.length, "opération")} sans effet sur la trésorerie</button>
          {open && <table className="report small num"><tbody>{f.nonCash.map((n) => (
            <tr key={n.entry.id}><td><Drill to={booksPath.entry(n.entry.id)}>{n.entry.entry_date} · {n.entry.description}</Drill></td><td>{money(n.amount)}</td></tr>))}</tbody></table>}
          <span className="small muted">Ce que les propriétaires paient eux-mêmes et les travaux facturés mais pas encore payés ne passent pas par le compte : ils sont exclus de l'état.</span>
        </>}
      </>}
    </div>
  );
}

// What each co-owner has in the building: their own accounts, plus an equal share of the rest (equityByOwner)
function OwnersEquity({ b, bs, y, end }: { b: Books; bs: ReturnType<typeof yearBalance>; y: number; end: string }) {
  const members = useMembers();
  const q = useMemo(() => equityByOwner(bs, b.accounts), [bs, b.accounts]);
  if (!q.owners.length) return null;
  const name = (id: string) => members.byId.get(id)?.name ?? "Ancien membre";
  return (
    <div className="card col" style={{ gap: 8 }}>
      <b>Capitaux propres attribuables au 31 décembre {y}</b>
      <table className="report small num">
        <thead><tr><th /><th>Ses comptes</th><th>Part du commun</th><th>Total</th></tr></thead>
        <tbody>
          {q.owners.map((o) => (
            <tr key={o.owner_id}>
              <td>{name(o.owner_id)}<div className="small muted">{o.accounts.map((t, i) => (
                <span key={t.account.id}>{i ? ", " : ""}<Drill to={booksPath.ledger({ compte: t.account.code, au: end })}>{t.account.code}</Drill></span>))}</div></td>
              <td>{money(o.own)}</td><td>{money(o.shared)}</td><td><b>{money(o.total)}</b></td>
            </tr>
          ))}
          <tr className="sum"><td>Capitaux propres</td><td>{money(q.total - q.shared)}</td><td>{money(q.shared)}</td><td>{money(q.total)}</td></tr>
        </tbody>
      </table>
      <span className="small muted">Le commun (contributions conjointes, résultats de toutes les années, comptes sans propriétaire) se partage à parts égales,
        au cent près. Un compte de capitaux appartient à quelqu'un dans Configuration › Plan comptable.</span>
    </div>
  );
}

function BalanceRows({ title, rows, total, end, extra = [] }: { title: string; rows: TrialRow[]; total: number; end: string; extra?: [string, number][] }) {
  return (
    <table className="report small num">
      <tbody>
        {rows.filter((x) => Math.abs(x.balance) > 0.004).map((x) => {
          const to = booksPath.ledger({ compte: x.account.code, au: end });
          return <tr key={x.account.id}><td><Drill to={to}>{x.account.code} {x.account.name}</Drill></td><td><Drill to={to}>{money(x.balance)}</Drill></td></tr>;
        })}
        {extra.map(([k, v]) => <tr key={k}><td>{k}</td><td>{money(v)}</td></tr>)}
        <tr className="sum"><td>{title}</td><td>{money(total)}</td></tr>
      </tbody>
    </table>
  );
}

function Analysis({ b, an, y, buildingId }: { b: Books; an: ReturnType<typeof analysis>; y: number; buildingId: string }) {
  const [val, setVal] = useState<Partial<PropertyValuation> | null>(null), [rent, setRent] = useState<Partial<OwnerRent> | null>(null);
  const vals = b.valuations.filter((v) => v.building_id === buildingId).sort((x, z) => z.valued_on.localeCompare(x.valued_on));
  const rents = b.ownerRents.filter((v) => v.building_id === buildingId).sort((x, z) => z.start_date.localeCompare(x.start_date));
  const owner = b.units.find((u) => u.building_id === buildingId && u.owner_occupied);
  return (
    <div className="card col" style={{ gap: 8 }}>
      <b>Analyse {y}</b>
      {an.value ? <>
        <span>Valeur : <b className="num">{money(an.value.value)}</b> <span className="small muted">({VALUATION[an.value.kind]}, {an.value.valued_on})</span></span>
        <span>Hypothèque au 31 décembre : <b className="num">{money(an.debt)}</b> · avoir : <b className="num">{money(an.equity!)}</b></span>
        <span>Rendement avant DPA : <b className="num">{pct(an.returnOnValue!)}</b> <span className="small muted">(résultat déductible sur la valeur)</span></span>
      </> : <span className="small muted">Aucune évaluation avant la fin de {y}.</span>}
      {an.owner.map((o) => (
        <span key={o.unit.id}>Logement de la famille ({o.unit.code}) : sa part nette des dépenses {money(o.cost)}{o.economicRent ? `, son loyer économique ${money(o.economicRent)}` : " (aucun loyer économique inscrit)"}.</span>
      ))}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn small" onClick={() => setVal({ building_id: buildingId, kind: "municipale", valued_on: `${y}-01-01` })}><Plus />Évaluation</button>
        {owner && <button className="btn small" onClick={() => setRent({ building_id: buildingId, unit_id: owner.id, start_date: `${y}-01-01` })}><Plus />Loyer économique</button>}
      </div>
      <div className="list flush">
        {vals.map((v) => <button key={v.id} onClick={() => setVal(v)}><span className="grow small">{v.valued_on} · {VALUATION[v.kind]}{v.appraiser ? ` · ${v.appraiser}` : ""}</span><span className="num">{money(v.value)}</span></button>)}
        {rents.map((v) => <button key={v.id} onClick={() => setRent(v)}><span className="grow small">Loyer économique depuis le {v.start_date}{v.end_date ? ` jusqu'au ${v.end_date}` : ""}</span><span className="num">{money(v.monthly_rent)} par mois</span></button>)}
      </div>
      {val && <ValuationSheet v={val} onClose={() => setVal(null)} />}
      {rent && <OwnerRentSheet v={rent} onClose={() => setRent(null)} />}
    </div>
  );
}

function ValuationSheet({ v, onClose }: { v: Partial<PropertyValuation>; onClose: () => void }) {
  const [f, setF] = useState(v);
  const ok = !!f.valued_on && (f.value ?? 0) > 0;
  return (
    <Sheet title={f.id ? "Évaluation" : "Nouvelle évaluation"} onClose={onClose} footer={<>
      {f.id && <button className="btn danger" onClick={() => { store.remove("property_valuations", f.id!); onClose(); }}>Retirer</button>}
      <button className="btn primary grow" disabled={!ok} onClick={() => { store.put("property_valuations", { ...f, appraiser: f.appraiser?.trim() || null, note: f.note?.trim() || null, source_date: f.source_date || null } as PropertyValuation); toast("Évaluation enregistrée"); onClose(); }}>Enregistrer</button>
    </>}>
      <Field label="Genre"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as PropertyValuation["kind"] })}>
        {Object.entries(VALUATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="En date du"><input type="date" className="input" value={f.valued_on ?? ""} onChange={(e) => setF({ ...f, valued_on: e.target.value })} /></Field>
        <Field label="Valeur ($)"><input type="number" step="1" className="input" style={{ width: 150 }} value={f.value ?? ""} onChange={(e) => setF({ ...f, value: Number(e.target.value) })} /></Field>
      </div>
      {f.kind === "municipale" && <Field label="Date de référence du rôle"><input type="date" className="input" value={f.source_date ?? ""} onChange={(e) => setF({ ...f, source_date: e.target.value })} /></Field>}
      <Field label="Évaluateur"><input className="input" value={f.appraiser ?? ""} onChange={(e) => setF({ ...f, appraiser: e.target.value })} /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}

function OwnerRentSheet({ v, onClose }: { v: Partial<OwnerRent>; onClose: () => void }) {
  const [f, setF] = useState(v);
  const ok = !!f.start_date && (f.monthly_rent ?? -1) >= 0 && (!f.end_date || f.end_date >= f.start_date);
  return (
    <Sheet title="Loyer économique du logement de la famille" onClose={onClose} footer={<>
      {f.id && <button className="btn danger" onClick={() => { store.remove("owner_rents", f.id!); onClose(); }}>Retirer</button>}
      <button className="btn primary grow" disabled={!ok} onClick={() => { store.put("owner_rents", { ...f, end_date: f.end_date || null, note: f.note?.trim() || null } as OwnerRent); toast("Loyer enregistré"); onClose(); }}>Enregistrer</button>
    </>}>
      <p className="small muted">Ce que le logement se louerait : pour comparer ce que la famille y paie (sa part des dépenses) à un loyer.</p>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Depuis"><input type="date" className="input" value={f.start_date ?? ""} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
        <Field label="Jusqu'au"><input type="date" className="input" value={f.end_date ?? ""} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></Field>
      </div>
      <Field label="Loyer par mois ($)"><input type="number" step="0.01" className="input" style={{ width: 150 }} value={f.monthly_rent ?? ""} onChange={(e) => setF({ ...f, monthly_rent: Number(e.target.value) })} /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Sheet>
  );
}

// The year's archives, onto this device: the general ledger (CSV, for a spreadsheet, or to hand over by hand) and the
// building's rows (JSON): the year's entries, statement lines, bills and payments, the rest as it stands. Downloading
// one is written in the access log, like a backup.
const BOOK_TABLES = TABLES.slice(TABLES.indexOf("buildings"));
function Archives({ b, y, buildingId }: { b: Books; y: number; buildingId: string }) {
  const { demo } = useSession();
  const save = (name: string, body: string | Blob, type: string, what: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(typeof body === "string" ? new Blob([body], { type }) : body); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    if (!demo && navigator.onLine) void supabase.rpc("log_access", { p_area: "sauvegarde", p_what: what }).then(() => {}, () => {});
  };
  const csv = () => save(`immeuble-grand-livre-${y}.csv`, journalCsv(b, `${y}-01-01`, `${y}-12-31`), "text/csv;charset=utf-8", `le grand livre de l'immeuble ${y}`);
  // The year's archive: its rows (JSON), its general ledger (CSV) and its documents (statements, bills, the TAL's papers)
  const [busy, setBusy] = useState<string | null>(null);
  const archive = async () => {
    const from = `${y}-01-01`, to = `${y}-12-31`;
    const dated: Record<string, string> = { journal_entries: "entry_date", bank_transactions: "posted_on", bills: "issued_on", bill_payments: "paid_on" };
    const tables = Object.fromEntries(BOOK_TABLES.map((t) => {
      const rows = (store.rows(t) as Record<string, unknown>[]).filter((r) => !r.building_id || r.building_id === buildingId);
      const key = dated[t];
      return [t, key ? rows.filter((r) => String(r[key]) >= from && String(r[key]) <= to) : rows];
    }));
    const enc = new TextEncoder(), entries: ZipEntry[] = [
      { name: `immeuble-${y}.json`, data: enc.encode(JSON.stringify({ format: "hestia-immeuble/1", year: y, exported_at: new Date().toISOString(), tables }, null, 1)) },
      { name: `grand-livre-${y}.csv`, data: enc.encode(journalCsv(b, from, to)) },
    ];
    const docs = yearDocuments(y, { documents: store.rows("documents").filter((d) => d.building_id === buildingId), bills: store.rows("bills"), payments: store.rows("bill_payments") });
    const missing: string[] = [];
    for (const [i, d] of docs.entries()) {
      setBusy(`Pièce ${i + 1} sur ${docs.length}…`);
      try { entries.push({ name: archiveName(d), data: new Uint8Array(await (await fileOf(d)).arrayBuffer()) }); }
      catch (e) { missing.push(`${d.title} (${d.file_name}) : ${(e as Error).message}`); }
    }
    if (missing.length) entries.push({ name: "pieces-manquantes.txt", data: enc.encode(`Pièces qui n'ont pas pu être mises dans l'archive :\n${missing.join("\n")}\n`) });
    setBusy(null);
    save(`immeuble-archive-${y}.zip`, zip(entries), "application/zip", `l'archive de l'immeuble ${y} (${plural(docs.length - missing.length, "pièce")})`);
    if (missing.length) toast(`${plural(missing.length, "pièce")} manque${missing.length > 1 ? "nt" : ""} : la liste est dans l'archive.`);
  };
  return (
    <div className="card col" style={{ gap: 8 }}>
      <b>Archives {y}</b>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn" onClick={csv}><Download />Grand livre (CSV)</button>
        <button className="btn" disabled={!!busy} onClick={() => void archive().catch((e: Error) => { setBusy(null); toast(e.message); })}><Download />{busy ?? "Archive complète (ZIP)"}</button>
      </div>
      <span className="small muted">L'archive (ZIP) contient les données de l'année (JSON), son grand livre (CSV) et ses pièces : relevés, factures, documents du
        TAL. Une pièce jamais ouverte sur cet appareil se télécharge à ce moment. Le fichier contient la comptabilité de l'immeuble : à garder sur un appareil de confiance. Le téléchargement est inscrit au
        journal des accès. Pour imprimer un rapport : la commande Imprimer du navigateur.</span>
    </div>
  );
}
