// The entry editor (src/lib/entry-form.ts) and named allocation keys (checkKey, sharesFromWeights in _shared/ledger.ts).
// A fictional building: units A and B rented, C where the family lives.
import { describe, expect, it } from "vitest";
import { draftEntry, describeAllocation, sharesFor } from "../supabase/functions/_shared/bank.ts";
import { type AllocationKey, type BuildingUnit, type LedgerAccount, checkEntry, checkKey, sharesFromWeights } from "../supabase/functions/_shared/ledger.ts";
import { blankLine, buildLines, formLines, reversed, splitOf, totals } from "../src/lib/entry-form";

const acc = (id: string, code: string, kind: LedgerAccount["kind"], allocatable = false): LedgerAccount =>
  ({ id, code, name: code, kind, parent_id: null, allocatable, active: true });
const accounts = [acc("cash", "1110", "actif"), acc("rent", "4100", "revenu", true), acc("repair", "5400", "depense", true), acc("heat", "5200", "depense", true)];
const unit = (id: string, owner = false): BuildingUnit => ({ id, building_id: "bld", code: id.toUpperCase(), label: null, owner_occupied: owner, sort_order: 0, active: true });
const units = [unit("a"), unit("b"), unit("c", true)];
const area: AllocationKey = { id: "k1", building_id: "bld", name: "Superficie", basis: "pi²", sort_order: 0,
  shares: sharesFromWeights([{ unit_id: "a", weight: 900 }, { unit_id: "b", weight: 700 }, { unit_id: "c", weight: 1100 }]) };
const ctx = { building_id: "bld", accounts, units, keys: [area] };
const check = (lines: ReturnType<typeof buildLines>) =>
  typeof lines === "string" ? lines : checkEntry({ building_id: "bld", entry_date: "2026-03-01", lines }, { accounts: new Map(accounts.map((a) => [a.id, a])), units, periods: [] });

describe("allocation keys", () => {
  it("draws percents from weights, to four decimals adding up to exactly 100", () => {
    expect(area.shares.map((s) => s.percent)).toEqual([33.3333, 25.9259, 40.7408]);
    expect(area.shares.reduce((s, x) => s + x.percent * 10_000, 0)).toBe(1_000_000);
    expect(sharesFromWeights([{ unit_id: "a", weight: 1 }, { unit_id: "b", weight: 0 }])).toEqual([{ unit_id: "a", percent: 100, weight: 1 }]);
  });
  it("refuses what the database refuses, in the same words", () => {
    expect(checkKey(area, units)).toBeNull();
    expect(checkKey({ ...area, shares: [{ unit_id: "a", percent: 90 }] }, units)).toBe("La clé fait 90 %, pas 100 %.");
    expect(checkKey({ ...area, shares: [] }, units)).toBe("Une clé de répartition nomme au moins un logement.");
    expect(checkKey({ ...area, shares: [{ unit_id: "z", percent: 100 }] }, units)).toBe("Clé de répartition invalide (logement de cet immeuble, part positive).");
    expect(checkKey({ ...area, shares: [{ unit_id: "a", percent: 50 }, { unit_id: "a", percent: 50 }] }, units)).toBe("Un logement apparaît deux fois dans la clé.");
    expect(checkKey({ ...area, id: "k2", name: " superficie " }, units, [area])).toBe("Une clé s'appelle déjà « superficie ».");
  });
  it("shares a bank line and a bill by a key, and says so", () => {
    expect(sharesFor({ key: "k1" }, units, "bld", [area])).toEqual(area.shares.map(({ unit_id, percent }) => ({ unit_id, percent })));
    expect(sharesFor({ key: "gone" }, units, "bld", [area])).toBe("Clé de répartition introuvable (retirée ?).");
    expect(describeAllocation({ key: "k1" }, [area])).toBe("clé Superficie");
    const bank = { id: "bk", building_id: "bld", code: "EOP", label: "", kind: "courant" as const, ledger_account_id: "cash", active: true };
    const tx = { id: "t", bank_account_id: "bk", posted_on: "2026-03-01", seq: 1, description: "Gaz", amount: -100, balance: null, interest: null, capital: null, entry_id: null, ignored_at: null, file: null, note: null };
    const d = draftEntry(tx, { account: "5200", allocation: { key: "k1" } }, { bank, banks: [bank], accounts, units, transactions: [tx], keys: [area] });
    if ("error" in d) throw new Error(d.error);
    expect(d.entry.lines[0].allocation!.map((a) => a.amount)).toEqual([33.33, 25.93, 40.74]);
    expect(d.entry.lines[0].key_id).toBe("k1");
  });
});

