// The documents copied to Google Drive, against a fake Drive and the throwaway database (npm run test:tools). Everything is fictional.
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Db, config, makeDb } from "../supabase/functions/_shared/db.ts";
import { type ReadFile, copyMissing, driveClient, lastError, placeOf, storageReader } from "../supabase/functions/_shared/drive.ts";
import { consentUrl } from "../supabase/functions/_shared/google-oauth.ts";

const sql = postgres({ host: process.env.HESTIA_TEST_PG_HOST, port: Number(process.env.HESTIA_TEST_PG_PORT), database: "hestia", username: "postgres", prepare: false, onnotice: () => {} });
const db: Db = makeDb(sql);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const FOLDER = "application/vnd.google-apps.folder";
type F = { id: string; name: string; mimeType: string; parents: string[]; sha256Checksum?: string; trashed: boolean };

function fakeDrive() {
  const files = new Map<string, F>(), pending = new Map<string, any>();
  let n = 0;
  const add = (name: string, parent: string | null, content?: string) => {
    const f: F = { id: `id-${String(++n).padStart(10, "0")}`, name, mimeType: content === undefined ? FOLDER : "application/pdf", parents: parent ? [parent] : [], trashed: false, ...(content === undefined ? {} : { sha256Checksum: sha(content) }) };
    files.set(f.id, f);
    return f.id;
  };
  const reply = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const opts = { damage: false };
  const fetcher = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input)), method = init.method ?? "GET";
    if (u.host === "send.test") {
      const meta = pending.get(u.pathname), text = await (init.body as Blob).text();
      const id = add(meta.name, meta.parents[0], opts.damage ? `${text}!` : text);
      return reply(files.get(id));
    }
    if (u.pathname.startsWith("/upload/")) { const p = `/${++n}`; pending.set(p, JSON.parse(String(init.body))); return reply({}, 200, { location: `https://send.test${p}` }); }
    const id = u.pathname.split("/files/")[1];
    if (id && method === "PATCH") { Object.assign(files.get(id)!, JSON.parse(String(init.body))); return reply({}); }
    if (id) return files.has(id) ? reply(files.get(id)) : reply({ error: { message: "File not found" } }, 404);
    if (method === "POST") { const m = JSON.parse(String(init.body)); return reply({ id: add(m.name, m.parents[0]) }); }
    const q = u.searchParams.get("q")!, live = [...files.values()].filter((f) => !f.trashed);
    const parent = /^'([^']+)' in parents/.exec(q)?.[1], names = [...q.matchAll(/name = '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));
    return reply({ files: live.filter((f) => (parent ? f.parents.includes(parent) : names.includes(f.name)) && (!q.includes("mimeType") || f.mimeType === FOLDER)) });
  }) as typeof fetch;
  const path = (id: string): string => { const f = files.get(id)!; return f.parents[0] ? `${path(f.parents[0])}/${f.name}` : f.name; };
  return { files, add, path, opts, client: driveClient({ clientId: "c", clientSecret: "s" }, "r", fetcher) };
}
// Google's token, answered here
beforeAll(() => { vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "t" }))); });

const contents = new Map<string, string>();
const read: ReadFile = async (path) => {
  const text = contents.get(path);
  if (text === undefined) throw new Error("le fichier n'a pas pu être lu dans Hestia (404)");
  return new TextEncoder().encode(text);
};
let building: string, g: ReturnType<typeof fakeDrive>, root: string, base: Record<string, string>;
const document = async (kind: string, title: string, extra: Record<string, unknown> = {}, content = title) => {
  const row = { id: randomUUID(), building_id: building, kind, title, file_name: `${title}.pdf`, size: content.length, sha256: sha(content), storage_path: `${building}/${sha(content)}`, uploaded_at: new Date().toISOString(), ...extra };
  contents.set(row.storage_path, content);
  await sql`insert into public.documents ${sql(row as any)}`;
  return row.id;
};
const where = async (id: string) => { const d = (await db.one(`select * from public.documents where id = $1::uuid`, [id]))!; return d.drive_file_id && { path: g.path(d.drive_file_id), folder: d.drive_folder_id, via: d.updated_via }; };

