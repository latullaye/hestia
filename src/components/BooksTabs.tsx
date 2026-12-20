// The tabs of the building's books, on a computer: each one a place in the books (a screen, an account over a period,
// an entry), named after what it shows. The active tab follows the address; a figure opens a new one (books-nav.tsx).
import { X } from "lucide-react";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BOOKS_TABS, bookTabs, useBookTabs } from "../lib/books-nav";
import { useTable } from "../lib/hooks";
import { configLabel } from "../pages/BooksConfig";

function useTitle() {
  const accounts = useTable("ledger_accounts"), entries = useTable("journal_entries"), transactions = useTable("bank_transactions");
  const bills = useTable("bills"), suppliers = useTable("suppliers"), documents = useTable("documents");
  return (path: string) => {
    const [pathname, search = ""] = path.split("?"), q = new URLSearchParams(search);
    const [, , section, id] = pathname.split("/");
    const du = q.get("du") ?? "", au = q.get("au") ?? "";
    const period = du.endsWith("-01-01") && au === `${du.slice(0, 4)}-12-31` ? du.slice(0, 4) : du || au ? `${du || "…"} au ${au || "…"}` : "";
    if (section === "grand-livre" && q.get("compte")) {
      const a = accounts.find((x) => x.code === q.get("compte"));
      return [q.get("compte"), a?.name, q.get("logement"), period].filter(Boolean).join(" · ");
    }
    if (section === "ecriture") {
      const e = entries.find((x) => x.id === id);
      return e ? `${e.entry_date} · ${e.description}` : "Écriture";
    }
    if (section === "piece") {
      const d = documents.find((x) => x.id === id);
      return [d?.title ?? "Pièce", q.get("page") && `p. ${q.get("page")}`].filter(Boolean).join(" · ");
    }
    if (section === "saisie") {
      const e = entries.find((x) => x.id === (q.get("de") ?? q.get("corrige") ?? q.get("copie")));
      const what = q.get("de") ? "Modifier" : q.get("corrige") ? "Corriger" : q.get("copie") ? "Copie" : q.get("ligne") ? "Partager" : "Nouvelle écriture";
      const t = q.get("ligne") ? transactions.find((x) => x.id === q.get("ligne")) : undefined;
      return [what, e?.description ?? t?.description].filter(Boolean).join(" · ");
    }
    if (section === "banque" && q.get("ligne")) {
      const t = transactions.find((x) => x.id === q.get("ligne"));
      return t ? `Relevé · ${t.posted_on}` : "Banque";
    }
    if (section === "factures" && q.get("facture")) {
      const b = bills.find((x) => x.id === q.get("facture"));
      return b ? `Facture · ${suppliers.find((s) => s.id === b.supplier_id)?.name ?? ""}` : "Factures";
    }
    if (section === "configuration") return ["Configuration", configLabel(q.get("vue"))].filter(Boolean).join(" · ");
    const base = BOOKS_TABS.find((t) => t.to === `/immeuble${section ? `/${section}` : ""}`)?.label ?? "Immeuble";
    const year = q.get("annee");
    return [base, year ?? period].filter(Boolean).join(" · ");
  };
}

export function BooksTabs() {
  const { pathname, search } = useLocation(), navigate = useNavigate(), { tabs, active } = useBookTabs(), title = useTitle();
  const here = pathname + search;
  useEffect(() => { bookTabs.follow(here); }, [here]);
  if (tabs.length < 2) return null;
  return (
    <div className="book-tabs" role="tablist" aria-label="Onglets de la comptabilité">
      {tabs.map((t) => {
        const name = title(t.path);
        return (
          <div key={t.id} className={`book-tab${t.id === active ? " active" : ""}`} role="tab" aria-selected={t.id === active}>
            <button className="name" title={name} onClick={() => { const p = bookTabs.activate(t.id); if (p) navigate(p); }}>{name}</button>
            <button className="close" aria-label={`Fermer ${name}`} onClick={() => { const p = bookTabs.close(t.id); if (p) navigate(p); }}><X /></button>
          </div>
        );
      })}
    </div>
  );
}