describe("the entry editor", () => {
  it("turns typed lines into an entry the books accept, blank lines left out", () => {
    const lines = buildLines([
      { ...blankLine("5400", { key: "k1" }), debit: "1 000,00", memo: "Toiture" },
      { ...blankLine("5200", [{ unit: "A", percent: 70 }, { unit: "B", percent: 30 }]), debit: "200" },
      { ...blankLine("5400", { amounts: [{ unit: "A", amount: 10 }, { unit: "C", amount: 40.5 }] }), debit: "50,50" },
      { ...blankLine("1110"), credit: "1250,50" },
      blankLine(),
    ], ctx);
    expect(check(lines)).toBeNull();
    if (typeof lines === "string") return;
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatchObject({ memo: "Toiture", key_id: "k1" });
    expect(lines[1].allocation!.map((a) => a.amount)).toEqual([140, 60]);
    expect(lines[2].allocation).toEqual([{ unit_id: "a", percent: 19.802, amount: 10 }, { unit_id: "c", percent: 80.198, amount: 40.5 }]);
    expect(lines[3].allocation).toBeUndefined();
  });
  it("says what is wrong: an account missing, a typo, amounts that do not make the line, an unbalanced entry", () => {
    expect(buildLines([{ ...blankLine(), debit: "5" }], ctx)).toBe("Ligne 1 : choisis le compte.");
    expect(buildLines([{ ...blankLine("1110"), debit: "5,123" }], ctx)).toBe("Ligne 1 (1110) : montant illisible.");
    expect(buildLines([{ ...blankLine("5400", { amounts: [{ unit: "A", amount: 4 }] }), debit: "5" }], ctx)).toBe("Ligne 1 (5400) : la répartition fait 4,00 $, la ligne 5,00 $.");
    expect(check(buildLines([{ ...blankLine("5400"), debit: "5" }, { ...blankLine("1110"), credit: "4" }], ctx))).toBe("Écriture déséquilibrée : débits 5.00 $, crédits 4.00 $.");
    expect(totals([{ ...blankLine("5400"), debit: "5" }, { ...blankLine("1110"), credit: "4" }]).gap).toBe(1);
  });
  it("reads an entry back the way it was shared, and reverses it", () => {
    const typed = [
      { ...blankLine("5400", { key: "k1" }), debit: "1000,00" },
      { ...blankLine("4100", "rented"), credit: "300,00" },
      { ...blankLine("5200", [{ unit: "A", percent: 70 }, { unit: "B", percent: 30 }]), debit: "200,00" },
      { ...blankLine("5400", { amounts: [{ unit: "A", amount: 10 }, { unit: "C", amount: 40.5 }] }), debit: "50,50" },
      { ...blankLine("1110"), credit: "950,50" },
    ];
    const lines = buildLines(typed, ctx);
    if (typeof lines === "string") throw new Error(lines);
    expect(formLines(lines, ctx).map((l) => l.split)).toEqual(typed.map((l) => l.split));
    // a key changed since: the line keeps its percents, shown as they are
    const changed = { ...ctx, keys: [{ ...area, shares: [{ unit_id: "a", percent: 100 }] }] };
    expect(splitOf(lines[0], changed)).toEqual({ amounts: [{ unit: "A", amount: 333.33 }, { unit: "B", amount: 259.26 }, { unit: "C", amount: 407.41 }] });
    const back = reversed(lines);
    expect(back[0]).toMatchObject({ debit: 0, credit: 1000, key_id: "k1" });
    expect(check(back)).toBeNull();
    expect(formLines(lines, ctx, { reverse: true })[0]).toMatchObject({ debit: "", credit: "1000,00" });
  });
});
