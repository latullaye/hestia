// Where each unit goes in the drawing of the building: the places the family gave (Configuration › Logements), or,
// when none is given, two units a floor from the top down in their order, the last one alone on the ground floor
// taking the whole width (the usual Montreal plex).
export type PlanUnit = { id: string; sort_order: number; plan_floor?: number | null; plan_col?: number | null; plan_span?: number | null };
export type Cell<U> = { unit: U; floor: number; col: number; span: number };
export type Plan<U> = { floors: number; cols: number; cells: Cell<U>[]; outside: U[] };

export function planOf<U extends PlanUnit>(units: U[]): Plan<U> {
  const sorted = [...units].sort((a, b) => a.sort_order - b.sort_order);
  if (!sorted.length) return { floors: 0, cols: 0, cells: [], outside: [] };
  const placed = sorted.filter((u) => u.plan_floor && u.plan_col);
  if (placed.length) {
    const cells = placed.map((u) => ({ unit: u, floor: u.plan_floor!, col: u.plan_col!, span: Math.max(1, u.plan_span ?? 1) }));
    return { floors: Math.max(...cells.map((c) => c.floor)), cols: Math.max(...cells.map((c) => c.col + c.span - 1)), cells,
      outside: sorted.filter((u) => !placed.includes(u)) };
  }
  const cols = sorted.length === 1 ? 1 : 2, floors = Math.ceil(sorted.length / cols);
  const cells = sorted.map((u, i) => {
    const floor = floors - Math.floor(i / cols), last = i === sorted.length - 1 && sorted.length % cols === 1;
    return { unit: u, floor, col: (i % cols) + 1, span: last ? cols : 1 };
  });
  return { floors, cols, cells, outside: [] };
}

// Two units in the same place: the drawing would hide one
export function overlaps<U extends PlanUnit>(plan: Plan<U>): [U, U][] {
  const out: [U, U][] = [];
  plan.cells.forEach((a, i) => plan.cells.slice(i + 1).forEach((b) => {
    if (a.floor === b.floor && a.col < b.col + b.span && b.col < a.col + a.span) out.push([a.unit, b.unit]);
  }));
  return out;
}
