// The risk engine (supabase/functions/_shared/risks.ts) against the reference table of its method: 28 risks × 3 views ×
// adjusted or not, the totals, the reasons, the gain of a measure. The register is anonymised (tests/fixtures/risks.json).
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/risks.json";
import { RISK_NOTICES, SENSITIVE_WORDS, type RiskData, byTaxon, gain, quarterlyReviewDay, scenarioScore, score, scoreAll, totals, zoneOf } from "../supabase/functions/_shared/risks.ts";

const d = fixture as unknown as RiskData & { subcategories: { id: string; family_id: string }[]; scenarios: { risk_ids: string[] }[] };
const COLS = ["brut", "brut_adj", "actuel", "actuel_adj", "cible", "cible_adj"] as const;
const EXPECTED: Record<number, number[]> = {
  1: [12, 12, 9, 9, 6, 9], 2: [6, 12, 4, 12, 4, 6], 3: [12, 12, 12, 12, 8, 8], 4: [9, 12, 6, 12, 3, 6], 5: [4, 4, 4, 4, 4, 4],
  6: [9, 9, 6, 6, 2, 2], 7: [6, 6, 4, 6, 4, 6], 8: [6, 6, 6, 6, 6, 6], 9: [8, 8, 6, 6, 4, 4], 10: [12, 12, 6, 6, 4, 4],
  11: [8, 15, 8, 10, 6, 6], 12: [10, 10, 10, 10, 5, 5], 13: [10, 15, 8, 10, 6, 6], 14: [5, 5, 4, 5, 3, 3], 15: [12, 12, 9, 12, 6, 9],
  16: [10, 10, 10, 10, 4, 4], 17: [8, 8, 6, 6, 4, 4], 18: [8, 8, 6, 6, 6, 6], 19: [4, 4, 2, 2, 1, 1], 20: [6, 6, 6, 6, 6, 6],
  21: [9, 9, 9, 9, 3, 3], 22: [6, 9, 6, 6, 2, 2], 23: [6, 6, 6, 6, 2, 4], 24: [4, 4, 4, 4, 2, 2], 25: [6, 6, 6, 6, 2, 2],
  26: [9, 9, 6, 6, 4, 4], 27: [6, 6, 6, 6, 2, 4], 28: [4, 4, 4, 4, 3, 3],
};
const withStatus = (codes: number[]): RiskData => ({ ...d, mitigations: d.mitigations.map((m) => (codes.includes(m.code) ? { ...m, status: "en_place" } : m)) });
const of = (list: ReturnType<typeof score>, code: number) => list.find((s) => s.code === code)!;

describe("risk engine", () => {
  it("gives every score of the reference table, and its totals", () => {
    const all = scoreAll(d);
    for (const [code, want] of Object.entries(EXPECTED)) COLS.forEach((c, k) => expect([`R${code}`, c, of(all[c], Number(code)).score]).toEqual([`R${code}`, c, want[k]]));
    expect(totals(all)).toEqual({ brut: 215, brut_adj: 239, actuel: 179, actuel_adj: 203, cible: 112, cible_adj: 129 });
  });
  it("says why a risk moved when adjusted", () => {
    const adj = score(d, "actuel", true);
    expect(of(adj, 2).reasons).toEqual(["P +1 par contagion depuis R1, R4", "Mesure 1 réservé au risque R1", "I +1, aggravé par R3"]);
    expect(of(adj, 13).reasons).toEqual(["I +1, aggravé par R16"]);
    expect(of(adj, 14).reasons).toEqual(["I +1, aggravé par R16"]);
    // The will and the mandate done: the aggravation is gone
    const done = score(withStatus([11, 12]), "actuel", true);
    expect(of(done, 13).reasons).toEqual([]);
    expect(of(done, 14).reasons).toEqual([]);
    // The kit (a shared reserve) is kept for R22 when the blackout and its fellow risk come together
    const target = of(score(d, "cible", true), 23);
    expect([target.score, target.reasons]).toEqual([4, ["Mesure 26 réservé au risque R22"]]);
    expect(of(score(d, "cible"), 23).score).toBe(2);
  });
  it("tells what each measure would bring", () => {
    expect(gain(d, "m26")).toBe(-9);
    expect(gain(d, "m11")).toBe(-4);
    expect(of(score(withStatus([11]), "actuel"), 16).score).toBe(6);
    expect(of(score(withStatus([11, 12]), "actuel"), 16).score).toBe(4);
    expect(gain(d, "m1")).toBe(0); // already in place
  });
  it("adds up by family and sub-category, as the wheel shows", () => {
    for (const view of ["brut", "actuel", "cible"] as const) {
      const s = score(d, view), at = byTaxon(s, d.risks, d.subcategories);
      const families = [...new Set(d.subcategories.map((x) => x.family_id))];
      expect(families.reduce((t, f) => t + at(f).exposure, 0)).toBe(s.reduce((t, r) => t + r.score, 0));
    }
    expect(scenarioScore(score(d, "brut"), d.scenarios[0].risk_ids)).toBeGreaterThan(0);
  });
  it("places scores in their zones", () => {
    expect([4, 5, 9, 10, 14, 15, 25].map(zoneOf)).toEqual(["faible", "modere", "modere", "eleve", "eleve", "critique", "critique"]);
  });
});

describe("risk notices", () => {
  it("say nothing sensitive: no amount, no risk, no word of the list", () => {
    for (const text of Object.values(RISK_NOTICES)) {
      expect(text).not.toMatch(/\d/);
      for (const w of SENSITIVE_WORDS) expect(text.toLowerCase()).not.toContain(w);
    }
  });
  it("come for the review on the first Sunday of each quarter", () => {
    expect(["2027-01-03", "2027-04-04", "2027-07-04", "2027-10-03"].map(quarterlyReviewDay)).toEqual([true, true, true, true]);
    expect(["2027-01-10", "2027-02-07", "2027-04-03"].map(quarterlyReviewDay)).toEqual([false, false, false]);
  });
});

