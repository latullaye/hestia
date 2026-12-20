// A PDF statement, read by Claude on the server (function bank-pdf): the app only sends the file and gets back what is
// printed on it. The checks and the writes happen here (checkStatement, newLines in @shared/bank.ts).
import type { PdfStatement } from "@shared/bank.ts";
import { store } from "./store";
import { callFunction } from "./supabase";

const toBase64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function readPdf(file: File): Promise<PdfStatement> {
  if (store.status.demo) { await new Promise((r) => setTimeout(r, 900)); return DEMO_STATEMENT; }
  if (!navigator.onLine) throw new Error("Lire un PDF demande le réseau : Claude le lit sur le serveur. Le CSV, lui, se lit hors ligne.");
  const out = await callFunction<{ statement?: PdfStatement; message?: string }>("bank-pdf", { pdf: toBase64(await file.arrayBuffer()), name: file.name })
    .catch((e: Error & { data?: { message?: string } }) => { throw new Error(e.data?.message || "Le relevé n'a pas pu être lu."); });
  if (!out.statement) throw new Error(out.message || "Le relevé n'a pas pu être lu.");
  return out.statement;
}

// The demo: a fictional February, whose current account walks to its closing balance and whose savings account does not
const DEMO_STATEMENT: PdfStatement = {
  period_start: "2026-02-01", period_end: "2026-02-28",
  sections: [
    { code: "EOP", kind: "courant", title: "Compte avec opérations", opening_balance: 4_210.4, closing_balance: 4_947.15, lines: [
      { date: "2026-02-02", description: "Virement Interac loyer 102", withdrawal: null, deposit: 1_100, interest: null, capital: null, advance: null, balance: 5_310.4, page: 1 },
      { date: "2026-02-05", description: "Quincaillerie du coin", withdrawal: 356.3, deposit: null, interest: null, capital: null, advance: null, balance: 4_954.1, page: 1 },
      { date: "2026-02-27", description: "Frais de service", withdrawal: 6.95, deposit: null, interest: null, capital: null, advance: null, balance: 4_947.15, page: 2 },
    ] },
    { code: "CS", kind: "courant", title: "Compte d'épargne", opening_balance: 1_000, closing_balance: 1_002.1, lines: [
      { date: "2026-02-28", description: "Intérêts", withdrawal: null, deposit: 2.01, interest: null, capital: null, advance: null, balance: 1_002.1, page: 2 },
    ] },
  ],
  notes: ["Le 2026-02-28, « Intérêts » : le montant est à moitié effacé."],
};
