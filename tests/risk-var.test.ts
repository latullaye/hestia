// The risks in dollars (docs/RISKS.md, « En dollars »), on the anonymous register of tests/fixtures/risks.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/risks.json";
import { type RiskData, scoreAll } from "../supabase/functions/_shared/risks.ts";
import {
  DEFAULT_MODEL, contributions, correlation, dollarGains, dollarLevels, dollars, dollarsKey, exceedance, makeDraws, modelFrom, money, probit, simulate,
} from "../supabase/functions/_shared/risk-var.ts";

const d = fixture as unknown as RiskData;
const model = DEFAULT_MODEL;
const dr = makeDraws(d, model);
const mean = (b: [number, number], k = 1) => { const lo = b[0] * k, hi = b[1] * k, s = Math.log(hi / lo) / 3.29; return Math.sqrt(lo * hi) * Math.exp((s * s) / 2); };

describe("risks in dollars", () => {
  it("reads each risk's probability and amount from its levels", () => {
    const one: RiskData = { risks: [{ id: "a", code: 1, p_gross: 3, i_gross: 4 }], mitigations: [], effects: [], links: [] };
    const [l] = dollarLevels(one, "brut", model);
    expect(l.prob).toBe(0.15);
    expect([l.lo, l.hi]).toEqual([5e4, 2e5]);
    expect(l.el).toBeCloseTo(0.15 * mean([5e4, 2e5]), 6);
  });

  it("scales a risk's own range when a measure lowers its impact", () => {
    const own: RiskData = {
      risks: [{ id: "a", code: 1, p_gross: 2, i_gross: 5, loss_low: 20_000, loss_high: 100_000 }],
      mitigations: [{ id: "m", code: 1, title: "M", status: "en_place" }],
      effects: [{ mitigation_id: "m", risk_id: "a", delta_p: 0, delta_i: -1 }], links: [],
    };
    expect(dollarLevels(own, "brut", model)[0].lo).toBe(20_000);
    const f = Math.sqrt(5e4 * 2e5) / Math.sqrt(2e5 * 1e6);
    const now = dollarLevels(own, "actuel", model)[0];
    expect(now.lo).toBeCloseTo(20_000 * f, 6);
    expect(now.hi).toBeCloseTo(100_000 * f, 6);
  });

  it("uses the household's scale by default (recalibrated on 16 December 2026)", () => {
    expect(DEFAULT_MODEL.p5).toEqual([0.02, 0.06, 0.15, 0.35, 0.7]);
    expect(DEFAULT_MODEL.bands).toEqual([[500, 5_000], [5_000, 15_000], [15_000, 50_000], [50_000, 200_000], [200_000, 1_000_000]]);
    expect([DEFAULT_MODEL.aggravation, DEFAULT_MODEL.rho, DEFAULT_MODEL.rhoCover, DEFAULT_MODEL.threshold]).toEqual([1.5, 0.2, -0.2, 100_000]);
    // another model changes the result, with nothing else to do
    const one: RiskData = { risks: [{ id: "a", code: 1, p_gross: 3, i_gross: 4 }], mitigations: [], effects: [], links: [] };
    expect(dollarLevels(one, "brut", modelFrom({ p5: [0.01, 0.05, 0.3, 0.5, 0.8] }))[0].prob).toBe(0.3);
  });

  it("keeps a condition and a planned cost out of the dollars, but a condition still aggravates", () => {
    const d2: RiskData = {
      risks: [{ id: "c", code: 1, p_gross: 4, i_gross: 4, nature: "condition" }, { id: "b", code: 2, p_gross: 3, i_gross: 3 }, { id: "p", code: 3, p_gross: 5, i_gross: 2, nature: "prevu" }],
      mitigations: [], effects: [], links: [{ risk_a_id: "c", risk_b_id: "b", kind: "aggravation", strength: 3 }],
    };
    const lv = dollarLevels(d2, "brut", model), by = new Map(lv.map((l) => [l.id, l]));
    expect([by.get("c")!.el, by.get("p")!.el, by.get("c")!.counted]).toEqual([0, 0, false]);
    expect(by.get("b")!.k).toBe(1.5);
    const dr2 = makeDraws(d2, { ...model, draws: 20_000 }), s = dollars(d2, "brut", { ...model, draws: 20_000 }, dr2);
    expect(s.el).toBeCloseTo(by.get("b")!.el, 6);
    expect(contributions(d2, "brut", { ...model, draws: 20_000 }, dr2).filter((x) => x.id !== "b").every((x) => x.value === 0)).toBe(true);
  });

  it("averages the worst 5 % only, even when most draws lose nothing (a rare risk alone)", () => {
    const rare: RiskData = { risks: [{ id: "a", code: 1, p_gross: 1, i_gross: 5 }], mitigations: [], effects: [], links: [] };
    const m = { ...model, draws: 20_000 }, dr2 = makeDraws(rare, m), s = dollars(rare, "brut", m, dr2);
    expect(s.var95).toBe(0); // it happens 2 times in 100: less than the 5 %
    expect(s.cvar95).toBeCloseTo(s.elSim / 0.05, 4); // the whole loss is in the worst 5 %, not spread over every draw
    expect(contributions(rare, "brut", m, dr2)[0].value).toBeCloseTo(s.cvar95, 4);
  });

  it("takes a risk's own probability at its gross rating, scaled by a prevention measure", () => {
    const own: RiskData = {
      risks: [{ id: "a", code: 1, p_gross: 2, i_gross: 3, p_override: 0.1 }],
      mitigations: [{ id: "m", code: 1, title: "M", status: "en_place" }],
      effects: [{ mitigation_id: "m", risk_id: "a", delta_p: -1, delta_i: 0 }], links: [],
    };
    expect(dollarLevels(own, "brut", model)[0].prob).toBeCloseTo(0.1, 12);
    expect(dollarLevels(own, "actuel", model)[0].prob).toBeCloseTo(0.1 * 0.02 / 0.06, 12);
  });

  // The app recomputes only when this key changes: a nature or an own probability set in a sheet once changed nothing
  it("changes its key with every field the dollars read, and not with a title", () => {
    const base: RiskData = {
      risks: [{ id: "a", code: 1, title: "A", p_gross: 2, i_gross: 3, archived: false, loss_low: null, loss_high: null, nature: "evenement", p_override: null }],
      mitigations: [{ id: "m", code: 1, title: "M", status: "a_faire", is_reserve: false }],
      effects: [{ mitigation_id: "m", risk_id: "a", delta_p: -1, delta_i: 0 }], links: [{ risk_a_id: "a", risk_b_id: "a", kind: "contagion", strength: 1 }],
    };
    const k = dollarsKey(base, model), r = base.risks[0];
    const variants: RiskData[] = [
      ...([["p_gross", 3], ["i_gross", 4], ["archived", true], ["loss_low", 1e4], ["loss_high", 5e4], ["nature", "condition"], ["p_override", 0.1], ["deleted_at", "2026-12-18"]] as const)
        .map(([f, v]) => ({ ...base, risks: [{ ...r, [f]: v }] })),
      { ...base, mitigations: [{ ...base.mitigations[0], status: "en_place" }] }, { ...base, mitigations: [{ ...base.mitigations[0], is_reserve: true }] },
      { ...base, effects: [{ ...base.effects[0], delta_i: -1 }] }, { ...base, links: [{ ...base.links[0], strength: 2 }] },
    ];
    for (const v of variants) expect(dollarsKey(v, model)).not.toBe(k);
    expect(dollarsKey(base, { ...model, p5: [0.01, 0.06, 0.15, 0.35, 0.7] })).not.toBe(k);
    expect(dollarsKey({ ...base, risks: [{ ...r, title: "Autre" }] }, model)).toBe(k);
  });

  it("multiplies the amount when an aggravating risk scores 10 or more", () => {
    const agg = (p: number): RiskData => ({
      risks: [{ id: "a", code: 1, p_gross: p, i_gross: 5 }, { id: "b", code: 2, p_gross: 2, i_gross: 3 }],
      mitigations: [], effects: [], links: [{ risk_a_id: "a", risk_b_id: "b", kind: "aggravation", strength: 1 }],
    });
    expect(dollarLevels(agg(2), "brut", model).find((l) => l.id === "b")!.k).toBe(model.aggravation);
    expect(dollarLevels(agg(1), "brut", model).find((l) => l.id === "b")!.k).toBe(1);
    expect(dollarLevels(agg(2), "brut", model, false).find((l) => l.id === "b")!.k).toBe(1);
  });

  it("agrees with the exact expected loss", () => {
    for (const v of ["brut", "actuel", "cible"] as const) {
      const s = dollars(d, v, model, dr);
      expect(Math.abs(s.elSim / s.el - 1)).toBeLessThan(0.02);
      expect(s.var95).toBeGreaterThan(s.el);
      expect(s.cvar95).toBeGreaterThanOrEqual(s.var95);
    }
    const [b, a, c] = (["brut", "actuel", "cible"] as const).map((v) => dollars(d, v, model, dr));
    expect(b.cvar95).toBeGreaterThan(a.cvar95);
    expect(a.cvar95).toBeGreaterThan(c.cvar95);
  });

  it("splits the CVaR among the risks", () => {
    const s = dollars(d, "actuel", model, dr), c = contributions(d, "actuel", model, dr);
    const sum = c.reduce((x, y) => x + y.value, 0);
    expect(Math.abs(sum / s.cvar95 - 1)).toBeLessThan(0.001);
    expect(c[0].value).toBeGreaterThanOrEqual(c[1].value);
  });

  it("without correlation: the same expected loss, lighter tails", () => {
    const flat = { ...model, rho: 0, rhoCover: 0 }, drFlat = makeDraws(d, flat);
    const C = correlation(drFlat.ids, d, flat);
    expect(C.every((row, a) => row.every((x, b) => x === (a === b ? 1 : 0)))).toBe(true);
    for (const v of ["brut", "actuel", "cible"] as const) {
      const s = dollars(d, v, model, makeDraws(d, model)), n = dollars(d, v, flat, drFlat);
      expect(n.el).toBeCloseTo(s.el, 6);
      expect(n.var95).toBeLessThanOrEqual(s.var95);
      expect(n.cvar95).toBeLessThanOrEqual(s.cvar95);
    }
  });

  it("keeps the same draws for every view and every measure", () => {
    const again = makeDraws(d, model);
    expect(again).toBe(makeDraws(d, model));
    expect(dollars(d, "actuel", model, again).cvar95).toBe(dollars(d, "actuel", model, again).cvar95);
  });

  it("never makes a measure in place raise the expected loss, and ranks them by CVaR", () => {
    const g = dollarGains(d, model, makeDraws(d, model));
    expect(g.length).toBeGreaterThan(5);
    for (const x of g) expect(x.el).toBeGreaterThanOrEqual(-1e-6);
    for (let k = 1; k < g.length; k++) expect(g[k - 1].cvar).toBeGreaterThanOrEqual(g[k].cvar);
    // the shortcut (only the risks a measure moves are drawn again) gives the full computation's answer
    const top = g[0], full = dollars(d, "actuel", model, dr, { statusOf: (m) => (m.id === top.id ? "en_place" : m.status) });
    expect(dollars(d, "actuel", model, dr).cvar95 - full.cvar95).toBeCloseTo(top.cvar, 2);
  });

  it("draws the loss exceedance curve", () => {
    const { t } = simulate(d, "actuel", model, dr), curve = exceedance(t);
    expect(curve[0][0]).toBeCloseTo(1e4, 6);
    expect(curve[0][1]).toBeGreaterThanOrEqual(curve[curve.length - 1][1]);
    for (let k = 1; k < curve.length; k++) expect(curve[k][1]).toBeLessThanOrEqual(curve[k - 1][1]);
  });

  it("checks the household's assumptions", () => {
    expect(modelFrom(null)).toEqual(DEFAULT_MODEL);
    expect(modelFrom({ p5: [0.9, 0.1, 0.2, 0.3, 0.5], rho: 2, draws: 20_000 })).toMatchObject({ p5: [0.1, 0.2, 0.3, 0.5, 0.9], rho: DEFAULT_MODEL.rho, draws: 20_000 });
    expect(modelFrom({ bands: [[5, 1], [1, 2], [1, 2], [1, 2], [1, 2]] }).bands).toEqual(DEFAULT_MODEL.bands);
  });

  // Soft-deleted rows stay in the tables (an effect removed then added again, as M15 and M21 were): they count for nothing
  it("ignores the rows that were deleted", () => {
    const gone = "2026-12-15T00:00:00Z";
    const withGhosts: RiskData = {
      risks: [...d.risks, { id: "rx", code: 99, p_gross: 5, i_gross: 5, deleted_at: gone }],
      mitigations: [...d.mitigations, { id: "mx", code: 99, title: "X", status: "en_place", deleted_at: gone }],
      effects: [...d.effects, { mitigation_id: "m1", risk_id: "r1", delta_p: -2, delta_i: -2, deleted_at: gone }, { mitigation_id: "mx", risk_id: "r2", delta_p: -2, delta_i: -2 },
        { mitigation_id: "m1", risk_id: "rx", delta_p: -1, delta_i: 0 }],
      links: [...d.links, { risk_a_id: "r3", risk_b_id: "r4", kind: "aggravation", strength: 3, deleted_at: gone }],
    };
    const dg = makeDraws(withGhosts, model);
    expect(dg.ids).toEqual(dr.ids);
    expect(correlation(dg.ids, withGhosts, model)).toEqual(correlation(dr.ids, d, model));
    for (const v of ["brut", "actuel", "cible"] as const) {
      const a = dollars(d, v, model, dr), b = dollars(withGhosts, v, model, dg);
      expect([b.el, b.var95, b.cvar95, b.pOver]).toEqual([a.el, a.var95, a.cvar95, a.pOver]);
    }
    expect(scoreAll(withGhosts)).toEqual(scoreAll(d));
    expect(dollarGains(withGhosts, model, dg).map((g) => g.id)).toEqual(dollarGains(d, model, dr).map((g) => g.id));
  });

  it("stores in settings the same assumptions as the engine's defaults", () => {
    const sql = readFileSync(new URL("../supabase/migrations/20261216130000_risk_recalibration.sql", import.meta.url), "utf8");
    expect(JSON.parse(/value =\s*'(\{[\s\S]*?\})'/.exec(sql)![1])).toEqual(DEFAULT_MODEL);
  });

  it("speaks in round amounts", () => {
    expect(probit(0.5)).toBeCloseTo(0, 9);
    expect(probit(0.95)).toBeCloseTo(1.644854, 5);
    expect(probit(0.03)).toBeCloseTo(-1.880794, 5);
    expect(money(362_801)).toBe("363 k$");
    expect(money(1_946_000)).toBe("1,9 M$");
    expect(money(850)).toBe("850 $");
    expect(money(1e6)).toBe("1 M$");
  });
});
