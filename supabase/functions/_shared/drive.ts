// The building's documents, copied to the owner's Google Drive as they arrive: each one goes to the folder where a person
// would have put it, and its row then says where it is (documents.drive_file_id, drive_folder_id).
//
// Where: the family chooses one folder per kind of document (buildings.drive_folders, Immeuble › Configuration › Pièces);
// under it, a statement goes to its year, a bill to its year then its supplier, the TAL's papers and the leases to their
// unit. A folder that is there already is used, whatever its case or accents; and the documents already in Drive show the
// way: the next paper of a case goes next to the others.
// Never twice: before sending, the same content is looked for (Drive gives the sha256 of each file). Nothing of the
// family's is ever changed, moved or deleted in Drive: this only reads, makes folders and adds files.
// Access: the owner's consent for the whole Drive ("drive"), the only one that reaches folders Hestia did not make.
import { type Db, type Row, config, setConfig } from "./db.ts";
import { BUCKET, type DocumentKind, KINDS } from "./documents.ts";
import { type OAuthClient, accessToken } from "./google-oauth.ts";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const API = "https://www.googleapis.com/drive/v3/files", UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const ID = /^[A-Za-z0-9_-]{10,200}$/;

type DriveFile = { id: string; name: string; mimeType: string; parents?: string[]; sha256Checksum?: string; trashed?: boolean };
const FIELDS = "id,name,mimeType,parents,sha256Checksum,trashed";
const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
// Two names are the same folder when they read the same: "LE FORGERON", "Le Forgeron"
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// What a name may hold, for Drive on a computer too
export const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 150);

export function driveClient(client: OAuthClient, refreshToken: string, fetcher: typeof fetch = fetch) {
  const bearer = accessToken(client, refreshToken);
  const call = async (url: string, init: RequestInit = {}) => {
    const r = await fetcher(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await bearer()}` } });
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      throw Object.assign(new Error(`Google Drive (${r.status}) : ${data.error?.message || "refusé"}`), { status: r.status });
    }
    return r;
  };
  const list = async (q: string): Promise<DriveFile[]> => {
    const out: DriveFile[] = [];
    let page = "";
    do {
      const p = new URLSearchParams({ q: `${q} and trashed = false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: "1000", ...(page ? { pageToken: page } : {}) });
      const data = await (await call(`${API}?${p}`)).json();
      out.push(...(data.files || []));
      page = data.nextPageToken || "";
    } while (page);
    return out;
  };
  return {
    list,
    // null: gone, in the trash, or not visible to this account
    async get(id: string): Promise<DriveFile | null> {
      try {
        const f = await (await call(`${API}/${id}?fields=${FIELDS}`)).json() as DriveFile;
        return f.trashed ? null : f;
      } catch (e) {
        if ((e as { status?: number }).status === 404) return null;
        throw e;
      }
    },
    folders: (parent: string) => list(`${quote(parent)} in parents and mimeType = '${FOLDER}'`),
    async makeFolder(parent: string, name: string): Promise<string> {
      return (await (await call(`${API}?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })).json()).id;
    },
    // For a file this client has just sent, and that arrived damaged
    trash: (id: string) => call(`${API}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) }),
    // Resumable: the only way for a file over 5 Mo
    async upload(parent: string, name: string, mime: string, bytes: Uint8Array): Promise<DriveFile> {
      const r = await call(`${UPLOAD}?uploadType=resumable&fields=${FIELDS}`, { method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(bytes.length) },
        body: JSON.stringify({ name, mimeType: mime, parents: [parent] }) });
      await r.body?.cancel();
      const to = r.headers.get("location");
      if (!to) throw new Error("Google Drive : pas d'adresse d'envoi");
      return await (await call(to, { method: "PUT", headers: { "Content-Type": mime }, body: new Blob([bytes as BlobPart]) })).json();
    },
  };
}
export type DriveClient = ReturnType<typeof driveClient>;

// ---------- Where a document goes, and its name ----------
// A step down from a folder: its name if it must be made, and how one that is there already is recognised
export type Step = { name: string; is: (folder: string) => boolean };
const named = (name: string): Step => ({ name: clean(name), is: (f) => fold(f) === fold(name) });
// A unit's folder starts with its code ("A", "A_Alex")
const unitStep = (code: string): Step => ({ name: clean(code), is: (f) => fold(f) === fold(code) || fold(f).startsWith(`${fold(code)} `) });

