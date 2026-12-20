// The building drawn as its facade, as the former app showed it: a Montreal plex in brick, balconies and their outdoor
// stair on the left, a bay window up the whole right side, segmental brick arches over every opening, the front door on
// the ground floor. On it, where each unit is, who lives there, its rent and whether this month is paid; a unit leads to
// its lease and what it owes. Line art in the app's colours; the places come from Configuration › Logements
// (src/lib/building-plan.ts).
import { type ReactNode, useId, useMemo } from "react";
import { leaseState, monthOf, tenantLedger } from "@shared/rent.ts";
import { booksPath, useDrill } from "../lib/books-nav";
import { planOf } from "../lib/building-plan";
import { money } from "../lib/building";
import { useHousehold, useTable, useToday } from "../lib/hooks";

const CW = 230, PAD = 14, TOP = 34, BASE = 16;
const FH = (floor: number) => (floor === 1 ? 206 : 190); // the ground floor stands a little taller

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
  const bricks = `bricks${useId().replace(/:/g, "")}`;
  const info = useMemo(() => new Map(units.map((u) => {
    if (u.owner_occupied) return [u.id, { who: "Logement de la famille", rent: null as number | null, state: null as State }];
    const lease = leases.filter((l) => l.unit_id === u.id && leaseState(l, today) === "actif").sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
    const l = tenantLedger(u.id, leases, entries, accounts, now, undefined, from);
    if (!lease) return [u.id, { who: "Aucun bail en cours", rent: null,
      state: (l.balance > 0.004 ? { text: `Doit ${money(l.balance)}`, tone: "danger" } : { text: "Libre", tone: "warn" }) as State }];
    const who = lease.tenant_ids.map((id) => tenants.find((t) => t.id === id)?.name ?? "?").join(", ");
    const state: State = l.balance > 0.004 ? { text: `Doit ${money(l.balance)}`, tone: "danger" } : l.balance < -0.004 ? { text: `Crédit ${money(-l.balance)}`, tone: "muted" }
      : l.months.length ? { text: "À jour", tone: "accent" } : null;
    return [u.id, { who, rent: lease.monthly_rent, state }];
  })), [units, leases, tenants, entries, accounts, now, today, from]);

  if (!plan.cells.length) return null;
  const heights = Array.from({ length: plan.floors }, (_, i) => FH(plan.floors - i)); // top floor first
  const W = plan.cols * CW + PAD * 2, H = TOP + heights.reduce((a, b) => a + b, 0) + BASE;
  const x0 = (c: number) => PAD + (c - 1) * CW;
  const y0 = (f: number) => TOP + heights.slice(0, plan.floors - f).reduce((a, b) => a + b, 0);
  return (
    <figure className={`building-plan${compact ? " compact" : ""}`}>
      <svg viewBox={`0 -6 ${W} ${H + 6}`} role="group" aria-label="Plan de l'immeuble">
        <defs>
          <pattern id={bricks} width={24} height={12} patternUnits="userSpaceOnUse">
            <path className="plan-brick" d="M0 12 H24 M0 6 H24 M6 0 V6 M18 6 V12" />
          </pattern>
        </defs>
        {plan.cells.map(({ unit, floor, col, span }) => {
          const x = x0(col), y = y0(floor), w = span * CW, h = FH(floor), i = info.get(unit.id)!;
          const label = [`Logement ${unit.code}`, i.who, i.rent ? `${money(i.rent)} par mois` : null, i.state?.text].filter(Boolean).join(", ");
          const to = booksPath.unit(unit.code);
          return (
            <a key={unit.id} href={`#${to}`} onClick={drill(to)} className={`plan-unit${unit.owner_occupied ? " own" : ""}`} aria-label={label}>
              <rect className="plan-cell" x={x} y={y} width={w} height={h} />
              <rect x={x} y={y} width={w} height={h} fill={`url(#${bricks})`} />
              <g aria-hidden>{Array.from({ length: span }, (_, s) => (
                <Bay key={s} x={x + s * CW} y={y} h={h} side={plan.cols === 1 || col + s < plan.cols ? "left" : "right"}
                  floor={floor === 1 ? "ground" : floor === plan.floors ? "top" : "middle"} />
              ))}</g>
              <rect className="plan-frame" x={x} y={y} width={w} height={h} />
              <text className="plan-code" x={x + 14} y={y + 34}>{unit.code}</text>
              <text className="plan-who" x={x + 14} y={y + 56}>{clip(i.who, span * 30)}</text>
              {i.rent != null && <text className="plan-rent" x={x + 14} y={y + 75}>{money(i.rent)} / mois</text>}
              {i.state && <text className={`plan-state ${i.state.tone}`} x={x + w - 12} y={y + 34} textAnchor="end">{i.state.text}</text>}
            </a>
          );
        })}
        {/* the cornice over the roof line, the bay's own cornice, and the sidewalk */}
        <rect className="plan-wall" x={PAD - 6} y={TOP - 14} width={W - 2 * PAD + 12} height={10} rx={2} />
        {Array.from({ length: Math.floor((W - 2 * PAD) / 20) }, (_, i) => <line key={i} className="plan-line" x1={PAD + 10 + i * 20} x2={PAD + 10 + i * 20} y1={TOP - 4} y2={TOP} />)}
        {plan.cols > 1 && plan.floors > 1 && (() => { const bx = x0(plan.cols) + BAY_L;
          return <path className="plan-wall" d={`M${bx - 4} ${TOP - 4} L${bx + 16} ${TOP - 20} H${x0(plan.cols) + CW - 16} L${x0(plan.cols) + CW + 4} ${TOP - 4} Z`} />; })()}
        <line className="plan-line strong" x1={PAD - 12} x2={W - PAD + 12} y1={H - BASE + 2} y2={H - BASE + 2} />
      </svg>
      {!compact && <figcaption className="small muted">Le loyer du mois : {now}. Un logement mène à son bail et à ce qu'il doit.
        {plan.outside.length > 0 && ` Hors du dessin : ${plan.outside.map((u) => u.code).join(", ")} (Configuration › Logements).`}</figcaption>}
    </figure>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const BAY_L = 66; // where the bay window starts in the right-hand column

// A segmental arch of bricks over an opening whose top is at y
function arch(k: string, x: number, y: number, w: number): ReactNode {
  const rise = Math.max(6, w * 0.14);
  return (
    <g key={k}>
      <path className="plan-glass" d={`M${x - 5} ${y} Q${x + w / 2} ${y - rise * 2 - 6} ${x + w + 5} ${y} Z`} />
      <path className="plan-line" d={`M${x - 1} ${y - 1} Q${x + w / 2} ${y - rise * 2 + 2} ${x + w + 1} ${y - 1}`} />
      {[0.18, 0.36, 0.5, 0.64, 0.82].map((t) => {
        const bx = x - 5 + (w + 10) * t, top = y - (rise * 2 + 6) * 2 * t * (1 - t) * 1.0, low = y - (rise * 2 - 2) * 2 * t * (1 - t);
        return <line key={t} className="plan-line thin" x1={bx} x2={x - 1 + (w + 2) * t} y1={top} y2={low - 1} />;
      })}
    </g>
  );
}

// A window: frame, a meeting rail, a sill, its arch
function windowAt(k: string, x: number, y: number, w: number, h: number): ReactNode {
  return (
    <g key={k}>
      {arch(`${k}a`, x, y, w)}
      <rect className="plan-glass" x={x} y={y} width={w} height={h} />
      <rect className="plan-line" x={x + 3} y={y + 3} width={w - 6} height={h - 6} />
      <line className="plan-line" x1={x + 3} x2={x + w - 3} y1={y + h * 0.48} y2={y + h * 0.48} />
      <rect className="plan-glass" x={x - 4} y={y + h} width={w + 8} height={4} />
    </g>
  );
}

// A door with its transom; the front door gets panels and a knob
function doorAt(k: string, x: number, y: number, w: number, bottom: number, front = false): ReactNode {
  return (
    <g key={k}>
      {arch(`${k}a`, x, y, w)}
      <rect className="plan-glass" x={x} y={y} width={w} height={bottom - y} />
      <line className="plan-line" x1={x} x2={x + w} y1={y + 16} y2={y + 16} />
      <rect className="plan-line" x={x + 5} y={y + 21} width={w - 10} height={bottom - y - 21} />
      {front && <rect className="plan-line" x={x + 13} y={y + 32} width={w - 26} height={bottom - y - 52} />}
      {front && <circle className="plan-line" cx={x + w - 9} cy={y + (bottom - y) * 0.62} r={1.8} />}
    </g>
  );
}

// A railing from x1 to x2, top at y, down to the slab at floor
function railing(k: string, x1: number, x2: number, y: number, floor: number, slab = true): ReactNode {
  const bars = [];
  for (let b = x1 + 6; b < x2 - 3; b += 8) bars.push(<line key={b} className="plan-line thin" x1={b} x2={b} y1={y} y2={floor} />);
  return (
    <g key={k}>
      {slab && <rect className="plan-glass" x={x1 - 3} y={floor} width={x2 - x1 + 6} height={5} />}
      <rect className="plan-glass" x={x1} y={y - 3} width={x2 - x1} height={4} />
      <line className="plan-line" x1={x1 + 1} x2={x1 + 1} y1={y} y2={floor} />
      <line className="plan-line" x1={x2 - 1} x2={x2 - 1} y1={y} y2={floor} />
      {bars}
    </g>
  );
}

// One column of one floor. Left: windows and a balcony door over a balcony (and, on the floors between, the outdoor
// stair up to the balcony above); on the ground floor a window, the mail slot and the front door. Right: a narrow
// balcony door, then the bay window, its three faces each with a window, from the ground to the roof.
function Bay({ x, y, h, side, floor }: { x: number; y: number; h: number; side: "left" | "right"; floor: "top" | "middle" | "ground" }) {
  const parts: ReactNode[] = [], deck = y + h - 30;
  if (side === "left") {
    if (floor === "ground") {
      parts.push(windowAt("w", x + 34, y + 92, 58, 70));
      parts.push(<rect key="mail" className="plan-line" x={x + 120} y={y + 128} width={22} height={8} rx={1} />);
      parts.push(doorAt("d", x + 160, y + 84, 54, y + h, true));
      parts.push(railing("p", x + 6, x + 104, y + h - 34, y + h, false));
    } else {
      parts.push(windowAt("w", x + 34, y + 98, 54, 60));
      parts.push(doorAt("d", x + 138, y + 92, 40, deck));
      if (floor === "middle") { // the stair, from this balcony up to the one above
        const x1 = x + 14, y1 = deck, x2 = x + CW - 52, y2 = y - 30, run = 34, steps = 14;
        parts.push(<path key="s0" className="plan-glass" d={`M${x1} ${y1} L${x2} ${y2} H${x2 + run} L${x1 + run} ${y1} Z`} />);
        for (let i = 1; i < steps; i++) {
          const t = i / steps, sx = x1 + (x2 - x1) * t, sy = y1 + (y2 - y1) * t;
          parts.push(<line key={`st${i}`} className="plan-line thin" x1={sx} y1={sy} x2={sx + run} y2={sy} />);
        }
        parts.push(<line key="h1" className="plan-line" x1={x1} y1={y1 - 26} x2={x2} y2={y2 - 26} />);
        parts.push(<line key="h2" className="plan-line thin" x1={x1} y1={y1 - 26} x2={x1} y2={y1} />);
        parts.push(<line key="h3" className="plan-line thin" x1={(x1 + x2) / 2} y1={(y1 + y2) / 2 - 26} x2={(x1 + x2) / 2} y2={(y1 + y2) / 2} />);
      }
      parts.push(railing("r", x + 4, x + CW - 4, deck - 34, deck));
    }
  } else {
    const bx = x + BAY_L, r = x + CW - 4, face = 22;
    if (floor !== "ground") {
      parts.push(doorAt("d", x + 14, y + 92, 34, deck));
      parts.push(railing("r", x + 6, x + BAY_L - 8, deck - 34, deck));
    }
    parts.push(<line key="b1" className="plan-line" x1={bx} x2={bx} y1={y} y2={y + h} />);
    parts.push(<line key="b2" className="plan-line" x1={bx + face} x2={bx + face} y1={y} y2={y + h} />);
    parts.push(<line key="b3" className="plan-line" x1={r - face} x2={r - face} y1={y} y2={y + h} />);
    parts.push(<line key="b4" className="plan-line" x1={r} x2={r} y1={y} y2={y + h} />);
    const wy = y + (floor === "ground" ? 100 : 98), wh = floor === "ground" ? 74 : 62;
    parts.push(windowAt("wl", bx + 5, wy, face - 10, wh));
    parts.push(windowAt("wc", bx + face + 16, wy, r - face - bx - face - 32, wh));
    parts.push(windowAt("wr", r - face + 5, wy, face - 10, wh));
    parts.push(<line key="band" className="plan-line" x1={bx} x2={r} y1={y + h - 4} y2={y + h - 4} />);
  }
  return <>{parts}</>;
}
