// Immeuble › a document, shown at its page (#/immeuble/piece/<id>?page=3): the statement a bank line is printed on, a
// bill, a paper of the TAL, in the app's own reader (plein=1: over the whole window). With what it backs: the statement lines on it, the bill, the TAL document.
import { Download, ExternalLink } from "lucide-react";
import { KINDS } from "@shared/documents.ts";
import { useRef, useState } from "react";
import { DocumentReader, type ReaderHandle } from "../components/DocumentReader";
import { DriveButtons } from "../components/DriveLinks";
import { Empty } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { download, fileOf, sizeText, useDocumentFile } from "../lib/documents";
import { plural } from "../lib/domain";
import { useTable } from "../lib/hooks";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

export function DocumentView({ id }: { id: string }) {
  const documents = useTable("documents"), transactions = useTable("bank_transactions"), banks = useTable("bank_accounts");
  const bills = useTable("bills"), suppliers = useTable("suppliers"), tal = useTable("tal_documents");
  const [params] = useSearchParams(), inUrl = Number(params.get("page")) || null, full = params.get("plein") === "1";
  const navigate = useNavigate(), fromHere = (useLocation().state as { full?: boolean } | null)?.full === true;
  const reader = useRef<ReaderHandle>(null), [seen, setSeen] = useState(inUrl ?? 1);
  // The page asked for from elsewhere. The one this view writes in the address itself (see setFull) is where the reader
  // already is: it must not make it jump.
  const wrote = useRef(""), asked = useRef(inUrl);
  if (`${id}:${inUrl}` !== wrote.current) { asked.current = inUrl; wrote.current = ""; }
  const page = asked.current;
  const d = documents.find((x) => x.id === id);
  const { file, error } = useDocumentFile(d);
  if (!d) return <Empty>Cette pièce n'est pas sur cet appareil.</Empty>;
  const lines = transactions.filter((t) => t.document_id === d.id && !t.deleted_at).sort((a, b) => a.posted_on.localeCompare(b.posted_on) || (a.seq ?? 0) - (b.seq ?? 0));
  const bill = d.bill_id ? bills.find((b) => b.id === d.bill_id) : undefined, talDoc = d.tal_document_id ? tal.find((t) => t.id === d.tal_document_id) : undefined;
  // The full window has its address: « back » leaves it, and « Fenêtre à part » opens straight into it
  const setFull = (on: boolean) => {
    if (on || !fromHere) wrote.current = `${d.id}:${seen}`; // reloaded or shared, the address opens at the page being read
    if (on) { navigate(booksPath.document(d.id, seen), { replace: true }); navigate(booksPath.document(d.id, seen, true), { state: { full: true } }); }
    else if (fromHere) navigate(-1);
    else navigate(booksPath.document(d.id, seen), { replace: true });
  };
  return (
    <>
      <div className="card col" style={{ gap: 4 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <h2 className="grow doc-title">{d.title}</h2>
          <button className="btn small" disabled={!file} onClick={() => void fileOf(d).then((b) => download(b, d.file_name))}><Download />Télécharger</button>
          <a className="btn small" href={`#${booksPath.document(d.id, seen, true)}`} target="_blank" rel="noreferrer"><ExternalLink />Fenêtre à part</a>
        </div>
        <span className="small muted">{KINDS[d.kind]}{d.period_start && d.period_end ? ` du ${d.period_start} au ${d.period_end}` : d.doc_date ? ` · ${d.doc_date}` : ""}
          {page ? ` · page ${page}` : ""} · {sizeText(d.size)} · {d.file_name}</span>
        {bill && <span className="small">Facture : <Drill to={booksPath.bill(bill.id)}>{suppliers.find((s) => s.id === bill.supplier_id)?.name ?? "?"}{bill.number ? ` n° ${bill.number}` : ""} du {bill.issued_on}</Drill></span>}
        {talDoc && <span className="small">Document du TAL : {talDoc.title}</span>}
        <DriveButtons d={d} />
      </div>
      {error ? <Empty>{error}</Empty> : file
        ? <DocumentReader blob={file} name={d.file_name} title={d.title} page={page} full={full} onFull={setFull} onPage={setSeen} handle={reader} />
        : <p className="small muted" role="status">Ouverture de la pièce…</p>}
      {!!lines.length && (
        <>
          <div className="section-title"><h2>{plural(lines.length, "ligne de relevé", "lignes de relevé")} sur cette pièce</h2></div>
          <div className="card flush scroll-x">
            <table className="dense">
              <thead><tr><th className="left">Date</th><th className="left">Compte</th><th className="left">Description</th><th>Page</th><th>Montant</th></tr></thead>
              <tbody>
                {lines.map((t) => (
                  <tr key={t.id} className={t.page === page ? "marked" : undefined}>
                    <td className="left">{t.posted_on}</td>
                    <td className="left">{banks.find((b) => b.id === t.bank_account_id)?.code ?? ""}</td>
                    <td className="left wrap"><Drill to={booksPath.bankLine(t.id)}>{t.description}</Drill></td>
                    <td>{t.page ? <Link className="drill" to={booksPath.document(d.id, t.page)} replace onClick={() => reader.current?.goTo(t.page!)}>{t.page}</Link> : ""}</td>
                    <td>{t.entry_id ? <Drill to={booksPath.entry(t.entry_id)}>{money(t.amount)}</Drill> : money(t.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
