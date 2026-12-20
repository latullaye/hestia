// How a cost is shared between the units: all of them, the rented ones, a named key, one unit, or by hand (percents,
// or amounts when the line's amount is known). Used by the entry editor, the bank and the bills; what it gives is a
// way of sharing (Split), turned into cents by allocate when the entry is drafted (src/lib/entry-form.ts).
import { type Allocation, type AllocationKey, type BuildingUnit, cents, dollars } from "@shared/ledger.ts";
import { type Ctx, type Split, allocationFor, fmtAmount, parseAmount } from "../lib/entry-form";
import { money } from "../lib/building";
import { useState } from "react";

type Mode = string; // "all" | "rented" | "key:<id>" | "unit:<code>" | "pct" | "amt"
const modeOf = (s: Split): Mode =>
  s === "all" || s === "rented" ? s : Array.isArray(s) ? (s.length === 1 && s[0].percent === 100 ? `unit:${s[0].unit}` : "pct") : "key" in s ? `key:${s.key}` : "amt";

export function AllocationPicker({ value, onChange, units, keys, amount, buildingId, label = "Répartition", compact, noAmounts }: {
  value: Split; onChange: (s: Split) => void; units: BuildingUnit[]; keys: AllocationKey[]; amount?: number; buildingId: string; label?: string; compact?: boolean;
  noAmounts?: boolean; // a rule or a bill: the amount changes from one time to the next, only a way of sharing can be kept
}) {
  const mine = units.filter((u) => u.building_id === buildingId && u.active).sort((a, b) => a.sort_order - b.sort_order);
  const myKeys = keys.filter((k) => k.building_id === buildingId && !k.deleted_at).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  // "by hand" stays chosen even when what is typed reads like another choice (100 % on one unit)
  const [forced, setForced] = useState<Mode | null>(null);
  const mode = forced && (forced === "pct" ? Array.isArray(value) : typeof value === "object" && "amounts" in value) ? forced : modeOf(value);
  const ctx: Ctx = { building_id: buildingId, accounts: [], units, keys };
  // what the line comes to for each unit, as it would be written
  const preview = amount != null && amount > 0 ? allocationFor(value, amount, ctx) : null;
  const change = (m: Mode) => {
    if (m !== "pct" && m !== "amt") setForced(null);
    if (m === "all" || m === "rented") return onChange(m);
    if (m.startsWith("key:")) return onChange({ key: m.slice(4) });
    if (m.startsWith("unit:")) return onChange([{ unit: m.slice(5), percent: 100 }]);
    // by hand: start from what the current choice gives
    const from = preview && typeof preview !== "string" ? preview.allocation : [];
    const code = (id: string) => mine.find((u) => u.id === id)?.code ?? "?";
    setForced(m);
    if (m === "pct") return onChange(mine.map((u) => ({ unit: u.code, percent: round2(from.find((a) => a.unit_id === u.id)?.percent ?? 0) })).filter((x) => x.percent > 0));
    onChange({ amounts: from.length ? from.map((a: Allocation) => ({ unit: code(a.unit_id), amount: a.amount })) : [] });
  };
  return (
    <div className="col" style={{ gap: 6, alignItems: "stretch" }}>
      <label className={compact ? "filter" : "field"}><span className={compact ? undefined : "label"}>{label}</span>
        <select className="input" value={mode} onChange={(e) => change(e.target.value)}>
          <option value="all">Entre tous les logements</option>
          <option value="rented">Entre les logements loués</option>
          {myKeys.length > 0 && <optgroup label="Clés">{myKeys.map((k) => <option key={k.id} value={`key:${k.id}`}>Clé {k.name}</option>)}</optgroup>}
          {mode.startsWith("key:") && !myKeys.some((k) => `key:${k.id}` === mode) && <option value={mode}>Clé retirée</option>}
          <optgroup label="Un seul logement">{mine.map((u) => <option key={u.id} value={`unit:${u.code}`}>Seulement {u.code}{u.owner_occupied ? " (la famille)" : ""}</option>)}</optgroup>
          <optgroup label="À la main"><option value="pct">En pourcentages</option>{amount != null && !noAmounts && <option value="amt">En montants</option>}</optgroup>
        </select></label>
      {mode === "pct" && Array.isArray(value) && <ByHand units={mine} rows={value.map((v) => ({ unit: v.unit, value: v.percent }))} suffix="%" total={100}
        onChange={(rows) => onChange(rows.map((r) => ({ unit: r.unit, percent: r.value })))} />}
      {mode === "amt" && typeof value === "object" && "amounts" in value && <ByHand units={mine} rows={value.amounts.map((v) => ({ unit: v.unit, value: v.amount }))} suffix="$" total={amount ?? 0}
        onChange={(rows) => onChange({ amounts: rows.map((r) => ({ unit: r.unit, amount: r.value })) })} />}
      {preview && (typeof preview === "string"
        ? <span className="tiny" style={{ color: "var(--danger)" }}>{preview.charAt(0).toUpperCase() + preview.slice(1)}</span>
        : mode !== "amt" && <span className="tiny muted">{preview.allocation.map((a) => `${mine.find((u) => u.id === a.unit_id)?.code ?? "?"} ${money(a.amount)}`).join(" · ")}</span>)}
    </div>
  );
}
const round2 = (x: number) => Math.round(x * 100) / 100;

// One field per unit; what is left to reach the total under them
function ByHand({ units, rows, suffix, total, onChange }: { units: BuildingUnit[]; rows: { unit: string; value: number }[]; suffix: string; total: number;
  onChange: (rows: { unit: string; value: number }[]) => void }) {
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.unit, r.value ? fmt(r.value) : ""])));
  const set = (code: string, t: string) => {
    const next = { ...text, [code]: t };
    setText(next);
    onChange(units.map((u) => ({ unit: u.code, value: parseAmount(next[u.code] ?? "") })).filter((r) => r.value > 0 && Number.isFinite(r.value)));
  };
  const sum = rows.reduce((s, r) => s + cents(r.value), 0), left = dollars(cents(total) - sum);
  return (
    <div className="by-hand">
      {units.map((u) => (
        <label key={u.id} className="filter"><span>{u.code}{u.owner_occupied ? " (famille)" : ""}</span>
          <span className="row" style={{ gap: 4 }}><input className="input num" inputMode="decimal" value={text[u.code] ?? ""} onChange={(e) => set(u.code, e.target.value)} /><span className="small muted">{suffix}</span></span></label>
      ))}
      <span className="tiny" style={{ alignSelf: "end", color: left ? "var(--warn)" : "var(--muted)" }}>
        {left ? `${left > 0 ? "Reste" : "Dépasse de"} ${fmt(Math.abs(left))} ${suffix}` : `Total ${fmt(total)} ${suffix}`}</span>
    </div>
  );
}
const fmt = (x: number) => fmtAmount(x) || "0";
