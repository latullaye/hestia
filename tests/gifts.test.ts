// The gifts screen's calendar (src/lib/gifts.ts): how long an occasion shows, before and after its date.
import { expect, test, vi } from "vitest";

vi.mock("../src/lib/store", () => ({ store: {} }));
const { dueSoon, justPast, yearOptions } = await import("../src/lib/gifts");
const people = [{ id: "p", name: "Noah", birthday_id: "b", for_birthday: true, for_christmas: true }] as any[];
const bdays = new Map([["b", { id: "b", kind: "birthday", month: 1, day: 10, year: 2021 }]]) as any;
const past = (day: string) => justPast(people, bdays, day).map((d) => `${d.key} ${d.in}`);

test("Christmas and birthdays stay 30 days after their date, never listed twice", () => {
  expect(past("2026-12-25")).toEqual([]);
  expect(past("2026-12-26")).toEqual(["christmas:2026 -1"]);
  expect(past("2027-01-20")).toEqual(["birthday:p:2027 -10", "christmas:2026 -26"]);
  expect(past("2027-01-24")).toContain("christmas:2026 -30");
  expect(past("2027-01-25")).toEqual(["birthday:p:2027 -15"]);
  expect(dueSoon(people, bdays, "2026-12-25").map((d) => d.key)).toContain("christmas:2026");
});

test("a present of last year keeps its year in its sheet", () => {
  expect(yearOptions("2027-01-05", 2026)).toEqual([2026, 2027, 2028]);
  expect(yearOptions("2027-01-05")).toEqual([2027, 2028]);
});