type DocRow = Row & { kind: DocumentKind; title: string; file_name: string; mime: string };
export function placeOf(d: DocRow): { steps: Step[]; name: string } {
  const ext = /\.[a-z0-9]{1,5}$/i.exec(d.file_name)?.[0]?.toLowerCase() ?? (d.mime === "application/pdf" ? ".pdf" : "");
  const date: string | null = d.issued_on ?? d.doc_date ?? d.period_end ?? null, year = (d.period_start ?? date)?.slice(0, 4);
  const plain = `${date ? `${date}_` : ""}${clean(d.title)}${ext}`;
  if (d.kind === "releve") {
    return { steps: year ? [named(year)] : [], name: d.period_start ? `${d.period_start.slice(0, 7)}_État de compte${ext}` : plain };
  }
  if (d.kind === "facture") {
    return { steps: [...(year ? [named(year)] : []), ...(d.supplier ? [named(d.supplier)] : [])],
      name: d.supplier ? `${date}_${clean(d.supplier)}_Facture${d.number ? ` ${clean(d.number)}` : ""}${ext}` : plain };
  }
  if (d.kind === "tal") return { steps: [...(d.case_year ? [named(`Dossiers TAL ${d.case_year}`)] : []), ...(d.unit ? [unitStep(d.unit)] : [])], name: plain };
  if (d.kind === "bail") return { steps: d.unit ? [unitStep(d.unit)] : [], name: plain };
  return { steps: [], name: plain };
}

async function walk(drive: DriveClient, base: string, steps: Step[]): Promise<string> {
  let at = base;
  for (const s of steps) at = (await drive.folders(at)).find((f) => s.is(f.name))?.id ?? await drive.makeFolder(at, s.name);
  return at;
}

const DOCUMENTS = `
  select d.*, b.drive_folders, bi.supplier_id, bi.issued_on, bi.number, s.name as supplier,
         c.id as case_id, c.fixation_year as case_year, coalesce(cu.id, lu.id) as unit_id, coalesce(cu.code, lu.code) as unit
  from public.documents d
  join public.buildings b on b.id = d.building_id
  left join public.bills bi on bi.id = d.bill_id left join public.suppliers s on s.id = bi.supplier_id
  left join public.tal_documents t on t.id = d.tal_document_id left join public.tal_cases c on c.id = t.case_id
  left join public.building_units cu on cu.id = c.unit_id
  left join public.leases l on l.id = d.lease_id left join public.building_units lu on lu.id = l.unit_id`;

// The folders of like documents already in Drive, the nearest first: same supplier and year, same case, same unit's leases
async function neighbours(db: Db, d: DocRow): Promise<string[]> {
  const like = d.kind === "facture" && d.supplier_id ? [`x.supplier_id = $3::uuid and left(x.issued_on::text, 4) = $4`, d.supplier_id, d.issued_on.slice(0, 4)]
    : d.kind === "tal" && d.case_id ? [`x.case_id = $3::uuid`, d.case_id]
    : d.kind === "bail" && d.unit_id ? [`x.unit_id = $3::uuid`, d.unit_id] : null;
  if (!like) return [];
  const rows = await db.all(`select x.drive_folder_id as id from (${DOCUMENTS}) x
    where x.building_id = $1::uuid and x.kind = $2 and x.deleted_at is null and x.drive_folder_id is not null and ${like[0]}
    group by x.drive_folder_id order by count(*) desc, max(x.created_at) desc limit 3`, [d.building_id, d.kind, ...like.slice(1)]);
  return rows.map((r) => r.id);
}
// A case of the same year for another unit: its folder's parent holds the folders of all the units
async function siblingCase(db: Db, drive: DriveClient, d: DocRow): Promise<string | null> {
  if (d.kind !== "tal" || !d.unit || !d.case_year) return null;
  const row = await db.one(`select x.drive_folder_id as id from (${DOCUMENTS}) x where x.building_id = $1::uuid and x.kind = 'tal' and x.deleted_at is null
    and x.drive_folder_id is not null and x.case_year = $2::int and x.unit_id <> $3::uuid order by x.created_at desc limit 1`, [d.building_id, d.case_year, d.unit_id]);
  const folder = row && await drive.get(row.id);
  const parent = folder?.parents?.[0];
  return parent && await drive.get(parent) ? walk(drive, parent, [unitStep(d.unit)]) : null;
}

export async function folderFor(db: Db, drive: DriveClient, d: DocRow): Promise<string> {
  for (const id of await neighbours(db, d)) if (await drive.get(id)) return id;
  const sibling = await siblingCase(db, drive, d);
  if (sibling) return sibling;
  const base = d.drive_folders?.[d.kind];
  if (!base || !ID.test(base)) throw new Error(`aucun dossier Drive n'est choisi pour « ${KINDS[d.kind]} »`);
  if (!(await drive.get(base))) throw new Error(`le dossier Drive choisi pour « ${KINDS[d.kind]} » est introuvable avec ce compte Google`);
  return walk(drive, base, placeOf(d).steps);
}

