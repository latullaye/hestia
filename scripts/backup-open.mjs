#!/usr/bin/env node
// Opens an encrypted backup of Hestia (Réglages › Sécurité › Sauvegarde chiffrée) into plain JSON, on a trusted computer.
// Node 18 or later, nothing to install. The passphrase is asked for (not shown as it is typed).
//
//     node scripts/backup-open.mjs hestia-sauvegarde-2026-12-20.hestia contenu.json
//
// The same steps as supabase/functions/_shared/backup.ts (openBackup), written again so this file runs alone.
// The JSON it writes is everything in clear: keep it on the trusted computer and delete it when done.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { webcrypto as crypto } from "node:crypto";

export async function openBackup(sealed, passphrase) {
  if (sealed?.format !== "hestia-backup/1") throw new Error("Ce fichier n'est pas une sauvegarde de Hestia.");
  const unb64 = (s) => Uint8Array.from(Buffer.from(s, "base64"));
  const n = sealed.kdf?.iterations; // read before anything proves the file is ours: a huge count would hang here
  if (!Number.isInteger(n) || n < 1 || n > 5_000_000) throw new Error("Ce fichier n'est pas une sauvegarde de Hestia (nombre de tours hors limites).");
  let zipped;
  try {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(sealed.kdf.salt), iterations: n },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    zipped = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.cipher.iv) }, key, unb64(sealed.data)));
  } catch {
    throw new Error("Phrase de passe incorrecte, ou fichier abîmé.");
  }
  const plain = await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return JSON.parse(plain);
}

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.startsWith(question)) process.stdout.write(question); };
  return new Promise((done) => rl.question(question, (a) => { rl.close(); process.stdout.write("\n"); done(a); }));
}

if (process.argv[1]?.endsWith("backup-open.mjs")) { // run, not imported (tests)
  const [file, out] = process.argv.slice(2);
  if (!file || !out) { console.error("Usage : node scripts/backup-open.mjs <sauvegarde.hestia> <sortie.json>"); process.exit(1); }
  try {
    const content = await openBackup(JSON.parse(readFileSync(file, "utf8")), process.env.HESTIA_BACKUP_PASSPHRASE ?? await ask("Phrase de passe : "));
    writeFileSync(out, JSON.stringify(content, null, 1));
    const counts = Object.entries(content.tables ?? {}).map(([t, rows]) => `${t} ${rows.length}`).join(", ");
    console.log(`Sauvegarde du ${content.created_at} ouverte dans ${out}. ${counts}`);
    // Before 2026-12-23, a table that could not be read was left out without a word
    if (content.refused?.length) console.warn(`Attention, sauvegarde incomplète : ${content.refused.join(", ")}.`);
  } catch (e) {
    console.error(e.message); process.exit(1);
  }
}
