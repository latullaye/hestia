// Has the swipe been made on this screen, on this device? Until then the screen explains it: a sentence, a tip in the
// sheets, and (the first times only) a row that slides a little by itself.
import { useSyncExternalStore } from "react";

export type GestureScreen = "chores" | "shop" | "pantry" | "films" | "gifts" | "notes";
const KEY = "hestia:gestures", SHOWS = 3;
type Seen = Partial<Record<GestureScreen, { done?: boolean; shown?: number }>>;
let seen: Seen = (() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Seen; } catch { return {}; } })();
const listeners = new Set<() => void>();
function save(screen: GestureScreen, patch: { done?: boolean; shown?: number }) {
  seen = { ...seen, [screen]: { ...seen[screen], ...patch } };
  try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* private browsing: for this visit only */ }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export const useLearnt = (screen: GestureScreen) => useSyncExternalStore(subscribe, () => !!seen[screen]?.done);
export const learn = (screen: GestureScreen) => { if (!seen[screen]?.done) save(screen, { done: true }); };
// True the first times the screen is opened: the row slides then
export function takeShow(screen: GestureScreen): boolean {
  const n = seen[screen]?.shown ?? 0;
  if (seen[screen]?.done || n >= SHOWS) return false;
  save(screen, { shown: n + 1 });
  return true;
}
