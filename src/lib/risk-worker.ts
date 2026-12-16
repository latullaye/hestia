// The risks in dollars, off the main thread: 100 000 draws take a few hundred milliseconds, the screens stay smooth.
// Same engine as Claude's tools (@shared/risk-var.ts); the draws stay in this worker between two computations.
import type { RiskData, View } from "@shared/risks.ts";
import { type RiskModel, dollarGains, dollarTotals, exceedance, makeDraws, simulate, tailShares } from "@shared/risk-var.ts";
import { type DollarReport, type WorkerAsk, MARKS } from "./risk-report";

const VIEWS: View[] = ["brut", "actuel", "cible"];
function report(d: RiskData, model: RiskModel): DollarReport {
  const t0 = performance.now(), dr = makeDraws(d, model), views = {} as DollarReport["views"];
  for (const v of VIEWS) {
    const sim = simulate(d, v, model, dr), flat = simulate(d, v, model, dr, { corr: false }).stats;
    const { levels, ...stats } = sim.stats;
    const marks = MARKS.map((x) => { let n = 0; for (const y of sim.t) if (y > x) n++; return n / sim.t.length; });
    views[v] = { ...stats, levels, marks, curve: exceedance(sim.t, 1e4, 2e6), shares: tailShares(sim, dr), flat: { el: flat.el, var95: flat.var95, cvar95: flat.cvar95, pOver: flat.pOver } };
  }
  return { views, gains: dollarGains(d, model, dr), ms: Math.round(performance.now() - t0) };
}

self.onmessage = (e: MessageEvent<WorkerAsk>) => {
  const a = e.data;
  try {
    if (a.kind === "report") self.postMessage({ id: a.id, report: report(a.data, a.model) });
    else if (a.kind === "totals") self.postMessage({ id: a.id, totals: dollarTotals(a.data, a.model, makeDraws(a.data, a.model)) });
    else {
      const s = simulate(a.data, a.view, a.model, makeDraws(a.data, a.model), { only: new Set(a.ids) }).stats;
      self.postMessage({ id: a.id, subset: { el: s.el, cvar95: s.cvar95 } });
    }
  } catch (err) {
    self.postMessage({ id: a.id, error: String(err) });
  }
};
