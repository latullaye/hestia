// The notifications of the notebooks (_shared/notebook.ts), worked out each morning by functions/notify. Apart from the
// sending, so that the tests run it against the test database.
import type { Db } from "./db.ts";
import { daysBetween, recallBody, recallFor, recallTitle } from "./notebook.ts";
import { addDays } from "./time.ts";

export type Notice = { key: string; member_id: string; title: string; body: string; url: string; data: Record<string, string> };

export async function notebookNotices(db: Db, today: string, tz: string, adults: { id: string }[]): Promise<Notice[]> {
  const out: Notice[] = [];
  // The day we leave the place: its inventory, if it is not made yet
  const tasks = await db.all(`select o.id, o.assignee_ids, s.id as stay_id, p.id as place_id, p.name
    from public.chore_occurrences o join public.stays s on s.id = o.inventory_stay_id join public.places p on p.id = s.place_id
    where o.deleted_at is null and o.status = 'todo' and s.deleted_at is null and p.deleted_at is null and s.end_date = $1::date`, [today]);
  for (const t of tasks) {
    for (const m of adults.filter((a) => !t.assignee_ids.length || t.assignee_ids.includes(a.id))) {
      out.push({ key: `inventory:${t.stay_id}:${today}:${m.id}`, member_id: m.id, title: `Départ aujourd'hui · ${t.name}`,
        body: "Fais l'inventaire avant de partir : ce qui reste, ce qu'il faudra apporter. Tu peux le dicter.", url: `#/lieux/${t.place_id}`, data: { stay_id: t.stay_id } });
    }
  }
  // The next departure to a place: what was written down, and what the last inventory said
  const stays = await db.all(`select s.id, s.start_date, s.status, s.member_ids, p.id as place_id, p.name
    from public.stays s join public.places p on p.id = s.place_id
    where s.deleted_at is null and p.deleted_at is null and s.start_date between $1::date and $2::date order by s.start_date`, [today, addDays(today, 7)]);
  for (const s of stays) {
    const left = daysBetween(today, s.start_date), recall = recallFor(left);
    if (!recall) continue;
    const notes = await db.all(`select body from public.place_notes where place_id = $1::uuid and deleted_at is null and done_at is null order by created_at`, [s.place_id]);
    const items = await db.all(`select name, state, quantity, checked_at from public.place_items where place_id = $1::uuid and deleted_at is null order by sort_order, name`, [s.place_id]);
    const body = recallBody(notes as { body: string }[], items as Parameters<typeof recallBody>[1], tz);
    if (!body) continue;
    for (const m of adults.filter((a) => !s.member_ids.length || s.member_ids.includes(a.id))) {
      out.push({ key: `recall:${recall}:${s.id}:${s.start_date}:${m.id}`, member_id: m.id, title: recallTitle(s.name, left, s.status === "planned"), body,
        url: `#/lieux/${s.place_id}`, data: { stay_id: s.id } });
    }
  }
  return out;
}