// The same content already in the building's folders (put there by hand, or by a run cut before it wrote the row)
async function alreadyThere(drive: DriveClient, d: DocRow, folder: string, name: string): Promise<DriveFile | null> {
  const same = (f: DriveFile) => f.sha256Checksum === d.sha256;
  const here = (await drive.list(`${quote(folder)} in parents`)).find(same);
  if (here) return here;
  const roots = new Set<string>([folder, ...Object.values(d.drive_folders ?? {}) as string[]]);
  for (const f of (await drive.list(`(name = ${quote(d.file_name)} or name = ${quote(name)})`)).filter(same)) {
    // only under the chosen folders: a copy in the downloads is not a filed document
    let at = f.parents?.[0];
    for (let up = 0; at && up < 8; up++) {
      if (roots.has(at)) return f;
      at = (await drive.get(at))?.parents?.[0];
    }
  }
  return null;
}

export type ReadFile = (path: string) => Promise<Uint8Array>;
export async function copyDocument(db: Db, drive: DriveClient, read: ReadFile, d: DocRow): Promise<"copied" | "found"> {
  const folder = await folderFor(db, drive, d), { name } = placeOf(d);
  let file = await alreadyThere(drive, d, folder, name);
  const found = !!file;
  if (!file) {
    file = await drive.upload(folder, name, d.mime, await read(d.storage_path));
    if (file.sha256Checksum && file.sha256Checksum !== d.sha256) {
      await drive.trash(file.id);
      throw new Error("la copie reçue par Drive ne correspond pas à l'original");
    }
  }
  // 'system': the server's own work, not somebody's act. Links a person pasted meanwhile stay.
  await db.exec(`update public.documents set drive_file_id = $2, drive_folder_id = $3, updated_via = 'system'
                 where id = $1::uuid and drive_file_id is null`, [d.id, file.id, file.parents?.[0] ?? folder]);
  return found ? "found" : "copied";
}

// ---------- A run: every document that is not in Drive yet ----------
// One run at a time (two at once would make the same folder twice): a lock in private.config, given up after five minutes
// if its run was cut. A document that arrives meanwhile is taken by the run in progress, or by the hourly one.
const LOCK = "drive_lock", ERROR = "drive_error";
export async function copyMissing(db: Db, drive: DriveClient, read: ReadFile, budgetMs = 100_000): Promise<{ copied: number; found: number; failed: number; busy?: boolean }> {
  const run = crypto.randomUUID(), until = Date.now() + budgetMs, out = { copied: 0, found: 0, failed: 0 };
  const [mine] = await db.exec(`insert into private.config (key, value) values ('${LOCK}', $1) on conflict (key) do update set value = excluded.value, updated_at = now()
    where config.value = '' or config.updated_at < now() - interval '5 minutes' returning key`, [run]);
  if (!mine) return { ...out, busy: true };
  const tried: string[] = [];
  let error = "";
  try {
    while (Date.now() < until) {
      const d = await db.one(`${DOCUMENTS} where d.drive_file_id is null and d.uploaded_at is not null and d.deleted_at is null
        and not d.id = any ($1::text::uuid[]) order by d.created_at limit 1`, [`{${tried.join(",")}}`]) as DocRow | null;
      if (!d) break;
      tried.push(d.id);
      await db.exec(`update private.config set updated_at = now() where key = '${LOCK}' and value = $1`, [run]);
      try { out[await copyDocument(db, drive, read, d)]++; } catch (e) {
        if ((e as { revoked?: boolean }).revoked) { error = "L'accès à Google Drive a été retiré : relier de nouveau."; out.failed++; break; }
        out.failed++;
        error ||= `« ${d.title} » : ${(e as Error).message}`;
      }
    }
  } finally {
    await db.exec(`update private.config set value = '' where key = '${LOCK}' and value = $1`, [run]);
  }
  await setConfig(db, ERROR, error);
  return out;
}
export const lastError = async (db: Db) => (await config(db, ERROR)) || null;

// The file as Hestia keeps it. The project's secret key, under its new name or the former one (both are given to functions)
export const storageReader = (env: (name: string) => string | undefined, fetcher: typeof fetch = fetch): ReadFile => async (path) => {
  let key = env("SUPABASE_SERVICE_ROLE_KEY") || "";
  try { key = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}").default || key; } catch { /* the former key */ }
  // a new key is not a token: it goes in "apikey" alone
  const r = await fetcher(`${env("SUPABASE_URL")}/storage/v1/object/${BUCKET}/${path}`, { headers: { apikey: key, ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }) } });
  if (!r.ok) throw new Error(`le fichier n'a pas pu être lu dans Hestia (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
};