beforeEach(async () => {
  await sql`update public.documents set deleted_at = now() where drive_file_id is null and deleted_at is null`; // those of the other tests
  g = fakeDrive();
  root = g.add("Immeuble", null);
  base = { releve: g.add("États", root), facture: g.add("Factures", root), tal: g.add("Loyers", root), bail: g.add("Baux", root) };
  [{ id: building }] = await sql`insert into public.buildings (name, drive_folders) values (${`Drive ${randomUUID()}`}, ${sql.json(base)}) returning id`;
});
afterAll(() => sql.end());
const run = () => copyMissing(db, g.client, read);
const supplier = async (name: string) => (await sql`insert into public.suppliers (building_id, name) values (${building}, ${name}) returning id`)[0].id as string;
const bill = async (supplier_id: string, issued_on: string, number: string | null = null) =>
  (await sql`insert into public.bills (building_id, supplier_id, issued_on, number) values (${building}, ${supplier_id}, ${issued_on}, ${number}) returning id`)[0].id as string;
const unit = async (code: string) => (await sql`insert into public.building_units (building_id, code) values (${building}, ${code}) returning id`)[0].id as string;
const talPaper = async (case_id: string, title: string) => (await sql`insert into public.tal_documents (case_id, category, title) values (${case_id}, 'demande', ${title}) returning id`)[0].id as string;
const talCase = async (unit_id: string, year: number) => (await sql`insert into public.tal_cases (building_id, unit_id, fixation_year) values (${building}, ${unit_id}, ${year}) returning id`)[0].id as string;

