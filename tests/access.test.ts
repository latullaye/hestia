// The access log in words (src/lib/access.ts): devices said plainly, odd lines marked
import { describe, expect, it } from "vitest";
import { type AccessRow, describeAccess, deviceName } from "../src/lib/access";

const tz = "America/Toronto";
const names: Record<string, string> = { a: "Alex", s: "Sam" };
let n = 0;
const row = (at: string, kind: string, more: Partial<AccessRow> = {}): AccessRow =>
  ({ id: ++n, at, member_id: "a", kind, via: "app", area: null, what: null, device: null, ip: null, ok: true, ...more });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("deviceName", () => {
  it("names the device and the browser, not the versions", () => {
    expect(deviceName(IPHONE)).toBe("iPhone · Safari");
    expect(deviceName(WINDOWS)).toBe("Windows · Chrome");
    expect(deviceName("Claude-User (claude-code/1.0)")).toBe("Claude");
    expect(deviceName(null)).toBeNull();
  });
});

describe("describeAccess", () => {
  it("says who did what, and marks what deserves a second look", () => {
    const rows = [ // newest first, as the server gives them
      row("2026-12-19T13:30:00Z", "factor_off", { member_id: "s" }),
      row("2026-12-19T07:10:00Z", "signin", { device: WINDOWS, ip: "203.0.113.7" }), // 2:10 at home: night, new device
      row("2026-12-18T22:00:00Z", "tool", { via: "mcp", area: "risques", what: "risques · Ordi", device: "Claude-User" }),
      row("2026-12-18T21:00:00Z", "view", { area: "cadeaux", what: "Pour Sam" }),
      row("2026-12-18T20:00:00Z", "signin", { member_id: "s", device: WINDOWS }),
      row("2026-12-18T15:00:00Z", "signin", { device: IPHONE }),
      row("2026-12-18T14:00:00Z", "refused", { member_id: null, via: "mcp", ok: false, ip: "198.51.100.1" }),
    ];
    const lines = describeAccess(rows, (id) => names[id], tz);
    expect(lines.map((l) => [l.who, l.text, l.flags])).toEqual([
      ["Sam", "a désactivé la double authentification", ["sécurité"]],
      ["Alex", "a ouvert une session avec son mot de passe", ["nouvel appareil", "la nuit"]],
      ["Alex", "a utilisé l'outil « risques » avec Claude", []],
      ["Alex", "a ouvert les cadeaux (Pour Sam)", []],
      ["Sam", "a ouvert une session avec son mot de passe", []], // Sam's first: nothing to compare with
      ["Alex", "a ouvert une session avec son mot de passe", []],
      ["Inconnu", "a essayé une adresse de connecteur Claude inconnue, expirée ou révoquée", ["refusé"]],
    ]);
    expect(lines[1].detail).toBe("Windows · Chrome · 203.0.113.7");
    expect(lines[2].detail).toBe("adresse « Ordi » · Claude");
    expect(lines.map((l) => l.group)).toEqual(["security", "signin", "claude", "view", "signin", "signin", "claude"]);
  });
});
