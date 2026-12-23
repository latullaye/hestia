// The queue of changes (src/lib/store.ts): what is changed while the server is answering must not be lost.
// The server is made up here: it answers when the test says so.
import { beforeEach, expect, test, vi } from "vitest";

type Answer = { data: any; error: any };
const net = vi.hoisted(() => ({ sent: [] as any[], answer: [] as ((a: any) => void)[], server: null as any }));
vi.mock("idb-keyval", () => ({ get: async () => undefined, set: async () => {}, del: async () => {} }));
vi.mock("../src/lib/supabase", () => ({
  supabase: {
    from: () => ({
      upsert: (row: any) => { net.sent.push(row); return { select: () => ({ maybeSingle: () => new Promise((done) => net.answer.push(done)) }) }; },
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: net.server, error: null }) }) }),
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
