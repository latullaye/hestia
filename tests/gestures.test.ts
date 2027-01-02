// What the swiped lists compute: the cart that empties by itself, where a chore can be put off to, what « Annuler » puts back.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cartOf } from "../src/lib/cart";
import { laterDays, nextTurn, occurrencesOn, postponed } from "../src/lib/domain";
import type { Occurrence, ShoppingItem } from "../src/lib/types";

vi.stubGlobal("window", { addEventListener() {} });
vi.stubGlobal("document", { addEventListener() {} });
vi.mock("idb-keyval", () => ({ get: async () => undefined, set: async () => {}, del: async () => {} }));
vi.mock("../src/lib/supabase", () => ({ supabase: {} }));
const { store } = await import("../src/lib/store");
const { changed, revert } = await import("../src/lib/undo");

const NOW = Date.parse("2027-01-02T20:00:00Z"), ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const item = (id: string, h: number | null, needed = false) => ({ id, name: id, needed, list_id: "l", section_id: null, note: null, purchased_at: null, sort_order: 0, cart_at: h == null ? null : ago(h) }) as ShoppingItem;

describe("the cart", () => {
  it("empties 3 hours after the last item, all at once", () => {
    const trip = [item("a", 4), item("b", 2.5), item("c", 1)];
    expect(cartOf(trip, NOW).map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(cartOf(trip, NOW + 2.1 * 3_600_000)).toEqual([]);
  });
  it("leaves out an earlier trip, what is to buy again and what was bought before the cart existed", () => {
    expect(cartOf([item("new", 0.1), item("yesterday", 24), item("again", 0.1, true), item("old", null)], NOW).map((i) => i.id)).toEqual(["new"]);
  });
});

const SAT = "2027-01-02"; // a Saturday
const occ = (p: Partial<Occurrence>) => ({ id: "o", chore_id: null, title: "T", emoji: null, due_date: SAT, due_until: null, time_of_day: "anytime", assignee_ids: [], status: "todo", done_by: null, done_at: null, note: null, ...p }) as Occurrence;
describe("putting a chore off", () => {
  it("offers the next days, each once, in order", () => {
    expect(laterDays(occ({}), SAT, null)).toEqual([{ date: "2027-01-03", label: "Demain" }, { date: "2027-01-04", label: "Lundi" }, { date: "2027-01-09", label: "Samedi" }]);
    expect(laterDays(occ({ due_date: "2026-12-20" }), SAT, null)[0]).toEqual({ date: "2027-01-03", label: "Demain" }); // late: from today
    expect(laterDays(occ({ due_date: "2027-01-05" }), SAT, null).map((d) => d.date)).toEqual(["2027-01-06", "2027-01-09", "2027-01-12"]);
  });
  it("keeps a recurring one before its next turn", () => {
    const a = occ({ chore_id: "c", due_until: SAT }), b = occ({ id: "p", chore_id: "c", due_date: "2027-01-09" });
    expect(nextTurn(a, [a, b])).toBe("2027-01-09");
    expect(laterDays(a, SAT, "2027-01-09").map((d) => d.date)).toEqual(["2027-01-03", "2027-01-04"]);
    expect(laterDays(a, SAT, "2027-01-03")).toEqual([]); // every day: nothing but passing it
  });
  it("hides it until that day, without moving the turn of the rule", () => {
    const o = occ({ chore_id: "c", due_until: SAT }), p = { ...o, ...postponed(o, "2027-01-04") };
    expect(p.due_date).toBe(SAT);
    const on = (day: string, today: string) => occurrencesOn([p], day, "UTC", today).length;
    expect([on(SAT, SAT), on("2027-01-04", SAT), on("2027-01-04", "2027-01-04"), on("2027-01-05", "2027-01-05")]).toEqual([0, 1, 1, 0]);
    expect(postponed(occ({}), "2027-01-04")).toEqual({ due_date: "2027-01-04" });
  });
});

describe("« Annuler »", () => {
  beforeEach(() => store.initDemo({ shopping_items: [item("lait", null, true)] }));
  it("puts back only what the change touched", () => {
    const before = store.rows("shopping_items")[0];
    const after = store.put("shopping_items", { ...before, needed: false, purchased_at: ago(0), cart_at: ago(0) });
    store.put("shopping_items", { ...after, note: "2 L" }); // meanwhile, from another screen
    revert(changed("shopping_items", before, after));
    expect(store.rows("shopping_items")[0]).toMatchObject({ needed: true, purchased_at: null, cart_at: null, note: "2 L" });
  });
});
