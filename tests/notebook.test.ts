import { describe, expect, it } from "vitest";
import {
  checkedFor, currentStay, forThisTime, inventoryFrom, inventoryStay, nextStay, recallBody, recallFor, recallTitle, stateText, type PlaceItemLike,
} from "../supabase/functions/_shared/notebook.ts";
import { topicOf } from "../supabase/functions/_shared/notify-prefs.ts";

const tz = "America/Toronto";
const stay = (id: string, start_date: string, end_date: string, extra = {}) => ({ id, place_id: "p", start_date, end_date, status: "confirmed", ...extra });
const stays = [stay("b", "2027-02-05", "2027-02-07"), stay("a", "2026-12-23", "2027-01-02"), stay("x", "2027-01-10", "2027-01-12", { place_id: "q" })];
const item = (name: string, state: PlaceItemLike["state"], quantity: number | null = null, checked_at: string | null = "2027-01-02T15:00:00Z"): PlaceItemLike => ({ name, state, quantity, checked_at });

describe("the notebook of a place", () => {
  it("knows the stay under way and the next departure, for that place only", () => {
    expect(currentStay(stays, "p", "2026-12-28")?.id).toBe("a");
    expect(nextStay(stays, "p", "2026-12-28")?.id).toBe("b");
    expect(currentStay(stays, "p", "2027-01-03")).toBeUndefined();
    expect(nextStay(stays, "p", "2027-02-05")).toBeUndefined();
  });
  it("opens the inventory two days before leaving, until the day after, never before arriving", () => {
    expect(inventoryStay(stays, "p", "2026-12-30")).toBeUndefined();
    for (const d of ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]) expect(inventoryStay(stays, "p", d)?.id).toBe("a");
    expect(inventoryStay(stays, "p", "2027-01-04")).toBeUndefined();
    expect(inventoryFrom(stay("s", "2027-03-05", "2027-03-06"))).toBe("2027-03-05");
    expect(checkedFor(item("Lingettes", "ok", 1, "2026-12-31T04:59:00Z"), stays[1], tz)).toBe(false); // still the 30th at home
    expect(checkedFor(item("Lingettes", "ok", 1, "2026-12-31T05:01:00Z"), stays[1], tz)).toBe(true);
  });
  it("sorts the notes of a stay: written before it, or during it for the next one", () => {
    expect(forThisTime("2026-12-20T12:00:00Z", stays[1], tz)).toBe(true);
    expect(forThisTime("2026-12-27T12:00:00Z", stays[1], tz)).toBe(false);
  });
  it("recalls a week before (or as soon as it is known), the day before, on the day", () => {
    expect([8, 7, 4, 2, 1, 0, -1].map(recallFor)).toEqual([null, "week", "week", "week", "eve", "day", null]);
    expect(recallTitle("Lac-Rond", 4, true)).toBe("Lac-Rond dans 4 jours (à confirmer)");
    expect(recallBody([], [item("Lingettes", null)], tz)).toBeNull();
    expect(recallBody([{ body: "Une veilleuse" }], [item("Lingettes", "ok", 3), item("Crème", "none")], tz))
      .toBe("Notes : Une veilleuse\nÀ apporter : Crème (plus rien)\nSur place : Lingettes (3)\nInventaire du sam. 2 janv.");
    expect(topicOf("notebook", "#/lieux/p")).toBe("notebook");
  });
  it("says a state in words", () => {
    expect([item("a", "low", 2), item("a", "low"), item("a", "ok"), item("a", null)].map(stateText)).toEqual(["2, presque fini", "presque fini", "il y en a", "pas encore compté"]);
  });
});
