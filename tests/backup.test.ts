// The encrypted backup: what the app seals, the script on the computer opens (and the app too); a wrong passphrase opens nothing.
import { describe, expect, it } from "vitest";
import { openBackup, sealBackup } from "../supabase/functions/_shared/backup.ts";
// @ts-expect-error plain JavaScript, run with node
import { openBackup as openWithScript } from "../scripts/backup-open.mjs";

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
});
