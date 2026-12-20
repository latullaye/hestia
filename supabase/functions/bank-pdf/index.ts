// The building's PDF bank statements, read by Claude: POST { pdf: base64, name? } with the token of an adult who used
// their second factor (the same rule as the books' tables, private.is_adult_2fa). Answers { statement } in the shape of
// PDF_STATEMENT_SCHEMA. Nothing is written here and the file is not kept: the app checks the balances (checkStatement)
// and adds the lines itself, offline-first like every other write.
// The Anthropic key is the function secret ANTHROPIC_API_KEY (or the row anthropic_api_key of private.config).
import Anthropic from "@anthropic-ai/sdk";
import { PDF_INSTRUCTIONS, PDF_STATEMENT_SCHEMA, type PdfStatement } from "../_shared/bank.ts";
import { config } from "../_shared/db.ts";
import { aalOf, json, memberFromToken, preflight } from "../_shared/http.ts";
import { db, env } from "../_shared/runtime.ts";

const MODEL = env("HESTIA_PDF_MODEL") || "claude-opus-5-5";
const MAX_BYTES = 8 * 1024 * 1024; // a monthly statement weighs a few hundred kilobytes
const MESSAGES: Record<string, string> = {
  auth: "Connecte-toi avec ta double authentification pour lire un relevé.",
  key: "La lecture des PDF n'est pas encore branchée : la clé Anthropic manque.",
  file: "Ce fichier n'est pas un PDF, ou il est trop lourd (8 Mo au plus).",
  busy: "Claude est très demandé en ce moment. Réessaie dans une minute.",
  api: "Claude n'a pas pu lire ce relevé pour le moment.",
  refusal: "Claude a refusé de lire ce document.",
  unread: "Claude n'a pas réussi à recopier ce relevé en entier. Réessaie, ou importe le CSV.",
};
const fail = (error: string, status: number) => json({ error, message: MESSAGES[error] }, status);

Deno.serve(async (req: Request) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const who = await memberFromToken(req, db, env);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!who || who.member.role !== "adult" || aalOf(token) !== "aal2") return fail("auth", 401);

  const body = await req.json().catch(() => ({}));
  const pdf = typeof body.pdf === "string" ? body.pdf.replace(/^data:[^,]*,/, "") : "";
  // "%PDF" in base64 starts with "JVBER"
  if (!pdf.startsWith("JVBER") || pdf.length * 0.75 > MAX_BYTES) return fail("file", 400);

  const apiKey = await config(db, "anthropic_api_key", env);
  if (!apiKey) return fail("key", 503);
  const client = new Anthropic({ apiKey, timeout: 140_000, maxRetries: 1 });
  const t0 = Date.now();
  try {
    // Streamed: a statement of many lines is a long answer, and the SDK refuses a long one in a single response
    const msg = await client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      // If the model declines, the API re-runs the request on Anthropic's recommended fallback model
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Copying columns needs care, not deep thought; the balances are checked in the app anyway
      output_config: { effort: "low", format: { type: "json_schema", schema: PDF_STATEMENT_SCHEMA } },
      system: PDF_INSTRUCTIONS,
      messages: [{ role: "user", content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
        { type: "text", text: "Recopie ce relevé." },
      ] }],
    }).finalMessage();
    const ms = Date.now() - t0, usage = { input: msg.usage.input_tokens, output: msg.usage.output_tokens };
    console.log("bank-pdf", JSON.stringify({ model: msg.model, stop: msg.stop_reason, ms, usage }));
    if (msg.stop_reason === "refusal") return fail("refusal", 422);
    if (msg.stop_reason === "max_tokens") return fail("unread", 422);
    const text = msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
    let statement: PdfStatement;
    try { statement = JSON.parse(text); } catch { return fail("unread", 422); }
    if (!Array.isArray(statement?.sections)) return fail("unread", 422);
    return json({ statement, model: msg.model, ms, usage });
  } catch (e) {
    const error = e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError ? "key"
      : e instanceof Anthropic.RateLimitError || (e instanceof Anthropic.APIError && e.status === 529) ? "busy" : "api";
    console.error("bank-pdf", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : String(e));
    return fail(error, 503);
  }
});
