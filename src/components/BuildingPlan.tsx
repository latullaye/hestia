// The building drawn as its facade, one unit a window on the street, as the former app showed it: where each unit is,
// who lives there, its rent and whether this month is paid. A unit leads to its lease and what it owes. Line art in the
// app's colours; the places come from Configuration › Logements (src/lib/building-plan.ts).
import { useMemo } from "react";
import { leaseState, monthOf, tenantLedger } from "@shared/rent.ts";
import { booksPath, useDrill } from "../lib/books-nav";
import { planOf } from "../lib/building-plan";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";

const CW = 230, FH = 180, PAD = 14, TOP = 30, BASE = 16;

type State = { text: string; tone: "danger" | "warn" | "accent" | "muted" } | null;

export function BuildingPlan({ buildingId, compact }: { buildingId: string; compact?: boolean }) {
  const units = useTable("building_units").filter((u) => u.building_id === buildingId && u.active);
  const leases = useTable("leases").filter((l) => l.building_id === buildingId && !l.deleted_at);
  const tenants = useTable("tenants"), accounts = useTable("ledger_accounts"), all = useTable("journal_entries");
  const building = useTable("buildings").find((b) => b.id === buildingId);
  const entries = useMemo(() => all.filter((e) => e.building_id === buildingId), [all, buildingId]);
  const { tz } = useHousehold(), today = useToday(tz), now = monthOf(today), drill = useDrill();
  const from = building?.rent_tracking_from ? monthOf(building.rent_tracking_from) : null;
  const plan = useMemo(() => planOf(units), [units]);
  const info = useMemo(() => new Map(units.map((u) => {
    if (u.owner_occupied) return [u.id, { who: "Logement de la famille", rent: null as number | null, state: null as State }];
    const lease = leases.filter((l) => l.unit_id === u.id && leaseState(l, today) === "actif").sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
    const l = tenantLedger(u.id, leases, entries, accounts, now, undefined, from);
    if (!lease) return [u.id, { who: "Aucun bail en cours", rent: null,
      state: (l.balance > 0.004 ? { text: `Libre · doit ${money(l.balance)}`, tone: "danger" } : { text: "Libre", tone: "warn" }) as State }];
    const who = lease.tenant_ids.map((id) => tenants.find((t) => t.id === id)?.name ?? "?").join(", ");
    const state: State = l.balance > 0.004 ? { text: `Doit ${money(l.balance)}`, tone: "danger" } : l.balance < -0.004 ? { text: `Crédit ${money(-l.balance)}`, tone: "muted" }
      : l.months.length ? { text: "À jour", tone: "accent" } : null;
    return [u.id, { who, rent: lease.monthly_rent, state }];
  })), [units, leases, tenants, entries, accounts, now, today, from]);

  if (!plan.cells.length) return null;
  const W = plan.cols * CW + PAD * 2, H = TOP + plan.floors * FH + BASE;
  const x0 = (c: number) => PAD + (c - 1) * CW, y0 = (f: number) => TOP + (plan.floors - f) * FH;
  return (
    <figure className={`building-plan${compact ? " compact" : ""}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Plan de l'immeuble">
        {/* the cornice, its brackets, and the sidewalk */}
        <rect className="plan-wall" x={PAD - 6} y={TOP - 18} width={W - 2 * PAD + 12} height={12} rx={2} />
        {Array.from({ length: Math.floor((W - 2 * PAD) / 24) }, (_, i) => <line key={i} className="plan-line" x1={PAD + 12 + i * 24} x2={PAD + 12 + i * 24} y1={TOP - 6} y2={TOP} />)}
        <line className="plan-line strong" x1={PAD - 12} x2={W - PAD + 12} y1={H - BASE + 4} y2={H - BASE + 4} />
        {plan.cells.map(({ unit, floor, col, span }) => {
          const x = x0(col), y = y0(floor), w = span * CW, i = info.get(unit.id)!;
          const label = [`Logement ${unit.code}`, i.who, i.rent ? `${money(i.rent)} par mois` : null, i.state?.text].filter(Boolean).join(", ");
          const to = booksPath.unit(unit.code);
          return (
            <a key={unit.id} href={`#${to}`} onClick={drill(to)} className={`plan-unit${unit.owner_occupied ? " own" : ""}`} aria-label={label}>
              <rect className="plan-cell" x={x} y={y} width={w} height={FH} />
              <Facade x={x} y={y} w={w} ground={floor === 1} />
              <text className="plan-code" x={x + 14} y={y + 32}>{unit.code}</text>
              <text className="plan-who" x={x + 14} y={y + 54}>{clip(i.who, span * 30)}</text>
              {i.rent != null && <text className="plan-rent" x={x + 14} y={y + 73}>{money(i.rent)} / mois</text>}
              {i.state && <text className={`plan-state ${i.state.tone}`} x={x + w - 14} y={y + 32} textAnchor="end">{i.state.text}</text>}
            </a>
          );
        })}
      </svg>
      {!compact && <figcaption className="small muted">Le loyer du mois : {now}. Un logement mène à son bail et à ce qu'il doit.
        {plan.outside.length > 0 && ` Hors du dessin : ${plan.outside.map((u) => u.code).join(", ")} (Configuration › Logements).`}</figcaption>}
    </figure>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Windows with their lintels on every floor, a balcony railing upstairs and a door on the ground floor
function Facade({ x, y, w, ground }: { x: number; y: number; w: number; ground: boolean }) {
  const parts = [], spans = Math.round(w / CW);
  for (let s = 0; s < spans; s++) {
    const sx = x + s * CW;
    const wins = ground && s === 0 ? [sx + 28, sx + 150] : [sx + 40, sx + 140];
    for (const wx of wins) {
      parts.push(<rect key={`l${s}${wx}`} className="plan-line fill" x={wx - 4} y={y + 86} width={46} height={6} rx={1} />);
      parts.push(<rect key={`w${s}${wx}`} className="plan-line" x={wx} y={y + 96} width={38} height={ground ? 58 : 48} rx={2} />);
      parts.push(<line key={`m${s}${wx}`} className="plan-line" x1={wx} x2={wx + 38} y1={y + (ground ? 125 : 120)} y2={y + (ground ? 125 : 120)} />);
    }
    if (ground && s === 0) {
      parts.push(<path key="door" className="plan-line" d={`M${sx + 88} ${y + FH} V${y + 104} a20 20 0 0 1 40 0 V${y + FH}`} />);
      parts.push(<circle key="knob" className="plan-line fill" cx={sx + 120} cy={y + 146} r={2} />);
    }
    if (!ground) {
      const ry = y + FH - 22;
      parts.push(<line key={`r${s}`} className="plan-line" x1={sx + 24} x2={sx + CW - 24} y1={ry} y2={ry} />);
      for (let b = sx + 24; b <= sx + CW - 24; b += 10) parts.push(<line key={`b${s}${b}`} className="plan-line faint" x1={b} x2={b} y1={ry} y2={y + FH} />);
    }
  }
  return <g aria-hidden>{parts}</g>;
}
