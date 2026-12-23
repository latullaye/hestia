// The encrypted backup: what the app seals, the script on the computer opens (and the app too); a wrong passphrase opens nothing.
import { describe, expect, it, vi } from "vitest";
import { openBackup, sealBackup } from "../supabase/functions/_shared/backup.ts";
// @ts-expect-error plain JavaScript, run with node
import { openBackup as openWithScript } from "../scripts/backup-open.mjs";

const db = vi.hoisted(() => ({ broken: null as string | null }));
vi.mock("../src/lib/supabase", () => ({
  supabase: {
    rpc: async () => ({}),
    from: (t: string) => ({ select: () => ({ order: () => ({ range: async () => (t === db.broken ? { data: null, error: { message: "réseau" } } : { data: [{ id: `${t}-1` }], error: null }) }) }) }),
  },
}));
import { makeBackup } from "../src/lib/backup";

const content = { format: "hestia-backup-content/1", tables: { members: [{ id: "m1", name: "Alex" }], journal_entries: [{ id: "e1", lines: [{ debit: 10.01 }] }] } };

describe("the encrypted backup", () => {
  it("opens with the passphrase, in the app and with the script", async () => {
    const sealed = await sealBackup(content, "une phrase de passe assez longue", 1000);
    expect(sealed.format).toBe("hestia-backup/1");
    expect(JSON.stringify(sealed)).not.toContain("Alex");
    expect(await openBackup(sealed, "une phrase de passe assez longue")).toEqual(content);
    expect(await openWithScript(JSON.parse(JSON.stringify(sealed)), "une phrase de passe assez longue")).toEqual(content);
  });
  it("refuses a wrong passphrase, a short one, and another file", async () => {
    const sealed = await sealBackup(content, "une phrase de passe assez longue", 1000);
    await expect(openBackup(sealed, "une autre phrase de passe")).rejects.toThrow("Phrase de passe incorrecte");
    await expect(openWithScript(sealed, "une autre phrase de passe")).rejects.toThrow("Phrase de passe incorrecte");
    await expect(sealBackup(content, "court")).rejects.toThrow("trop courte");
    await expect(openBackup({ ...sealed, format: "autre" as never }, "une phrase de passe assez longue")).rejects.toThrow("pas une sauvegarde");
  });
  it("refuses at once a file that asks for an absurd number of rounds", async () => {
    const sealed = await sealBackup(content, "une phrase de passe assez longue", 1000);
    for (const iterations of [4e9, 0, 1.5]) {
      const bad = { ...sealed, kdf: { ...sealed.kdf, iterations } };
      await expect(openBackup(bad, "une phrase de passe assez longue")).rejects.toThrow("hors limites");
      await expect(openWithScript(bad, "une phrase de passe assez longue")).rejects.toThrow("hors limites");
    }
  });
  it("holds every table, or is not made at all: never one with a hole in it", async () => {
    const pass = "une phrase de passe assez longue";
    const made = await openBackup(await makeBackup(pass, null, () => {}), pass) as { tables: Record<string, unknown[]> };
    expect(made.tables.journal_entries).toEqual([{ id: "journal_entries-1" }]);
    db.broken = "journal_entries";
    await expect(makeBackup(pass, null, () => {})).rejects.toThrow("« journal_entries » n'a pas pu être lu");
  });
});