describe("copies to Google Drive", () => {
  it("files a statement under its year, and says it is the server's work", async () => {
    const a = await document("releve", "Relevé juin", { period_start: "2026-06-01", period_end: "2026-06-30" });
    const b = await document("releve", "Relevé juillet", { period_start: "2026-07-01", period_end: "2026-07-31" });
    expect(await run()).toEqual({ copied: 2, found: 0, failed: 0 });
    expect(await where(a)).toMatchObject({ path: "Immeuble/États/2026/2026-06_État de compte.pdf", via: "system" });
    expect((await where(a)).folder).toBe((await where(b)).folder); // one folder 2026, not two
    expect(await run()).toEqual({ copied: 0, found: 0, failed: 0 });
  });
  it("uses the supplier's folder that is there, whatever its case, and makes the one that is not", async () => {
    const y = g.add("2026", base.facture);
    g.add("LÉO PLOMBERIE", y);
    const a = await document("facture", "F1", { bill_id: await bill(await supplier("Leo Plomberie"), "2026-02-03", "12/A") });
    const b = await document("facture", "F2", { bill_id: await bill(await supplier("Toiture Sam"), "2026-02-04") });
    await run();
    expect((await where(a)).path).toBe("Immeuble/Factures/2026/LÉO PLOMBERIE/2026-02-03_Leo Plomberie_Facture 12-A.pdf");
    expect((await where(b)).path).toBe("Immeuble/Factures/2026/Toiture Sam/2026-02-04_Toiture Sam_Facture.pdf");
  });
  it("goes next to the supplier's other bills of the year", async () => {
    const s = await supplier("Alex Peinture inc."), odd = g.add("PEINTURE", g.add("2026", base.facture));
    await document("facture", "Déjà", { bill_id: await bill(s, "2026-01-01"), drive_file_id: "deja-0000001", drive_folder_id: odd });
    const a = await document("facture", "Suite", { bill_id: await bill(s, "2026-03-01") });
    const b = await document("facture", "Autre année", { bill_id: await bill(s, "2027-03-01") });
    await run();
    expect((await where(a)).folder).toBe(odd);
    expect((await where(b)).path).toContain("Factures/2027/Alex Peinture inc./");
  });
  it("files the TAL's papers with their case, or beside the other cases of the year", async () => {
    const cases = g.add("Dossiers de l'an", g.add("Archives", root)), uA = g.add("A_Alex", cases), uB = g.add("B_Sam", cases);
    const caseA = await talCase(await unit("A"), 2026), caseB = await talCase(await unit("B"), 2026), caseC = await talCase(await unit("C"), 2030);
    await document("tal", "Demande", { tal_document_id: await talPaper(caseA, "Demande"), drive_file_id: "deja-0000002", drive_folder_id: uA });
    const a = await document("tal", "Preuve A", { tal_document_id: await talPaper(caseA, "p") });
    const b = await document("tal", "Preuve B", { tal_document_id: await talPaper(caseB, "p"), doc_date: "2026-05-01" });
    const c = await document("tal", "Preuve C", { tal_document_id: await talPaper(caseC, "p") });
    await run();
    expect((await where(a)).folder).toBe(uA);
    expect(await where(b)).toMatchObject({ folder: uB, path: "Immeuble/Archives/Dossiers de l'an/B_Sam/2026-05-01_Preuve B.pdf" });
    expect((await where(c)).path).toBe("Immeuble/Loyers/Dossiers TAL 2030/C/Preuve C.pdf");
  });
  it("links a file already filed there instead of sending it again, but not a copy left elsewhere", async () => {
    const filed = g.add("L'original.pdf", g.add("Divers", base.facture), "même contenu");
    const a = await document("facture", "Déposée à la main", { file_name: "L'original.pdf" }, "même contenu");
    g.add("ailleurs.pdf", g.add("Téléchargements", null), "contenu ailleurs");
    const b = await document("facture", "Ailleurs", { file_name: "ailleurs.pdf", doc_date: "2026-01-02" }, "contenu ailleurs");
    expect(await run()).toMatchObject({ copied: 1, found: 1 });
    expect((await db.one(`select drive_file_id as f from public.documents where id = $1::uuid`, [a]))!.f).toBe(filed);
    expect((await where(b)).path).toBe("Immeuble/Factures/2026/2026-01-02_Ailleurs.pdf");
  });
  it("says what failed, copies the rest, and tries again the next time", async () => {
    await document("autre", "Sans dossier");
    const gone = await document("releve", "Illisible");
    contents.delete(`${building}/${sha("Illisible")}`);
    const fine = await document("releve", "Bonne", { period_start: "2026-01-01" });
    expect(await run()).toEqual({ copied: 1, found: 0, failed: 2 });
    expect(await lastError(db)).toBe("« Sans dossier » : aucun dossier Drive n'est choisi pour « Autre »");
    expect(await where(fine)).toBeTruthy();
    contents.set(`${building}/${sha("Illisible")}`, "Illisible");
    await sql`update public.documents set deleted_at = now() where title = 'Sans dossier'`;
    expect(await run()).toMatchObject({ copied: 1, failed: 0 });
    expect(await where(gone)).toBeTruthy();
    expect(await lastError(db)).toBeNull();
  });
  it("does not link a copy that arrived damaged, and takes it back", async () => {
    g.opts.damage = true;
    const a = await document("releve", "Abîmée");
    expect(await run()).toMatchObject({ failed: 1 });
    expect(await where(a)).toBeNull();
    expect([...g.files.values()].filter((f) => f.sha256Checksum && !f.trashed)).toEqual([]);
  });
  it("one run at a time, and a run that was cut does not block for long", async () => {
    const a = await document("releve", "Seule");
    await sql`insert into private.config (key, value) values ('drive_lock', 'autre') on conflict (key) do update set value = 'autre', updated_at = now()`;
    expect(await run()).toMatchObject({ busy: true, copied: 0 });
    expect(await where(a)).toBeNull();
    await sql`update private.config set updated_at = now() - interval '6 minutes' where key = 'drive_lock'`;
    expect(await run()).toMatchObject({ copied: 1 });
    expect(await config(db, "drive_lock")).toBe("");
  });
});

describe("names, access and keys", () => {
  it("a name holds nothing a disk refuses", () => {
    expect(placeOf({ kind: "autre", title: 'Plan : "A/B"', file_name: "x.PDF", mime: "application/pdf", doc_date: "2026-01-01" } as any).name).toBe("2026-01-01_Plan - -A-B-.pdf");
  });
  it("asks for this access only", () => {
    const u = new URL(consentUrl({ clientId: "c", clientSecret: "s" }, "https://x.test/cb", "st", ["scope-a"]));
    expect(u.searchParams.get("scope")).toBe("scope-a");
    expect(u.searchParams.has("include_granted_scopes")).toBe(false);
  });
  it("reads a file with either kind of key", async () => {
    const seen: Record<string, string>[] = [];
    const f = (async (_: unknown, i: RequestInit) => { seen.push(i.headers as Record<string, string>); return new Response("ok"); }) as typeof fetch;
    await storageReader((n) => ({ SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "old" })[n], f)("a/b");
    await storageReader((n) => ({ SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "old", SUPABASE_SECRET_KEYS: '{"default":"sb_new"}' })[n], f)("a/b");
    expect(seen).toEqual([{ apikey: "old", Authorization: "Bearer old" }, { apikey: "sb_new" }]);
  });
});
