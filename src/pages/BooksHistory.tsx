// Immeuble › Rapports › Historique des modifications: every change to the books, who made it, when and from where (the
// app, Claude, Claude Code or a SQL console, the takeover from Brique), with each field before and after. Read from the
// server's journal (it is not kept on the device): needs network. Lines about the books are for the adults with both
// factors (the journal's own access rule). src/lib/books-audit.ts says it in words.
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Empty, Segmented, toast } from "../components/ui";
import { type AuditLine, BOOK_ENTITY_TYPES, BOOK_VIA, auditCsv, auditLine, demoBooksLog } from "../lib/books-audit";
import { Drill, booksPath } from "../lib/books-nav";
import { plural } from "../lib/domain";
import type { LogRow } from "../lib/journal";
import { type Col, SortHead, useColumns } from "../lib/table";
import { useHousehold, useMembers, useSyncStatus, useTable } from "../lib/hooks";
import { useSession } from "../lib/session";
import { supabase } from "../lib/supabase";

const PERIODS = [{ value: "7", label: "7 jours" }, { value: "30", label: "30 jours" }, { value: "365", label: "1 an" }, { value: "tout", label: "Tout" }];
const PAGE = 1000, MAX = 20000;
const COLS = "id, at, actor_id, via, action, entity_type, entity_id, label, data";

// The lines of the journal about the books: of one row (objet), or over a period, newest first
export function useBooksLog(o: { days?: number | null; id?: string | null }) {
  const status = useSyncStatus(), entries = useTable("journal_entries"), { demo } = useSession(), members = useMembers();
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (demo || status.demo) {
      const adult = members.adults[0]?.id ?? null;
      setRows(demoBooksLog(entries, adult).filter((r) => !o.id || r.entity_id === o.id)); return;
    }
    let stop = false;
    setRows(null); setError(null);
    (async () => {
      const out: LogRow[] = [];
      for (let from = 0; from < MAX; from += PAGE) {
        let q = supabase.from("activity_log").select(COLS).in("entity_type", BOOK_ENTITY_TYPES);
        if (o.id) q = q.eq("entity_id", o.id);
        else if (o.days) q = q.gte("at", new Date(Date.now() - o.days * 864e5).toISOString());
        const { data, error: e } = await q.order("at", { ascending: false }).order("id", { ascending: false }).range(from, from + PAGE - 1);
        if (e) throw e;
        out.push(...((data as LogRow[]) ?? []));
        if (!data || data.length < PAGE) break;
      }
      if (!stop) setRows(out);
    })().catch((e: Error) => { if (!stop) { setRows([]); setError(e.message); } });
    return () => { stop = true; };
  }, [o.days, o.id, demo, status.demo, status.lastSync]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, error };
}

export function useAuditLookup() {
  const { tz } = useHousehold(), members = useMembers(), accounts = useTable("ledger_accounts"), entries = useTable("journal_entries"), units = useTable("building_units");
  return useMemo(() => {
    const acc = new Map(accounts.map((a) => [a.id, a])), ent = new Map(entries.map((e) => [e.id, e.description])), un = new Map(units.map((u) => [u.id, u.code]));
    return { tz, member: (id: string) => members.byId.get(id)?.name, account: (id: string) => acc.get(id), entry: (id: string) => ent.get(id), unit: (id: string) => un.get(id) };
  }, [tz, members, accounts, entries, units]);
}

