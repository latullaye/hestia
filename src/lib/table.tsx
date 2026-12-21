// Columns that sort and filter, as in the former app's tables: a click on a heading sorts (up, down, back to the
// screen's order); under each heading a box filters. For an amount: >100, <=50, =1262,53, 100:200 (a range), or digits
// found in it; for a date: 2025-07 (a month), 2025-01-01:2025-03-31, >2025-06-30; for text: every word typed, accents
// ignored. The filters live in the address, so a filtered table can be a tab of its own.
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { fold } from "../components/AccountPicker";

export type Col<T> = { key: string; label: string; kind?: "text" | "number" | "date"; value: (r: T) => string | number | null | undefined; className?: string; nofilter?: boolean };
type Dir = "asc" | "desc";

const num = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));

// Whether a value passes what is typed in its column's box
export function passes(v: string | number | null | undefined, raw: string, kind: Col<unknown>["kind"] = "text"): boolean {
  const f = raw.trim();
  if (!f) return true;
  if (v == null || v === "") return false;
  if (kind === "number") {
    const x = Number(v), op = /^(>=|<=|>|<|=)\s*(.+)$/.exec(f);
    if (op) { const n = num(op[2]); if (Number.isNaN(n)) return true;
      return op[1] === ">=" ? x >= n - 0.0005 : op[1] === "<=" ? x <= n + 0.0005 : op[1] === ">" ? x > n : op[1] === "<" ? x < n : Math.abs(x - n) < 0.005; }
    if (f.includes(":")) { const [a, b] = f.split(":").map((s) => (s.trim() ? num(s) : NaN)); return (Number.isNaN(a) || x >= a) && (Number.isNaN(b) || x <= b); }
    return x.toFixed(2).replace("-", "").includes(f.replace(/\s/g, "").replace(",", ".").replace("-", "")); // digits found in it
  }
  const s = String(v);
  if (kind === "date") {
    const op = /^(>=|<=|>|<)\s*(.+)$/.exec(f);
    if (op) { const d = op[2].trim(); return op[1] === ">=" ? s >= d : op[1] === "<=" ? s <= d : op[1] === ">" ? s > d : s < d; }
    if (f.includes(":")) { const [a, b] = f.split(":").map((x) => x.trim()); return (!a || s >= a) && (!b || s <= `${b}\uffff`); }
    return s.startsWith(f) || s.includes(f);
  }
  const hay = fold(s);
  return fold(f).split(/\s+/).every((w) => hay.includes(w));
}

export function useColumns<T>(rows: T[], cols: Col<T>[], prefix = "") {
  const [params, setParams] = useSearchParams();
  const k = (x: string) => `${prefix}${x}`;
  const sort = params.get(k("tri")) ?? "", dir: Dir = params.get(k("ordre")) === "desc" ? "desc" : "asc";
  const filters = Object.fromEntries(cols.map((c) => [c.key, params.get(k(`f_${c.key}`)) ?? ""]));
  const set = (o: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [key, v] of Object.entries(o)) if (v) p.set(k(key), v); else p.delete(k(key));
    setParams(p, { replace: true });
  };
  const key = JSON.stringify([sort, dir, filters]);
  const shown = useMemo(() => {
    const live = cols.filter((c) => filters[c.key]);
    let out = live.length ? rows.filter((r) => live.every((c) => passes(c.value(r), filters[c.key], c.kind))) : rows;
    const c = cols.find((x) => x.key === sort);
    if (c) {
      const sign = dir === "desc" ? -1 : 1;
      out = [...out].sort((a, b) => {
        const x = c.value(a), y = c.value(b);
        if (x == null || x === "") return 1; if (y == null || y === "") return -1;
        return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "fr", { numeric: true }));
      });
    }
    return out;
  }, [rows, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (c: string) => sort !== c ? set({ tri: c, ordre: "asc" }) : dir === "asc" ? set({ tri: c, ordre: "desc" }) : set({ tri: "", ordre: "" });
  const filtered = cols.some((c) => filters[c.key]);
  return { rows: shown, sort, dir, filters, toggle, filter: (c: string, v: string) => set({ [`f_${c}`]: v }), filtered,
    clear: () => set(Object.fromEntries(cols.map((c) => [`f_${c.key}`, ""]))) };
}

// The headings: a button that sorts, and the boxes that filter (a row of their own)
export function SortHead<T>({ cols, t, extra = 0 }: { cols: Col<T>[]; t: ReturnType<typeof useColumns<T>>; extra?: number }) {
  return (
    <thead>
      <tr>{cols.map((c) => (
        <th key={c.key} className={c.className} aria-sort={t.sort === c.key ? (t.dir === "asc" ? "ascending" : "descending") : undefined}>
          <button className="sort-btn" onClick={() => t.toggle(c.key)}>{c.label}
            {t.sort === c.key ? (t.dir === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />) : <ArrowUpDown aria-hidden className="faint" />}</button>
        </th>
      ))}{Array.from({ length: extra }, (_, i) => <th key={`x${i}`} />)}</tr>
      <tr className="filter-row">{cols.map((c) => (
        <th key={c.key} className={c.className}>{!c.nofilter && <input className="input compact" size={1} aria-label={`Filtrer : ${c.label}`} value={t.filters[c.key]}
          placeholder={c.kind === "number" ? ">100, 50:80" : c.kind === "date" ? "2025-07" : "Filtrer"} onChange={(e) => t.filter(c.key, e.target.value)} />}</th>
      ))}{Array.from({ length: extra }, (_, i) => <th key={`x${i}`} />)}</tr>
    </thead>
  );
}
