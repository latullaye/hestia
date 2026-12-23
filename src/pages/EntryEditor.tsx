// Immeuble › an entry typed by hand: as many lines as needed, each debit or credit, each expense or income shared
// between the units (all, the rented ones, a named key, or by hand, in percents or amounts). Also: changing an entry of
// an open year, correcting one of a closed year (its reversal and the right entry, both dated today), copying one, and
// the entry of a bank line shared between several accounts. Checked as it is typed, by the same rules as the database
// (checkEntry); saved offline like everything else.
import { AccountPicker } from "../components/AccountPicker";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { type JournalEntry, checkEntry, inClosedPeriod } from "@shared/ledger.ts";
import { AllocationPicker } from "../components/AllocationPicker";
import { Empty, Field, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { money } from "../lib/building";
import { type Ctx, type FormLine, blankLine, buildLines, fmtAmount, formLines, parseAmount, reversed, totals } from "../lib/entry-form";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

type Mode = "new" | "edit" | "correct" | "copy" | "bank";
type Form = { date: string; description: string; note: string; lines: FormLine[] };

// The first building's books, unless the address names another (?immeuble=)
export function EntryEditor({ buildingId: first }: { buildingId: string }) {
  const [params] = useSearchParams();
  const entries = useTable("journal_entries"), transactions = useTable("bank_transactions"), banks = useTable("bank_accounts");
  const accounts = useTable("ledger_accounts"), units = useTable("building_units"), keys = useTable("allocation_keys"), periods = useTable("fiscal_periods");
  const payments = useTable("bill_payments"), bills = useTable("bills");
  const { tz } = useHousehold(), today = useToday(tz), buildings = useTable("buildings");
  const fallback = buildings.find((b) => b.id === params.get("immeuble"))?.id ?? first;
  const de = params.get("de"), corrige = params.get("corrige"), copie = params.get("copie"), ligne = params.get("ligne");
  const mode: Mode = de ? "edit" : corrige ? "correct" : copie ? "copy" : ligne ? "bank" : "new";
  const base = entries.find((e) => e.id === (de ?? corrige ?? copie));
  const tx = ligne ? transactions.find((t) => t.id === ligne) : undefined;
  const bank = tx ? banks.find((b) => b.id === tx.bank_account_id) : undefined;
  const buildingId = base?.building_id ?? bank?.building_id ?? fallback;
  const ctx: Ctx = useMemo(() => ({ building_id: buildingId, accounts, units, keys }), [buildingId, accounts, units, keys]);

  if ((de || corrige || copie) && !base) return <Empty>Cette écriture n'est pas sur cet appareil.</Empty>;
  // Corrected or reversed already: again would take the original away twice. The correction itself can be changed.
  const fixed = corrige ? entries.filter((e) => e.reverses_id === corrige) : [], fix = fixed.find((e) => !e.description.startsWith("Contrepassation")) ?? fixed[0];
  if (fix) return <Empty>Cette écriture est déjà corrigée : <Drill to={booksPath.entry(fix.id)}>voir sa correction</Drill>.</Empty>;
  if (ligne && (!tx || !bank)) return <Empty>Cette ligne de relevé n'est pas sur cet appareil.</Empty>;
  if (tx?.entry_id) return <Empty>Cette ligne est déjà classée : <Drill to={booksPath.entry(tx.entry_id)}>voir son écriture</Drill>.</Empty>;
  if (base && mode === "edit") {
    const bill = payments.find((p) => p.entry_id === base.id)?.bill_id ?? bills.find((b) => b.entry_id === base.id)?.id;
    if (bill) return <Empty>Cette écriture vient d'une facture : elle se modifie avec la facture. <Drill to={booksPath.bill(bill)}>Ouvrir la facture</Drill></Empty>;
    if (inClosedPeriod(base.entry_date, periods)) return <Empty>L'exercice de cette écriture est fermé. <Drill to={booksPath.edit({ corrige: base.id })}>La corriger</Drill></Empty>;
  }
  // The bank's own line stays as the statement says: its account and amount are locked
  const linked = base ? transactions.filter((t) => t.entry_id === base.id) : tx ? [tx] : [];
  const locked = new Set(linked.map((t) => banks.find((b) => b.id === t.bank_account_id)?.ledger_account_id).filter(Boolean) as string[]);
  const code = (id: string) => accounts.find((a) => a.id === id)?.code ?? "";

  const initial = (): Form => {
    if (base) {
      const lines = formLines(base.lines, ctx);
      if (mode === "edit") return { date: base.entry_date, description: base.description, note: base.note ?? "", lines };
      if (mode === "correct") return { date: today, description: base.description, note: `Corrige l'écriture du ${base.entry_date}`, lines };
      return { date: today, description: base.description, note: "", lines };
    }
    if (tx && bank) {
      const amount = fmtAmount(Math.abs(tx.amount)), into = tx.amount > 0;
      return { date: tx.posted_on, description: tx.description, note: "", lines: [
        { ...blankLine(code(bank.ledger_account_id)), debit: into ? amount : "", credit: into ? "" : amount },
        { ...blankLine(), debit: into ? "" : amount, credit: into ? amount : "" }] };
    }
    return { date: today, description: "", note: "", lines: [blankLine(), blankLine()] };
  };
  return <Editor key={`${mode}:${base?.id ?? tx?.id ?? ""}`} mode={mode} initial={initial()} base={base} tx={tx} buildingId={buildingId} ctx={ctx} locked={locked} />;
}

function Editor({ mode, initial, base, tx, buildingId, ctx, locked }: {
  mode: Mode; initial: Form; base?: JournalEntry; tx?: { id: string; posted_on: string; description: string; amount: number }; buildingId: string; ctx: Ctx; locked: Set<string>;
}) {
  const navigate = useNavigate();
  const periods = useTable("fiscal_periods");
  const [f, setF] = useState<Form>(initial);
  const isLocked = (l: FormLine, i: number) => (mode === "bank" ? i === 0 : locked.has(ctx.accounts.find((a) => a.code === l.account)?.id ?? "") && i < initial.lines.length
    && initial.lines[i].account === l.account);
  const setLine = (i: number, patch: Partial<FormLine>) => setF({ ...f, lines: f.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) });
  const t = totals(f.lines);
  const choices = ctx.accounts.filter((a) => a.active || f.lines.some((l) => l.account === a.code)).sort((a, b) => a.code.localeCompare(b.code));

  const built = buildLines(f.lines, ctx);
  const entry = { building_id: buildingId, entry_date: f.date, lines: typeof built === "string" ? [] : built };
  const checkCtx = { accounts: new Map(ctx.accounts.map((a) => [a.id, a])), units: ctx.units, periods };
  const why = !f.date ? "Donne la date." : !f.description.trim() ? "Donne une description." : typeof built === "string" ? built
    : checkEntry(entry, checkCtx, mode === "edit" ? base : null)
      ?? (mode === "correct" && base ? checkEntry({ ...entry, lines: reversed(base.lines) }, checkCtx) : null);

  const save = () => {
    if (why || typeof built === "string") return;
    const head = { entry_date: f.date, description: f.description.trim(), note: f.note.trim() || null, lines: built };
    let id: string;
    if (mode === "edit" && base) id = store.put("journal_entries", { id: base.id, ...head }).id;
    else if (mode === "correct" && base) {
      store.put("journal_entries", { building_id: buildingId, entry_date: f.date, description: `Contrepassation : ${base.description}`, source: "adjustment", source_ref: null,
        lines: reversed(base.lines), reverses_id: base.id, note: `Annule l'écriture du ${base.entry_date}` } as JournalEntry);
      id = store.put("journal_entries", { building_id: buildingId, source: "adjustment", source_ref: null, reverses_id: base.id, ...head } as JournalEntry).id;
    } else if (mode === "bank" && tx) {
      id = store.put("journal_entries", { building_id: buildingId, source: "bank", source_ref: `bank:${tx.id}`, reverses_id: null, ...head } as JournalEntry).id;
      store.put("bank_transactions", { id: tx.id, entry_id: id, ignored_at: null });
    } else id = store.put("journal_entries", { building_id: buildingId, source: "manual", source_ref: null, reverses_id: null, ...head } as JournalEntry).id;
    toast(mode === "edit" ? "Écriture modifiée" : mode === "correct" ? "Correction passée" : "Écriture enregistrée");
    navigate(booksPath.entry(id), { replace: true });
  };
  // A new line takes what is missing to balance, on the side that lacks it
  const addLine = () => setF({ ...f, lines: [...f.lines, { ...blankLine(), debit: t.gap < 0 ? fmtAmount(-t.gap) : "", credit: t.gap > 0 ? fmtAmount(t.gap) : "" }] });

  return (
    <>
      {mode === "correct" && base && <div className="card col" style={{ gap: 4 }}>
        <b>Corriger une écriture d'un exercice fermé</b>
        <span className="small muted">L'écriture du {base.entry_date} ne change pas. Enregistrer passe deux écritures à la date choisie : sa contrepassation, puis
          celle-ci, corrigée. Les deux renvoient à l'originale. <Drill to={booksPath.entry(base.id)}>Voir l'originale</Drill></span>
      </div>}
      {mode === "bank" && tx && <div className="card col" style={{ gap: 4 }}>
        <b>Ligne de relevé du {tx.posted_on} · <span className="num">{money(tx.amount)}</span></b>
        <span className="small muted">{tx.description}. La ligne du compte bancaire reste telle que le relevé la donne ; partage le montant entre autant de comptes qu'il faut.</span>
      </div>}
      <div className="card col" style={{ gap: 10 }}>
        <div className="entry-head">
          <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Description"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        <div className="entry-lines">
          <div className="entry-line head" aria-hidden="true"><span>Compte</span><span>Mémo</span><span className="r">Débit</span><span className="r">Crédit</span><span /></div>
          {f.lines.map((l, i) => {
            const acc = ctx.accounts.find((a) => a.code === l.account), lock = isLocked(l, i);
            const amount = (parseAmount(l.debit) || 0) + (parseAmount(l.credit) || 0);
            return (
              <div key={i} className="entry-line-wrap">
                <div className="entry-line">
                  <AccountPicker aria-label={`Compte, ligne ${i + 1}`} accounts={choices} value={l.account} disabled={lock} onChange={(v) => setLine(i, { account: v })} />
                  <input className="input" aria-label={`Mémo, ligne ${i + 1}`} value={l.memo} placeholder="Mémo" onChange={(e) => setLine(i, { memo: e.target.value })} />
                  <input className="input num r" aria-label={`Débit, ligne ${i + 1}`} inputMode="decimal" value={l.debit} disabled={lock} placeholder="Débit"
                    onChange={(e) => setLine(i, { debit: e.target.value, ...(e.target.value.trim() ? { credit: "" } : {}) })} />
                  <input className="input num r" aria-label={`Crédit, ligne ${i + 1}`} inputMode="decimal" value={l.credit} disabled={lock} placeholder="Crédit"
                    onChange={(e) => setLine(i, { credit: e.target.value, ...(e.target.value.trim() ? { debit: "" } : {}) })} />
                  <button className="icon-btn" aria-label={`Retirer la ligne ${i + 1}`} disabled={lock || f.lines.length <= 2} onClick={() => setF({ ...f, lines: f.lines.filter((_, k) => k !== i) })}><Trash2 /></button>
                </div>
                {acc?.allocatable && <div className="entry-split"><AllocationPicker compact value={l.split} onChange={(s) => setLine(i, { split: s })} units={ctx.units} keys={ctx.keys}
                  buildingId={buildingId} amount={Number.isFinite(amount) ? amount : 0} /></div>}
              </div>
            );
          })}
          <div className="entry-line foot">
            <button className="btn small" onClick={addLine}><Plus />Ligne</button><span />
            <b className="num r">{money(t.debit)}</b><b className="num r">{money(t.credit)}</b><span />
          </div>
        </div>
        {t.gap !== 0 && <span className="small" style={{ color: "var(--warn)" }}>Écart de {money(Math.abs(t.gap))} : il manque {t.gap > 0 ? "des crédits" : "des débits"}. Une nouvelle ligne le reprend.</span>}
        <Field label="Note"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Pourquoi, d'où vient le chiffre" /></Field>
        {why && <span className="small" style={{ color: "var(--danger)" }} role="status">{why}</span>}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => navigate(-1)}>Annuler</button>
          <button className="btn primary grow" disabled={!!why} onClick={save}>{mode === "correct" ? "Passer la correction" : "Enregistrer"}</button>
        </div>
      </div>
    </>
  );
}
