// « Annuler », shown with what was just done. Only what that change touched is put back: a change made meanwhile
// elsewhere (another phone, another field) stays.
import { toast, type ToastAction } from "../components/ui";
import { store } from "./store";
import type { TableName, Tables } from "./types";

const AUTHOR = ["updated_at", "updated_by", "updated_via"];
type Change = { table: TableName; before: object; after: object };
export const changed = <T extends TableName>(table: T, before: Tables[T], after: Tables[T]): Change => ({ table, before, after });

export function revert({ table, before, after }: Change) {
  const b = before as Record<string, unknown>, a = after as Record<string, unknown>;
  const patch: Record<string, unknown> = { id: b.id };
  for (const k of Object.keys(a)) if (!AUTHOR.includes(k) && a[k] !== b[k]) patch[k] = b[k] ?? null;
  store.put(table, patch as never);
}
export const toastUndo = (text: string, changes: Change[], more: ToastAction[] = []) =>
  toast(text, [...more, { label: "Annuler", run: () => changes.forEach(revert) }]);
