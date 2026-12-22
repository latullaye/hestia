// The history of the books in words: who, from where, what changed (fictional family and building)
import { describe, expect, it } from "vitest";
import { type AuditLookup, auditCsv, auditLine, demoBooksLog, summarize } from "../src/lib/books-audit";
import type { LogRow } from "../src/lib/journal";

const lk: AuditLookup = {
  tz: "America/Toronto",
  member: (id) => (id === "m-alex" ? "Alex" : undefined),
  account: (id) => ({ "a-1110": { code: "1110", name: "Banque" }, "a-5400": { code: "5400", name: "Entretien" } } as Record<string, { code: string; name: string }>)[id],
  entry: (id) => (id === "e-1" ? "Peinture du hall" : undefined),
};
let n = 0;
const row = (p: Partial<LogRow>): LogRow => ({ id: ++n, at: "2026-12-22T04:30:00Z", actor_id: "m-alex", via: "app", action: "update",
  entity_type: "journal_entries", entity_id: "e-1", label: "Peinture du hall", data: {}, ...p });

describe("the history of the books", () => {
  it("says who, from where, and each field before and after", () => {
    const l = auditLine(row({ data: { description: ["Mouvement à classer", "Virement en succursale"] } }), lk);
    expect(l).toMatchObject({ day: "2026-12-21", time: "23 h 30", who: "Alex", via: "Dans l'app", action: "Modification", what: "Écriture", path: "/immeuble/ecriture/e-1" });
    expect(l.summary).toBe("description : Mouvement à classer → Virement en succursale");
  });

  it("tells Claude Code and a SQL console apart from the app, with or without an author", () => {
    expect(auditLine(row({ via: "claude_code" }), lk)).toMatchObject({ who: "Alex", via: "Claude Code" });
    expect(auditLine(row({ via: "claude_code", actor_id: null }), lk).who).toBe("Claude Code");
    expect(auditLine(row({ via: "sql", actor_id: null }), lk)).toMatchObject({ who: "Inconnu", via: "Directement dans la base" });
    expect(auditLine(row({ via: "mcp" }), lk).via).toBe("Claude (connecteur)");
    expect(auditLine(row({ via: "import", action: "create" }), lk)).toMatchObject({ via: "Reprise de Brique", action: "Création" });
  });

  it("reads the lines of an entry and names the accounts", () => {
    const before = [{ account_id: "a-5400", debit: 100 }, { account_id: "a-1110", credit: 100 }];
    const after = [{ account_id: "a-5400", debit: 120, memo: "deux couches" }, { account_id: "a-1110", credit: 120 }];
    const c = auditLine(row({ data: { lines: [before, after] } }), lk).changes[0];
    expect(c.label).toBe("lignes");
    expect(c.before).toBe("5400 débit 100,00 $ ; 1110 crédit 100,00 $");
    expect(c.after).toBe("5400 débit 120,00 $ (deux couches) ; 1110 crédit 120,00 $");
  });

  it("keeps a row erased for good, without a link to a page that is gone", () => {
    const l = auditLine(row({ action: "purge", via: "sql", actor_id: null, data: { id: "e-1", description: "Peinture du hall", entry_date: "2025-05-01" } }), lk);
    expect(l).toMatchObject({ action: "Effacement définitif", path: null, summary: "2 champs" });
    expect(l.changes.map((c) => [c.label, c.before])).toEqual([["description", "Peinture du hall"], ["date", "2025-05-01"]]);
  });

  it("sums up several fields, and a long change by its name", () => {
    const ch = (k: string) => ({ field: k, label: k, before: "a", after: "b" });
    expect(summarize("update", [ch("a"), ch("b")])).toBe("a, b");
    expect(summarize("update", ["a", "b", "c", "d", "e"].map(ch))).toBe("a, b, c et 2 autres");
    expect(summarize("update", [{ field: "x", label: "note", before: "a".repeat(100), after: "b".repeat(100) }])).toBe("note modifié");
    expect(summarize("delete", [ch("deleted_at")])).toBe("");
  });

  it("writes one CSV row per field changed", () => {
    const csv = auditCsv([auditLine(row({ data: { description: ["A; un", "B"], note: [null, "x"] } }), lk)]);
    expect(csv.startsWith("\ufeff")).toBe(true);
    const rows = csv.slice(1).trim().split("\r\n");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toBe('2026-12-21;23 h 30;Alex;Dans l\'app;Modification;Écriture;Peinture du hall;description;"A; un";B');
    expect(rows[2].endsWith(";note;(vide);x")).toBe(true);
  });

  it("makes up a few lines for the demonstration", () => {
    const rows = demoBooksLog([{ id: "e-1", description: "Un", entry_date: "2025-01-01" }, { id: "e-2", description: "Deux", entry_date: "2025-01-02" },
      { id: "e-3", description: "Trois", entry_date: "2025-01-03" }], "m-alex", Date.parse("2026-12-22T00:00:00Z"));
    expect(rows.map((r) => r.via)).toEqual(["claude_code", "app", "import"]);
  });
});
