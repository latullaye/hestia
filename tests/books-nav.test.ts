// The tabs of the books on a computer: a figure opens its detail beside the active tab, the active tab follows the address.
import { describe, expect, it } from "vitest";
import { bookTabs, bookTabsState, booksPath } from "../src/lib/books-nav";

const paths = () => bookTabsState().tabs.map((t) => t.path);
const active = () => bookTabsState().tabs.find((t) => t.id === bookTabsState().active)?.path;

describe("the tabs of the books", () => {
  it("open beside the active one, reuse a tab that shows the same thing, follow the address, close onto a neighbour", () => {
    const report = booksPath.report(2025), gl = booksPath.ledger({ compte: "5400", ...booksPath.year(2025) }), e = booksPath.entry("e1");
    expect(gl).toBe("/immeuble/grand-livre?compte=5400&du=2025-01-01&au=2025-12-31");
    bookTabs.follow(report);
    bookTabs.open(gl);
    bookTabs.open(e);
    bookTabs.open(gl); // already open: no new tab
    expect(paths()).toEqual([report, gl, e]);
    expect(active()).toBe(gl);
    bookTabs.follow("/immeuble/balance"); // the sidebar, in the active tab
    expect(paths()).toEqual([report, "/immeuble/balance", e]);
    expect(bookTabs.close(bookTabsState().active!)).toBe(e); // the active one: its right-hand neighbour shows
    expect(bookTabs.close(bookTabsState().tabs[0].id)).toBeNull(); // another one: nowhere to go
    expect(bookTabs.close(bookTabsState().active!)).toBeNull(); // the last one stays
    expect(paths()).toEqual([e]);
  });
});
