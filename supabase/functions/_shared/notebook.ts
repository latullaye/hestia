// The notebook of a place the family goes back to: notes for the next time, and the inventory of what is kept there.
// Pure rules and words, shared by the screen (src/pages/Places.tsx), the reminders and the tools of Claude.
//
//   - a note is open until ticked: one not dealt with comes back at the next departure;
//   - the inventory is made before leaving the place: on the last day, or up to INVENTORY_EARLY days before. It counts as
//     made when the stay's task is done (chore_occurrences.inventory_stay_id, written by private.stay_inventory);
//   - notes and inventory are recalled a week before the next departure to the place, the day before, and on the day.
import { addDays, daysBetween, fmtDay, partsIn } from "./time.ts";

export type ItemState = "ok" | "low" | "none";
export type PlaceItemLike = { name: string; state: ItemState | null; quantity: number | null; note?: string | null; checked_at?: string | null };
export type StayLike = { place_id?: string | null; start_date: string; end_date: string; status?: string; deleted_at?: string | null };

export const INVENTORY_EARLY = 2;  // days before leaving from which the inventory can be made (private.stay_inventory says the same)
export const INVENTORY_LATE = 1;   // days after, from memory (the task's due_until)
export const RECALL_DAYS = 7;

export const STATE_LABEL: Record<ItemState, string> = { ok: "Il y en a", low: "Presque fini", none: "Plus rien" };

// "3", "3, presque fini", "plus rien", "il y en a", "pas encore compté"
export function stateText(i: PlaceItemLike): string {
  if (!i.state) return "pas encore compté";
  if (i.state === "none") return "plus rien";
  const low = i.state === "low" ? "presque fini" : "";
  return i.quantity != null ? [String(i.quantity), low].filter(Boolean).join(", ") : low || "il y en a";
}
export const toBring = (i: PlaceItemLike) => i.state === "low" || i.state === "none";

// ---------- Which stay ----------
const live = <S extends StayLike>(stays: S[], placeId: string) =>
  stays.filter((s) => s.place_id === placeId && !s.deleted_at).sort((a, b) => a.start_date.localeCompare(b.start_date));
// There now (the day of arrival and the day of departure included)
export const currentStay = <S extends StayLike>(stays: S[], placeId: string, today: string): S | undefined =>
  live(stays, placeId).find((s) => s.status !== "planned" && s.start_date <= today && today <= s.end_date);
// The next time we leave for that place, after today
export const nextStay = <S extends StayLike>(stays: S[], placeId: string, today: string): S | undefined =>
  live(stays, placeId).find((s) => s.start_date > today);

export const inventoryFrom = (s: StayLike) => (addDays(s.end_date, -INVENTORY_EARLY) < s.start_date ? s.start_date : addDays(s.end_date, -INVENTORY_EARLY));
export const inventoryOpen = (s: StayLike, today: string) => inventoryFrom(s) <= today && today <= addDays(s.end_date, INVENTORY_LATE);
// The stay whose inventory can be made today: the one we are leaving, or left yesterday
export const inventoryStay = <S extends StayLike>(stays: S[], placeId: string, today: string): S | undefined =>
  live(stays, placeId).find((s) => s.status !== "planned" && inventoryOpen(s, today));
// Looked at for this stay's inventory, or only known from an earlier one
export const checkedFor = (i: PlaceItemLike, s: StayLike, tz: string) => !!i.checked_at && partsIn(Date.parse(i.checked_at), tz).day >= inventoryFrom(s);

// During a stay: the notes written before it (or on the day we left) are for this time, the others for the next
export const forThisTime = (createdAt: string | undefined, s: StayLike, tz: string) =>
  !!createdAt && partsIn(Date.parse(createdAt), tz).day <= s.start_date;

export const lastCheck = (items: PlaceItemLike[]) => items.map((i) => i.checked_at).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;

// ---------- The reminder ----------
// The recall due this many days before leaving. The week's one goes out on the first morning within seven days, so that
// a stay decided four days ahead is recalled too.
export type Recall = "week" | "eve" | "day";
export const recallFor = (daysLeft: number): Recall | null =>
  daysLeft === 0 ? "day" : daysLeft === 1 ? "eve" : daysLeft > 1 && daysLeft <= RECALL_DAYS ? "week" : null;

export const recallTitle = (place: string, daysLeft: number, planned = false) =>
  `${place} ${daysLeft === 0 ? "aujourd'hui" : daysLeft === 1 ? "demain" : daysLeft === 7 ? "dans une semaine" : `dans ${daysLeft} jours`}${planned ? " (à confirmer)" : ""}`;

const some = (xs: string[], max: number) => (xs.length > max ? `${xs.slice(0, max).join(", ")} et ${xs.length - max} de plus` : xs.join(", "));
const short = (s: string) => (s.length > 90 ? `${s.slice(0, 88).trim()}…` : s);

// What the notification says; null when the notebook has nothing to say
export function recallBody(notes: { body: string }[], items: PlaceItemLike[], tz: string): string | null {
  const counted = items.filter((i) => i.state), bring = counted.filter(toBring), there = counted.filter((i) => !toBring(i));
  const lines: string[] = [];
  if (notes.length) lines.push(`Notes : ${some(notes.map((n) => short(n.body)), 4)}`);
  if (bring.length) lines.push(`À apporter : ${some(bring.map((i) => `${i.name} (${stateText(i)})`), 8)}`);
  if (there.length) lines.push(`Sur place : ${some(there.map((i) => (i.quantity != null ? `${i.name} (${i.quantity})` : i.name)), 8)}`);
  const at = lastCheck(counted);
  if (at) lines.push(`Inventaire du ${fmtDay(partsIn(Date.parse(at), tz).day)}`);
  return lines.length ? lines.join("\n") : null;
}

export { daysBetween };
