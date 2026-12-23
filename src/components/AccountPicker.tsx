// Choosing an account by typing, as in the former app: "54" finds 5400 and its neighbours, "assur" finds 5300 Assurances.
// Every word typed must be found (code, name, kind or note: "plombier" finds Entretien if its note says so; accents ignored); codes that start with what is typed come first.
// Keys: up and down move, Enter picks, Escape closes, Tab moves on. The list floats above the sheet that holds it.
import { ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AccountKind, LedgerAccount } from "@shared/ledger.ts";

export const KIND_LABELS: Record<AccountKind, string> = { actif: "Actif", passif: "Passif", capitaux: "Capitaux propres", revenu: "Revenus", depense: "Dépenses" };
const ORDER: AccountKind[] = ["actif", "passif", "capitaux", "revenu", "depense"];
export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export type PickerOption = { value: string; label: string; group?: string; search?: string };

// What the list shows for a query: whole words, in any order; a code beginning with the query ranks first
export function filterOptions(options: PickerOption[], query: string): PickerOption[] {
  const q = fold(query).trim();
  if (!q) return options;
  const words = q.split(/\s+/);
  const hits = options.filter((o) => { const hay = fold(`${o.label} ${o.search ?? ""} ${o.group ?? ""}`); return words.every((w) => hay.includes(w)); });
  const lead = (o: PickerOption) => (fold(o.label).startsWith(words[0]) ? 0 : 1);
  return hits.map((o, i) => [o, i] as const).sort((a, b) => lead(a[0]) - lead(b[0]) || a[1] - b[1]).map(([o]) => o);
}

type Listed = Pick<LedgerAccount, "id" | "code" | "name" | "kind"> & { note?: string | null };
// The accounts a form offers: the active ones, and those it already holds (an old bill on an account hidden since)
export const pickable = <T extends { code: string; active: boolean }>(accounts: T[], held: (string | null | undefined)[] = []): T[] =>
  accounts.filter((a) => a.active || held.includes(a.code));

export const accountOptions = (accounts: Listed[], by: "code" | "id" = "code"): PickerOption[] =>
  [...accounts].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((a) => ({ value: by === "code" ? a.code : a.id, label: `${a.code} ${a.name}`, group: KIND_LABELS[a.kind], search: a.note ?? undefined }));

type Props = {
  options: PickerOption[]; value: string; onChange: (value: string) => void;
  placeholder?: string; id?: string; "aria-label"?: string; "aria-describedby"?: string; disabled?: boolean; compact?: boolean;
};

export function Picker({ options, value, onChange, placeholder = "Taper pour chercher", id, disabled, compact, ...aria }: Props) {
  const own = useId(), inputId = id ?? own, listId = `${inputId}-list`;
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [hi, setHi] = useState(0);
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean; max: number } | null>(null);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) ?? null;
  const shown = useMemo(() => filterOptions(options, query), [options, query]);

  useEffect(() => setHi(Math.max(0, query ? 0 : shown.findIndex((o) => o.value === value))), [query, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Placed under the field (above it near the bottom of the window), and kept there while the page scrolls
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = input.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8, above = r.top - 8, up = below < 220 && above > below;
      setBox({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 280), up, max: Math.min(340, up ? above : below) });
    };
    place();
    window.addEventListener("scroll", place, true); window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!input.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [open]);
  useEffect(() => { list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi, open]);

  const close = () => { setOpen(false); setQuery(""); };
  const pick = (o: PickerOption) => { onChange(o.value); close(); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, shown.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") { if (open && shown[hi]) { e.preventDefault(); pick(shown[hi]); } }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); close(); } }
    else if (e.key === "Tab") close();
  };

  let group: string | undefined;
  return (
    <div className={`picker${compact ? " compact" : ""}`}>
      <input ref={input} id={inputId} className="input" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && shown[hi] ? `${listId}-${hi}` : undefined} {...aria}
        value={open ? query : selected?.label ?? ""} placeholder={open && selected ? selected.label : placeholder} disabled={disabled}
        autoComplete="off" spellCheck={false}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onClick={() => setOpen(true)} onKeyDown={key} />
      <ChevronDown className="picker-chevron" aria-hidden />
      {open && box && createPortal(
        <div ref={list} id={listId} role="listbox" className={`picker-list${box.up ? " up" : ""}`}
          style={{ left: box.left, width: box.width, maxHeight: box.max, ...(box.up ? { bottom: window.innerHeight - box.top } : { top: box.top }) }}>
          {shown.length === 0 && <div className="picker-none">Rien pour « {query} »</div>}
          {shown.map((o, i) => {
            const head = o.group && o.group !== group ? (group = o.group) : null;
            return (
              <div key={o.value || "∅"}>
                {head && !query && <div className="picker-group">{head}</div>}
                <div id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === value}
                  className={`picker-option${i === hi ? " hi" : ""}${o.value === value ? " on" : ""}`}
                  onPointerDown={(e) => { e.preventDefault(); pick(o); }} onPointerEnter={() => setHi(i)}>{o.label}</div>
              </div>
            );
          })}
        </div>, document.body)}
    </div>
  );
}
// Field links its label to the input inside
(Picker as unknown as { fieldControl: boolean }).fieldControl = true;

// The usual case: an account, by its code. extra adds choices before the accounts (« Tous », « Loyer d'un logement »).
export function AccountPicker({ accounts, extra = [], ...p }: Omit<Props, "options"> & { accounts: Listed[]; extra?: PickerOption[] }) {
  const options = useMemo(() => [...extra, ...accountOptions(accounts)], [accounts, extra]);
  return <Picker options={options} placeholder="Code ou nom du compte" {...p} />;
}
(AccountPicker as unknown as { fieldControl: boolean }).fieldControl = true;