export function BooksHistoryView() {
  const [params, setParams] = useSearchParams();
  const period = params.get("periode") ?? "30", objet = params.get("objet");
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const { rows, error } = useBooksLog({ days: period === "tout" ? null : Number(period), id: objet });
  const lk = useAuditLookup(), status = useSyncStatus();
  const lines = useMemo(() => (rows ?? []).map((r) => auditLine(r, lk)), [rows, lk]);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(300);
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const cols: Col<AuditLine>[] = [
    { key: "quand", label: "Quand", kind: "date", value: (l) => `${l.day} ${l.time}` },
    { key: "qui", label: "Qui", value: (l) => l.who, className: "left" },
    { key: "par", label: "Par où", value: (l) => l.via, className: "left" },
    { key: "action", label: "Action", value: (l) => l.action, className: "left" },
    { key: "objet", label: "Objet", value: (l) => `${l.what} ${l.label}`, className: "left" },
    { key: "changement", label: "Changement", value: (l) => l.summary, className: "left" },
  ];
  const t = useColumns(lines, cols);
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([auditCsv(t.rows)], { type: "text/csv;charset=utf-8" }));
    a.download = `immeuble-historique-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`${plural(t.rows.length, "modification")} téléchargée${t.rows.length > 1 ? "s" : ""}`);
  };
  // the sources and actions present, for the quick filters
  const vias = [...new Set(lines.map((l) => l.viaKey))].sort((a, b) => Object.keys(BOOK_VIA).indexOf(a) - Object.keys(BOOK_VIA).indexOf(b));
  const byHand = lines.filter((l) => l.viaKey === "sql" || l.viaKey === "claude_code" || l.actionKey === "purge").length;
  const objetLine = objet ? lines.find((l) => l.label) : undefined;

  return (
    <>
      <div className="filters">
        {objet ? (
          <span className="filter grow"><span>Objet</span>
            <span className="row" style={{ gap: 8 }}>{objetLine ? `${objetLine.what} « ${objetLine.label} »` : "Une seule ligne des livres"}
              <button className="link" onClick={() => setParam("objet", null)}>tout l'historique</button></span></span>
        ) : (
          <label className="filter"><span>Période</span><Segmented value={period} onChange={(v) => setParam("periode", v === "30" ? null : v)} options={PERIODS} /></label>
        )}
        <span className="grow" />
        <button className="btn" disabled={!t.rows.length} onClick={save}><Download />Télécharger (CSV)</button>
      </div>
      <p className="small muted">Chaque création, modification et suppression dans les livres, avec qui l'a faite et par où : dans l'app, par Claude
        (connecteur), par Claude Code ou directement dans la base, ou par la reprise de Brique. Un clic sur une ligne montre chaque champ avant et après.</p>
      {vias.length > 1 && (
        <div className="chips" role="group" aria-label="Par où">
          {vias.map((v) => {
            const on = t.filters.par === BOOK_VIA[v];
            return <button key={v} type="button" className={`chip small ${on ? "on" : ""}`} aria-pressed={on} onClick={() => t.filter("par", on ? "" : BOOK_VIA[v] ?? v)}>
              {BOOK_VIA[v] ?? v} · {lines.filter((l) => l.viaKey === v).length}</button>;
          })}
        </div>
      )}
      {byHand > 0 && <p className="small"><span className="tag warn">À vérifier</span> {plural(byHand, "modification")} faite{byHand > 1 ? "s" : ""} hors de l'app
        (Claude Code, directement dans la base, ou un effacement définitif).</p>}
      {rows === null && <div className="card muted">Chargement…</div>}
      {error && <div className="card">{error}</div>}
      {rows !== null && (
        <>
          <p className="tiny muted">{plural(t.rows.length, "modification")}{t.filtered && <> · <button className="link" onClick={t.clear}>effacer les filtres des colonnes</button></>}</p>
          <div className="card flush scroll-x">
            <table className="dense audit">
              <SortHead cols={cols} t={t} extra={1} />
              <tbody>
                {t.rows.slice(0, limit).map((l) => {
                  const shown = open.has(l.id), odd = l.viaKey === "sql" || l.viaKey === "claude_code" || l.actionKey === "purge";
                  return (
                    <Fragment key={l.id}>
                      <tr className="clickable" onClick={() => toggle(l.id)} aria-expanded={shown}>
                        <td>{l.day} {l.time}</td>
                        <td className="left">{l.who}</td>
                        <td className="left">{odd ? <span className="tag warn">{l.via}</span> : l.via}</td>
                        <td className="left">{l.actionKey === "purge" || l.actionKey === "delete" ? <span className="tag danger">{l.action}</span> : l.action}</td>
                        <td className="left wrap">{l.what}{l.label ? " " : ""}{l.path ? <Drill to={l.path}>{l.label || "(sans libellé)"}</Drill> : l.label}</td>
                        <td className="left wrap muted">{l.summary}</td>
                        <td>{l.changes.length > 0 && (shown ? <ChevronDown aria-label="Replier" /> : <ChevronRight aria-label="Voir le détail" />)}</td>
                      </tr>
                      {shown && l.changes.length > 0 && (
                        <tr className="detail"><td colSpan={7} className="left">
                          <table className="dense small">
                            <thead><tr><th className="left">Champ</th>{l.actionKey !== "create" && <th className="left">Avant</th>}{l.actionKey !== "purge" && <th className="left">Après</th>}</tr></thead>
                            <tbody>{l.changes.map((c) => (
                              <tr key={c.field}><td className="left">{c.label}</td>{l.actionKey !== "create" && <td className="left wrap">{c.before}</td>}{l.actionKey !== "purge" && <td className="left wrap">{c.after}</td>}</tr>))}</tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {!t.rows.length && <Empty>{status.online || status.demo ? "Aucune modification sur cette période." : "L'historique a besoin du réseau."}</Empty>}
          </div>
          {t.rows.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 1000)}>Voir plus ({t.rows.length - limit})</button>}
        </>
      )}
    </>
  );
}

// The last changes of one row, under its page (an entry): who and from where, the full history a click away
export function RowHistory({ id }: { id: string }) {
  const { rows } = useBooksLog({ id });
  const lk = useAuditLookup();
  if (!rows?.length) return null;
  const lines = rows.map((r) => auditLine(r, lk));
  return (
    <>
      <div className="section-title"><h2>Historique</h2></div>
      <div className="card flush list">
        {lines.slice(0, 5).map((l) => (
          <div key={l.id} className="col" style={{ gap: 2, alignItems: "stretch" }}>
            <span><b>{l.who}</b> · {l.action} · {l.via}</span>
            <span className="small muted">{l.day} {l.time}{l.summary ? ` · ${l.summary}` : ""}</span>
          </div>
        ))}
      </div>
      <Drill to={booksPath.history({ objet: id })}>{lines.length > 5 ? `Les ${lines.length} modifications` : "Le détail, champ par champ"}</Drill>
    </>
  );
}
