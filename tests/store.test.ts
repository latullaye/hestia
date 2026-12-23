// The queue of changes (src/lib/store.ts): what is changed while the server is answering must not be lost.
// The server is made up here: it answers when the test says so.
import { beforeEach, expect, test, vi } from "vitest";

type Answer = { data: any; error: any };
const net = vi.hoisted(() => ({ sent: [] as any[], answer: [] as ((a: any) => void)[], server: null as any, tables: {} as Record<string, any[]>, pages: 0 }));
// What the server does with a pull: the filters the store gives, by time then id, a page at a time
class Query {
  keep: ((r: any) => boolean)[] = []; max = Infinity;
  constructor(private rows: any[]) {}
  order() { return this; }
  limit(n: number) { this.max = n; return this; }
  gt(k: string, v: string) { this.keep.push((r) => Date.parse(r[k]) > Date.parse(v)); return this; }
  is(k: string, v: null) { this.keep.push((r) => (r[k] ?? null) === v); return this; }
  or(f: string) {
    const [, at, same, id] = f.match(/^updated_at\.gt\."(.+?)",and\(updated_at\.eq\."(.+?)",id\.gt\."(.+?)"\)$/)!;
    this.keep.push((r) => r.updated_at > at || (r.updated_at === same && r.id > id)); return this;
  }
  then(done: (a: any) => void) {
    if (++net.pages > 500) throw new Error("the pull never ends");
    const rows = this.rows.filter((r) => this.keep.every((k) => k(r))).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
    done({ data: rows.slice(0, this.max), error: null });
  }
}
vi.mock("idb-keyval", () => ({ get: async () => undefined, set: async () => {}, del: async () => {} }));
vi.mock("../src/lib/supabase", () => ({
  supabase: {
    channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {},
    from: (table: string) => ({
      upsert: (row: any) => { net.sent.push(row); return { select: () => ({ maybeSingle: () => new Promise((done) => net.answer.push(done)) }) }; },
      select: () => ({ order: () => new Query(net.tables[table] ?? []), eq: () => ({ maybeSingle: async () => ({ data: net.server, error: null }) }) }),
    }),
  },
}));

const settle = () => new Promise((r) => setTimeout(r, 0));
const answer = async (a: Answer) => { net.answer.shift()!(a); await settle(); };
async function freshStore() {
  vi.resetModules();
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", { addEventListener() {} });
  vi.stubGlobal("document", { addEventListener() {} });
  return (await import("../src/lib/store")).store;
}
beforeEach(() => { net.sent.length = 0; net.answer.length = 0; net.server = null; });

test("a row changed again while its first change is being sent: the second one is sent too", async () => {
  const store = await freshStore();
  const { id } = store.put("shopping_items", { name: "Lait", note: "1 L" });
  store.put("shopping_items", { id, note: "2 L" });
  await answer({ data: { ...net.sent[0] }, error: null });
  expect(net.sent.map((r) => r.note)).toEqual(["1 L", "2 L"]);
  expect(store.byId("shopping_items", id)?.note).toBe("2 L"); // the older answer does not come back over it
  await answer({ data: { ...net.sent[1] }, error: null });
  expect(store.byId("shopping_items", id)?.note).toBe("2 L");
  expect(store.getStatus().pending).toBe(0);
});

test("the first change refused by the server: the newer one is still sent, and stays on the screen", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const store = await freshStore();
  const { id } = store.put("shopping_items", { name: "Lait", note: "refusé" });
  store.put("shopping_items", { id, note: "2 L" });
  net.server = { id, name: "Lait", note: "avant" };
  await answer({ data: null, error: { code: "P0001", message: "refusé" } });
  expect(net.sent.map((r) => r.note)).toEqual(["refusé", "2 L"]);
  expect(store.byId("shopping_items", id)?.note).toBe("2 L");
});

test("changes of other rows keep their order, each sent once", async () => {
  const store = await freshStore();
  for (const name of ["Lait", "Pain", "Riz"]) store.put("shopping_items", { name });
  for (let k = 0; k < 3; k++) await answer({ data: { ...net.sent[k] }, error: null });
  expect(net.sent.map((r) => r.name)).toEqual(["Lait", "Pain", "Riz"]);
  expect(store.getStatus().pending).toBe(0);
});

test("more than a page of rows written the same instant (a big import): all of them come, once", async () => {
  const at = "2026-12-20T05:00:00.123456+00:00";
  net.tables = { bank_transactions: Array.from({ length: 2500 }, (_, k) => ({ id: `t-${String(k).padStart(5, "0")}`, updated_at: at, deleted_at: null })) };
  net.pages = 0;
  const store = await freshStore();
  await store.init("someone");
  expect(store.getStatus().error).toBeNull();
  expect(store.rows("bank_transactions")).toHaveLength(2500);
  await store.sync(); // the overlap reads them again: it ends too
  expect(store.rows("bank_transactions")).toHaveLength(2500);
  store.reset();
});
