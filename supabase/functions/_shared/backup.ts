// The encrypted backup: what Hestia holds, in one file that only the passphrase opens. Written in the browser (Réglages ›
// Sécurité), read back on a computer with `node scripts/backup-open.mjs` (the same steps, written again in plain
// JavaScript so that it needs nothing installed; tests/backup.test.ts checks that each opens what the other writes).
//   file  = JSON { format, created_at, kdf: { PBKDF2, SHA-256, iterations, salt }, cipher: { AES-GCM, iv }, data }
//   data  = base64 of AES-GCM-256( gzip( JSON of the content ) ), the key derived from the passphrase
// Only the date is readable without the passphrase. Lost passphrase, lost backup: nobody can open it, us included.

export const BACKUP_FORMAT = "hestia-backup/1";
export const ITERATIONS = 600_000; // OWASP's figure for PBKDF2-SHA256 (2023)
export const MIN_PASSPHRASE = 12;
const MAX_ITERATIONS = 5_000_000; // read from the file before anything proves it is ours: a huge count would hang the reader

export type SealedBackup = {
  format: typeof BACKUP_FORMAT; created_at: string;
  kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string };
  cipher: { name: "AES-GCM"; iv: string };
  data: string;
};

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function sealBackup(content: unknown, passphrase: string, iterations = ITERATIONS): Promise<SealedBackup> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Phrase de passe trop courte (${MIN_PASSPHRASE} caractères au moins).`);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const zipped = await pipe(new TextEncoder().encode(JSON.stringify(content)), new CompressionStream("gzip"));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(passphrase, salt, iterations), zipped));
  return { format: BACKUP_FORMAT, created_at: new Date().toISOString(), kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: b64(salt) },
    cipher: { name: "AES-GCM", iv: b64(iv) }, data: b64(data) };
}

export async function openBackup(sealed: SealedBackup, passphrase: string): Promise<unknown> {
  if (sealed?.format !== BACKUP_FORMAT) throw new Error("Ce fichier n'est pas une sauvegarde de Hestia.");
  const n = sealed.kdf?.iterations;
  if (!Number.isInteger(n) || n < 1 || n > MAX_ITERATIONS) throw new Error("Ce fichier n'est pas une sauvegarde de Hestia (nombre de tours hors limites).");
  let zipped: Uint8Array<ArrayBuffer>;
  try {
    const k = await key(passphrase, unb64(sealed.kdf.salt), n);
    zipped = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.cipher.iv) }, k, unb64(sealed.data)));
  } catch {
    throw new Error("Phrase de passe incorrecte, ou fichier abîmé.");
  }
  return JSON.parse(new TextDecoder().decode(await pipe(zipped, new DecompressionStream("gzip"))));
}
