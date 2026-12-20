// The cases before the Tribunal administratif du logement (TAL): their documents and the deadlines that follow from
// them. Pure: the app, Claude's tools, the tests. Nothing here is stored: a deadline is met when its document was sent
// to the TAL (`transmitted_on`), for each party it concerns.
import { addDays } from "./time.ts";

export const URGENT_DAYS = 21;

export const TAL_CATEGORIES = {
  demande: "Demande de fixation (R1)",
  form_rn: "Formulaire RN (R2)",
  dossier_audience: "Dossier d'audience (R3)",
  amendement: "Amendement (R4)",
  preuve_notif_demande: "Preuve de notification de la demande",
  preuve_notif_rn: "Preuve de notification du formulaire RN",
  preuve_notif_amendement: "Preuve de notification de l'amendement",
  avis: "Avis (modification, augmentation…)",
  recu_tal: "Reçu ou accusé du TAL",
  courriel: "Courriel du TAL",
  autre: "Autre",
} as const;
export type TalCategory = keyof typeof TAL_CATEGORIES;
export const talCategory = (key: string) => (TAL_CATEGORIES as Record<string, string>)[key] ?? key;

export type TalCase = { id: string; building_id: string; unit_id: string; case_number: string | null; fixation_year: number;
  kind: "fixation" | "non_paiement" | "reprise" | "autre"; status: "en_cours" | "regle" | "decide" | "abandonne"; hearing_on: string | null;
  tal_url: string | null; note: string | null; deleted_at?: string | null };
export type TalParty = { id: string; case_id: string; role: "demandeur" | "defendeur"; name: string; tenant_id: string | null; contact: string | null; deleted_at?: string | null };
export type TalDocument = { id: string; case_id: string; category: string; direction: "envoye" | "recu"; party_id: string | null; title: string;
  doc_date: string | null; signatory: string | null; signed: "na" | "signe" | "non"; signed_on: string | null; tal_status: "na" | "transmis" | "accepte" | "rejete";
  transmitted_on: string | null; tal_url: string | null; document_url: string | null; note: string | null; deleted_at?: string | null };
export type TalReminder = { id: string; case_id: string; due_on: string; description: string; done_on: string | null; note: string | null; deleted_at?: string | null };

export type DeadlineState = "fait" | "a_faire" | "urgent" | "en_retard";
export type Deadline = { case_id: string; rule: "D1" | "D2" | "D3" | "D4" | "rappel" | "audience"; label: string; party_id: string | null;
  due: string; state: DeadlineState; reminder_id?: string };

const live = <T extends { deleted_at?: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);
export function stateOf(done: boolean, due: string, today: string): DeadlineState {
  if (done) return "fait";
  if (due < today) return "en_retard";
  return due <= addDays(today, URGENT_DAYS) ? "urgent" : "a_faire";
}

// A case's deadlines (the same rules as Brique):
//   D1  the RN form goes to the TAL within 90 days of the application;
//   D2  the proof the application was served on each defendant, within 45 days of it;
//   D3  the same for the RN form, within 45 days of it; D4 for an amendment.
// A rule starts from the first document of its kind sent to the TAL. The hearing and the reminders written by hand
// come along, so that one list says what is next.
export function caseDeadlines(c: TalCase, parties: TalParty[], documents: TalDocument[], reminders: TalReminder[], today: string): Deadline[] {
  const docs = live(documents).filter((d) => d.case_id === c.id), defendants = live(parties).filter((p) => p.case_id === c.id && p.role === "defendeur");
  const first = (cat: string) => docs.filter((d) => d.category === cat && d.transmitted_on).map((d) => d.transmitted_on!).sort()[0] ?? null;
  const served = (cat: string, party: string) => docs.some((d) => d.category === cat && d.party_id === party && !!d.transmitted_on);
  const out: Deadline[] = [];
  const push = (rule: Deadline["rule"], label: string, party_id: string | null, due: string, done: boolean) =>
    out.push({ case_id: c.id, rule, label, party_id, due, state: stateOf(done, due, today) });
  const application = first("demande"), rn = first("form_rn"), amendment = first("amendement");
  if (application) {
    push("D1", "Transmettre le formulaire RN au TAL", null, addDays(application, 90), !!rn);
    for (const p of defendants) push("D2", `Preuve de notification de la demande : ${p.name}`, p.id, addDays(application, 45), served("preuve_notif_demande", p.id));
  }
  if (rn) for (const p of defendants) push("D3", `Preuve de notification du formulaire RN : ${p.name}`, p.id, addDays(rn, 45), served("preuve_notif_rn", p.id));
  if (amendment) for (const p of defendants) push("D4", `Preuve de notification de l'amendement : ${p.name}`, p.id, addDays(amendment, 45), served("preuve_notif_amendement", p.id));
  if (c.hearing_on) push("audience", "Audience", null, c.hearing_on, c.hearing_on < today || c.status !== "en_cours");
  for (const r of live(reminders).filter((r) => r.case_id === c.id))
    out.push({ case_id: c.id, rule: "rappel", label: r.description, party_id: null, due: r.due_on, reminder_id: r.id, state: stateOf(!!r.done_on, r.due_on, today) });
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

// What is still to do across the open cases, the most pressing first
export function openDeadlines(cases: TalCase[], parties: TalParty[], documents: TalDocument[], reminders: TalReminder[], today: string): Deadline[] {
  return live(cases).filter((c) => c.status === "en_cours").flatMap((c) => caseDeadlines(c, parties, documents, reminders, today)).filter((d) => d.state !== "fait")
    .sort((a, b) => a.due.localeCompare(b.due));
}

// A calendar file for the deadlines, kept on the device (nothing goes to the family's shared calendar, which the
// kiosk shows): each an all-day event with reminders 21, 14, 10 and 5 days before
const REMINDER_DAYS = [21, 14, 10, 5];
const ics = (s: string) => s.replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
export function deadlinesIcs(items: { uid: string; title: string; due: string }[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hestia//TAL//FR", "CALSCALE:GREGORIAN"];
  for (const it of items) {
    const day = it.due.replace(/-/g, ""), next = addDays(it.due, 1).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${it.uid}@hestia`, `DTSTAMP:${day}T000000Z`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`, `SUMMARY:${ics(it.title)}`);
    for (const d of REMINDER_DAYS) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:-P${d}D`, `DESCRIPTION:${ics(it.title)}`, "END:VALARM");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
