// The journal in words: each line says what happened, in which part of the app, from where (fictional family)
import { describe as group, expect, it } from "vitest";
import { type LogRow, type Lookup, describe, moduleOf } from "../src/lib/journal";

const tz = "America/Toronto";
const lk: Lookup = {
  tz, member: (id) => ({ "m-alex": "Alex", "m-sam": "Sam" } as Record<string, string>)[id],
  risk: (id) => ({ "r-6": { code: 6, title: "Maladie grave d'un parent" }, "r-8": { code: 8, title: "Testament non fait" } } as Record<string, { code: number; title: string }>)[id],
  mitigation: (id) => (id === "m-3" ? { code: 3, title: "Testaments" } : undefined),
  effect: (id) => (id === "fx-1" ? { mitigation_id: "m-3", risk_id: "r-8" } : undefined),
  list: (id) => (id === "l-1" ? "Épicerie" : undefined),
};
let n = 0;
const row = (p: Partial<LogRow>): LogRow => ({ id: ++n, at: "2026-12-18T22:42:00Z", actor_id: "m-sam", via: "app", action: "update", entity_type: "events", entity_id: null, label: null, data: {}, ...p });

group("the journal", () => {
  it("says where a return home comes from instead of repeating its label", () => {
    const made = describe(row({ action: "create", entity_type: "arrivals", label: "du bureau", data: { eta: "2026-12-18T22:30:00Z", from_label: "du bureau" } }), lk)!;
    expect(made).toMatchObject({ module: "rentre", who: "Sam", text: "a annoncé son retour à la maison", via: "dans l'app" });
    expect(made.detail).toBe("« Je pars du bureau » · arrivée prévue à 17 h 30");
    expect(describe(row({ entity_type: "arrivals", label: "du bureau", data: { arrived_at: [null, "2026-12-18T22:42:00Z"] } }), lk)!.text).toBe("est à la maison");
    expect(describe(row({ entity_type: "arrivals", label: "du bureau", data: { eta: ["2026-12-18T22:30:00Z", "2026-12-18T22:45:00Z"] } }), lk))
      .toMatchObject({ text: "prévoit d'arriver à 17 h 45", detail: "au lieu de 17 h 30 · « Je pars du bureau »" });
  });

  it("says when the position of a trip stops or starts being shared", () => {
    const share = (on: boolean) => describe(row({ entity_type: "arrivals", label: "du bureau", data: { share_location: [!on, on] } }), lk)!.text;
    expect([share(false), share(true)]).toEqual(["ne partage plus sa position", "partage sa position pendant le trajet"]);
  });

  it("names what a link taken away was between, from what the server kept of it", () => {
    const gone = [null, "2026-12-18T22:42:00Z"];
    expect(describe(row({ action: "delete", entity_type: "risk_mitigation_effects", entity_id: "fx-9", data: { deleted_at: gone, mitigation_id: ["m-3", "m-3"], risk_id: ["r-8", "r-8"] } }), lk)!.text).toBe("a retiré M3 de R8");
    expect(describe(row({ action: "delete", entity_type: "risk_links", entity_id: "ln-9", data: { deleted_at: gone, risk_a_id: ["r-6", "r-6"], risk_b_id: ["r-8", "r-8"] } }), lk)!.text).toBe("a retiré le lien entre R6 et R8");
  });

  it("names where it was done from, the intercom apart from Claude", () => {
    const item = (via: string) => describe(row({ via, action: "needed", entity_type: "shopping_items", label: "Lait" }), lk)!;
    expect(item("intercom")).toMatchObject({ module: "courses", text: "a mis « Lait » sur la liste", via: "par l'interphone" });
    expect(item("mcp").via).toBe("avec Claude (hors de l'app)");
    expect(item("kiosk").via).toBe("au kiosque de la cuisine");
    expect(describe(row({ actor_id: null, via: "gcal", action: "create", entity_type: "events", label: "Souper", data: { starts_at: "2026-12-21T23:00:00Z" } }), lk))
      .toMatchObject({ who: "Google Agenda", text: "a ajouté « Souper » à l'agenda", via: "depuis Google Agenda" });
  });

  it("puts every risk table under Risques and says what changed", () => {
    for (const t of ["risks", "risk_mitigations", "risk_mitigation_effects", "risk_links", "risk_reviews", "preparedness_items"]) expect(moduleOf(t)).toBe("risques");
    expect(describe(row({ entity_type: "risks", entity_id: "r-6", label: "Maladie grave d'un parent", data: { i_gross: [5, 4], nature: ["evenement", "condition"] } }), lk))
      .toMatchObject({ text: "a modifié le risque R6 « Maladie grave d'un parent »", detail: "impact brut 5 → 4 · nature Événement → Condition" });
    expect(describe(row({ entity_type: "risk_mitigation_effects", entity_id: "fx-1", label: "fx-1", data: { delta_i: [0, -1] } }), lk))
      .toMatchObject({ text: "a changé l'effet de M3 sur R8", detail: "I 0 → −1" });
    expect(describe(row({ entity_type: "risk_mitigations", entity_id: "m-3", label: "Testaments", data: { status: ["a_faire", "en_place"] } }), lk)!.text)
      .toBe("a passé la mesure M3 « Testaments » à « En place »");
  });

  it("leaves out the machinery: a calendar id written back by the sync", () => {
    expect(describe(row({ entity_type: "events", label: "Souper", data: { gcal_event_id: [null, "x"] } }), lk)).toBeNull();
  });

  it("says a meal's day and slot", () => {
    expect(describe(row({ action: "create", entity_type: "meal_plan", label: "Pâtes", data: { date: "2026-12-19", slot: "dinner" } }), lk)!.text)
      .toBe("a planifié le souper du sam. 19 déc. : « Pâtes »");
  });
});
