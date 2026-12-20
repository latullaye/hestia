// The TAL's deadlines, from a case's documents (a fictional case).
import { describe, expect, it } from "vitest";
import { type TalCase, type TalDocument, type TalParty, type TalReminder, caseDeadlines, deadlinesIcs, openDeadlines, stateOf } from "../supabase/functions/_shared/tal.ts";

const c: TalCase = { id: "c1", building_id: "b", unit_id: "u1", case_number: null, fixation_year: 2026, kind: "fixation", status: "en_cours", hearing_on: null, tal_url: null, note: null };
const party = (id: string, role: TalParty["role"], name: string): TalParty => ({ id, case_id: "c1", role, name, tenant_id: null, contact: null });
const parties = [party("p0", "demandeur", "Alex"), party("p1", "defendeur", "Camille"), party("p2", "defendeur", "Noé")];
let n = 0;
const doc = (category: string, transmitted_on: string | null, party_id: string | null = null): TalDocument =>
  ({ id: `d${++n}`, case_id: "c1", category, direction: "envoye", party_id, title: category, doc_date: null, signatory: null, signed: "na", signed_on: null,
    tal_status: transmitted_on ? "transmis" : "na", transmitted_on, tal_url: null, document_url: null, note: null });

describe("TAL deadlines", () => {
  it("follow from the application: the RN form in 90 days, each defendant served in 45", () => {
    const d = caseDeadlines(c, parties, [doc("demande", "2026-02-01"), doc("preuve_notif_demande", "2026-02-20", "p1")], [], "2026-03-10");
    expect(d.map((x) => [x.rule, x.due, x.state, x.party_id])).toEqual([
      ["D2", "2026-03-18", "fait", "p1"], ["D2", "2026-03-18", "urgent", "p2"], ["D1", "2026-05-02", "a_faire", null]]);
  });
  it("then from the RN form and an amendment; a document not sent to the TAL starts nothing", () => {
    const docs = [doc("demande", "2026-01-05"), doc("form_rn", "2026-03-01"), doc("amendement", null), doc("preuve_notif_rn", "2026-03-10", "p2")];
    const d = caseDeadlines(c, parties, docs, [], "2026-05-01");
    expect(d.filter((x) => x.rule === "D1")[0].state).toBe("fait");
    expect(d.filter((x) => x.rule === "D3").map((x) => [x.party_id, x.state])).toEqual([["p1", "en_retard"], ["p2", "fait"]]);
    expect(d.some((x) => x.rule === "D4")).toBe(false);
  });
  it("bring the hearing and the reminders along; closed cases drop out of what is open", () => {
    const r: TalReminder = { id: "r1", case_id: "c1", due_on: "2026-06-01", description: "Appeler", done_on: null, note: null };
    const d = openDeadlines([{ ...c, hearing_on: "2026-07-01" }], parties, [], [r], "2026-05-20");
    expect(d.map((x) => [x.rule, x.state])).toEqual([["rappel", "urgent"], ["audience", "a_faire"]]);
    expect(openDeadlines([{ ...c, status: "regle" }], parties, [], [r], "2026-05-20")).toEqual([]);
  });
  it("say urgent within 21 days", () => {
    expect([stateOf(false, "2026-01-22", "2026-01-01"), stateOf(false, "2026-01-23", "2026-01-01"), stateOf(false, "2025-12-31", "2026-01-01")]).toEqual(["urgent", "a_faire", "en_retard"]);
  });
  it("go to a calendar file with four reminders each", () => {
    const f = deadlinesIcs([{ uid: "x", title: "TAL 101, RN; à faire", due: "2026-03-18" }]);
    expect(f).toContain("DTSTART;VALUE=DATE:20260318");
    expect(f).toContain("SUMMARY:TAL 101\\, RN\\; à faire");
    expect(f.match(/BEGIN:VALARM/g)).toHaveLength(4);
  });
});
