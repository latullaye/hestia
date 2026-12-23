// The building's documents: which ones back an entry, which go in a year's archive, and the archive itself (a fictional building).
import { describe, expect, it } from "vitest";
import type { BankTransaction } from "../supabase/functions/_shared/bank.ts";
import { type BooksDocument, archiveName, driveFileUrl, driveFolderUrl, driveId, evidenceFor, evidenceIndex, storagePath, yearDocuments } from "../supabase/functions/_shared/documents.ts";
import { crc32, zip } from "../src/lib/zip.ts";

const sha = (c: string) => c.repeat(64);
const doc = (id: string, extra: Partial<BooksDocument>): BooksDocument => ({
  id, building_id: "b", kind: "releve", title: id, file_name: `${id}.pdf`, mime: "application/pdf", size: 1000, sha256: sha(id[0]),
  storage_path: storagePath("b", sha(id[0])), uploaded_at: null, page_count: 3, doc_date: null, period_start: null, period_end: null,
  bill_id: null, tal_document_id: null, lease_id: null, note: null, ...extra,
});
const tx = (id: string, extra: Partial<BankTransaction>): BankTransaction => ({ id, bank_account_id: "eop", posted_on: "2025-07-16", seq: 1, description: "Hydro",
  amount: -100, balance: null, interest: null, capital: null, entry_id: null, ignored_at: null, file: null, note: null, ...extra });

describe("evidence of an entry", () => {
  const july = doc("a", { period_start: "2025-07-01", period_end: "2025-07-31" });
  const bill = doc("c", { kind: "facture", title: "Facture plombier", bill_id: "bill1", doc_date: "2025-06-20" });
  const gone = doc("d", { deleted_at: "2025-08-01T00:00:00Z" });
  const ctx = {
    documents: [july, bill, gone],
    transactions: [tx("t1", { entry_id: "e1", document_id: "a", page: 2 }), tx("t2", { entry_id: "e2", document_id: "d", page: 1 }), tx("t3", { entry_id: null, document_id: "a", page: 1 })],
    payments: [{ entry_id: "e3", bill_id: "bill1" }], bills: [{ id: "bill1", entry_id: "e4" }],
  };
  it("points a bank line's entry to its statement, at its page", () => {
    expect(evidenceFor("e1", ctx)).toEqual([{ document: july, page: 2, what: "2025-07-16 · Hydro" }]);
  });
  it("leaves out a removed document and a line without entry", () => {
    expect(evidenceFor("e2", ctx)).toEqual([]);
    expect([...evidenceIndex(ctx).keys()].sort()).toEqual(["e1", "e3", "e4"]);
  });
  it("gives a bill's file to the bill's entry and to its payment's", () => {
    expect(evidenceFor("e3", ctx).map((e) => e.document.id)).toEqual(["c"]);
    expect(evidenceFor("e4", ctx)[0].page).toBeNull();
  });
});

describe("a document in Google Drive", () => {
  it("reads the identifier in a link copied from Drive", () => {
    expect(driveId(" https://drive.google.com/file/d/abc_DEF-123456/view?usp=drive_link ", "file")).toBe("abc_DEF-123456");
    expect(driveId("https://docs.google.com/spreadsheets/d/abc_DEF-123456/edit#gid=0", "file")).toBe("abc_DEF-123456");
    expect(driveId("https://drive.google.com/open?id=abc_DEF-123456&usp=drive_fs", "file")).toBe("abc_DEF-123456");
    expect(driveId("https://drive.google.com/drive/u/0/folders/abc_DEF-123456?usp=sharing", "folder")).toBe("abc_DEF-123456");
  });
  it("refuses a folder for a file, a file for a folder, and another site", () => {
    expect(driveId("https://drive.google.com/drive/folders/abc_DEF-123456", "file")).toBeNull();
    expect(driveId("https://drive.google.com/file/d/abc_DEF-123456/view", "folder")).toBeNull();
    expect(driveId("https://exemple.test/file/d/abc_DEF-123456/view", "file")).toBeNull();
    expect(driveId("", "file")).toBeNull();
  });
  it("makes addresses that read back, and none without an identifier", () => {
    const d = doc("a", { drive_file_id: "abc_DEF-123456", drive_folder_id: "xyz_DEF-123456" });
    expect(driveId(driveFileUrl(d)!, "file")).toBe(d.drive_file_id);
    expect(driveId(driveFolderUrl(d)!, "folder")).toBe(d.drive_folder_id);
    expect(driveFileUrl(doc("b", {}))).toBeNull();
    expect(driveFolderUrl(doc("b", {}))).toBeNull();
  });
});

describe("a year's documents", () => {
  const docs = [
    doc("a", { period_start: "2024-12-01", period_end: "2024-12-31" }),
    doc("b", { period_start: "2025-12-01", period_end: "2025-12-31" }),
    doc("c", { kind: "facture", bill_id: "late", doc_date: "2024-12-15" }),
    doc("e", { kind: "tal", doc_date: "2025-03-02" }),
    doc("f", { kind: "facture", bill_id: "other", doc_date: "2024-05-01" }),
  ];
  const ctx = { documents: docs, bills: [{ id: "late", issued_on: "2024-12-15" }, { id: "other", issued_on: "2024-05-01" }], payments: [{ bill_id: "late", paid_on: "2025-01-10" }] };
  it("takes the statements of its months, its bills (issued or paid) and the rest by date", () => {
    expect(yearDocuments(2025, ctx).map((d) => d.id)).toEqual(["b", "c", "e"]);
    expect(yearDocuments(2024, ctx).map((d) => d.id)).toEqual(["a", "c", "f"]);
  });
});

describe("names inside the archive", () => {
  it("are readable, without accents or slashes, unique by content", () => {
    const d = doc("a", { kind: "facture", title: "Réparation / toiture", file_name: "SCAN.PDF", doc_date: "2025-05-02" });
    expect(archiveName(d)).toBe(`pieces/facture/2025-05-02-Reparation-toiture-aaaaaaaa.pdf`);
  });
});

describe("the ZIP file", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("writes each file stored as is, its name in UTF-8, and a central directory", async () => {
    const data = new TextEncoder().encode("bonjour");
    const bytes = new Uint8Array(await zip([{ name: "pièces/a.txt", data, date: new Date(2025, 0, 2, 3, 4, 6) }, { name: "b.json", data: new Uint8Array() }]).arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(view.getUint32(14, true)).toBe(crc32(data));
    const nameLen = view.getUint16(26, true);
    expect(new TextDecoder().decode(bytes.slice(30, 30 + nameLen))).toBe("pièces/a.txt");
    expect(new TextDecoder().decode(bytes.slice(30 + nameLen, 30 + nameLen + data.length))).toBe("bonjour");
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const central = view.getUint32(end + 16, true);
    expect(view.getUint32(central, true)).toBe(0x02014b50);
    expect(view.getUint32(central + 42, true)).toBe(0);
  });
});
