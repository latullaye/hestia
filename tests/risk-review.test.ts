import { describe, expect, it } from "vitest";
import { changesText, reviewChanges } from "../supabase/functions/_shared/risk-review.ts";
import { DEFAULT_MODEL } from "../supabase/functions/_shared/risk-var.ts";

// A small register at the last review, and as it is now (fictional)
const risk = (id: string, code: number, title: string, p: number, i: number, more: Record<string, unknown> = {}) => ({ id, code, title, subcategory_id: "s1", p_gross: p, i_gross: i, ...more });
const was = {
  risks: [risk("r1", 1, "Panne de la voiture", 3, 2), risk("r2", 2, "Dégât d'eau", 2, 4), risk("r3", 3, "Perte d'emploi", 2, 4)],
  mitigations: [{ id: "m1", code: 1, title: "Fonds d'urgence", status: "a_faire", owner_ids: ["a"], due_date: null, is_reserve: false }],
  effects: [{ mitigation_id: "m1", risk_id: "r3", delta_p: 0, delta_i: -1 }],
  links: [{ id: "l1", risk_a_id: "r1", risk_b_id: "r3", kind: "contagion", strength: 1, rationale: null }],
  scores: { actuel: [{ id: "r1", score: 6 }, { id: "r2", score: 8 }, { id: "r3", score: 8 }] },
};

describe("changes since the last review", () => {
  it("says nothing when nothing changed, even with a row written again", () => {
    const again = { ...was, effects: [{ ...was.effects[0] }], risks: was.risks.map((r) => ({ ...r, updated_at: "later" })) };
    expect(reviewChanges(was, again)).toEqual([]);
  });

  it("lists risks, measures, effects, links and scores, each with was → becomes", () => {
    const is = {
      risks: [risk("r1", 1, "Panne de la voiture", 4, 2), risk("r3", 3, "Perte d'emploi", 2, 4, { nature: "condition", loss_low: 50_000, loss_high: 400_000 }), risk("r4", 4, "Grêle", 1, 3)],
      mitigations: [{ ...was.mitigations[0], status: "en_place", owner_ids: ["a", "b"] }, { id: "m2", code: 2, title: "Clapet antiretour", status: "a_faire", owner_ids: [] }],
      effects: [{ mitigation_id: "m1", risk_id: "r3", delta_p: -1, delta_i: -1 }, { mitigation_id: "m2", risk_id: "r2", delta_p: -1, delta_i: 0 }],
      links: [{ ...was.links[0], strength: 2 }],
      scores: { actuel: [{ id: "r1", score: 8 }, { id: "r3", score: 3 }, { id: "r4", score: 3 }] },
    };
    const names = { member: (id: string) => ({ a: "Alex", b: "Sam" })[id] };
    const ch = reviewChanges(was, is, names);
    const find = (subject: string) => ch.find((c) => c.subject.startsWith(subject));
    expect(find("R1")!.parts).toEqual([{ label: "Probabilité brute (5 ans)", from: "3 · Possible", to: "4 · Probable" }, { label: "Score brut", from: "6 · Modéré", to: "8 · Modéré" }]);
    expect(find("R3")!.parts.map((p) => p.label)).toEqual(["Montant si ça arrive", "Nature"]);
    expect(find("R4")!.what).toBe("added");
    expect(find("R2")!.what).toBe("removed");
    expect(find("M1")!.parts).toEqual([{ label: "Statut", from: "À faire", to: "En place" }, { label: "Responsable", from: "Alex", to: "Alex, Sam" }]);
    expect(find("M2")!.what).toBe("added");
    expect(find("M1 sur R3")!.parts).toEqual([{ label: "Effet", from: "P 0, I −1", to: "P −1, I −1" }]);
    expect(find("M2 sur R2")!.what).toBe("added");
    expect(find("R1 et R3")!.parts).toEqual([{ label: "Lien", from: "contagion, force 1", to: "contagion, force 2" }]);
    const scores = ch.filter((c) => c.group === "scores").map((c) => [c.subject.slice(0, 2), c.parts[0].from, c.parts[0].to]);
    expect(scores).toEqual([["R1", "6 · Modéré", "8 · Modéré"], ["R3", "8 · Modéré", "3 · Faible"]]);
    // in the order of the review: risks, measures, effects, links, scores
    expect([...new Set(ch.map((c) => c.group))]).toEqual(["risques", "mesures", "effets", "liens", "scores"]);
    expect(changesText(ch)).toContain("- M1 · Fonds d'urgence : Statut À faire → En place ; Responsable Alex → Alex, Sam");
  });

  it("an older snapshot without a newer column reads as its default; the model is compared once both have it", () => {
    const is = { ...was, risks: was.risks.map((r) => ({ ...r, nature: "evenement", p_override: null, loss_low: null, loss_high: null })) };
    expect(reviewChanges(was, is)).toEqual([]);
    const a = { ...was, model: DEFAULT_MODEL }, b = { ...was, model: { ...DEFAULT_MODEL, threshold: 150_000 } };
    expect(reviewChanges(a, b)).toEqual([{ group: "hypotheses", subject: "Modèle en dollars", what: "changed", parts: [{ label: "Seuil « perdre plus de »", from: "100\u00a0k$", to: "150\u00a0k$" }] }]);
    const drawn = { ...was, model: { ...DEFAULT_MODEL, draws: 50_000, seed: 7 } };
    expect(reviewChanges(a, drawn)[0].parts).toEqual([{ label: "Tirages", from: String(DEFAULT_MODEL.draws), to: "50000" }, { label: "Graine", from: String(DEFAULT_MODEL.seed), to: "7" }]);
    expect(reviewChanges(was, b)).toEqual([]);
    // a snapshot that kept only the model (no register) compares nothing else
    expect(reviewChanges({ model: DEFAULT_MODEL }, b).map((c) => c.group)).toEqual(["hypotheses"]);
  });
});
