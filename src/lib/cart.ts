// The shopping cart: what was ticked on this trip to the store, on every phone. It empties by itself 3 hours after the
// last item put in it, not item by item (a long trip would see its first items leave). Nothing is written then: items
// put in the cart are followed back from now, as long as no gap is longer than 3 hours.
import type { ShoppingItem } from "./types";

export const CART_MS = 3 * 3_600_000;

export function cartOf(items: ShoppingItem[], now: number): ShoppingItem[] {
  const out: ShoppingItem[] = [];
  let last = now;
  for (const i of items.filter((x) => !x.needed && x.cart_at).sort((a, b) => Date.parse(b.cart_at!) - Date.parse(a.cart_at!))) {
    const at = Date.parse(i.cart_at!);
    if (last - at >= CART_MS) break;
    out.push(i); last = at;
  }
  return out;
}
