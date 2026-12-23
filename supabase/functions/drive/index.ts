// The building's documents, copied to the owner's Google Drive (_shared/drive.ts).
//   POST /drive            (database)  a document has just arrived, or the hourly check: copies what is missing
//   GET  /drive/status     (an adult with both factors)  is Drive linked, what went wrong last
//   POST /drive/run        (idem)      copies what is missing now
//   POST /drive/connect    (idem)      the Google consent address; { back } is where to come back to
//   POST /drive/disconnect (idem)      forgets the access (not revoked at Google: that would cut Google Photos too, same client)
//   GET  /drive/callback   (Google)    the end of the consent: keeps the access, back to the app
import { config, setConfig } from "../_shared/db.ts";
import { DRIVE_SCOPE, copyMissing, driveClient, lastError, storageReader } from "../_shared/drive.ts";
import { type OAuthClient, consentUrl, exchangeCode } from "../_shared/google-oauth.ts";
import { aalOf, isInternal, json, memberFromToken, preflight, rememberFunctionsUrl } from "../_shared/http.ts";
import { db, env } from "../_shared/runtime.ts";

const TOKEN = "drive_refresh_token", STATE = "drive_oauth_state";
const PAGE = "#/immeuble/configuration?vue=pieces";
const client = (): OAuthClient | null => {
  const clientId = env("GOOGLE_DRIVE_CLIENT_ID") || env("GOOGLE_PHOTOS_CLIENT_ID") || env("GOOGLE_OAUTH_CLIENT_ID");
  const clientSecret = env("GOOGLE_DRIVE_CLIENT_SECRET") || env("GOOGLE_PHOTOS_CLIENT_SECRET") || env("GOOGLE_OAUTH_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
};
const redirectUri = () => `${(env("SUPABASE_URL") || "").replace(/\/$/, "")}/functions/v1/drive/callback`;
const forget = (key: string) => db.exec(`delete from private.config where key = $1`, [key]);

async function run() {
  const c = client(), refresh = await config(db, TOKEN);
  if (!c || !refresh) return json({ error: "Google Drive n'est pas relié (Immeuble › Configuration › Pièces)." }, 409);
  return json(await copyMissing(db, driveClient(c, refresh), storageReader(env)));
}

Deno.serve(async (req: Request) => {
  const pre = preflight(req);
  if (pre) return pre;
  await rememberFunctionsUrl(db, env);
  const url = new URL(req.url), action = url.pathname.split("/").filter(Boolean).pop(), post = req.method === "POST";

  try {
    if (action === "drive" && post) return await isInternal(req, db) ? await run() : json({ error: "auth" }, 401);

    if (action === "callback") {
      const [state, at, back] = ((await config(db, STATE)) || "").split("|");
      const go = (result: string) => Response.redirect(`${back || "https://github.com"}${PAGE}&drive=${result}`, 302);
      if (!state || url.searchParams.get("state") !== state || Date.now() - Number(at) > 15 * 60_000) return go("expire");
      await forget(STATE);
      const code = url.searchParams.get("code"), c = client();
      if (!code || !c) return go("refuse");
      const given = await exchangeCode(c, redirectUri(), code);
      if (!given.scopes.includes(DRIVE_SCOPE)) return go("refuse");
      await setConfig(db, TOKEN, given.refreshToken);
      await db.exec(`select private.copy_to_drive()`); // what is waiting goes at once
      return go("ok");
    }

    // The same rule as the books' tables (private.is_adult_2fa)
    const who = await memberFromToken(req, db, env);
    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!who || who.member.role !== "adult" || aalOf(bearer) !== "aal2") return json({ error: "auth" }, 401);
    if (action === "status") return json({ client: !!client(), linked: !!(await config(db, TOKEN)), error: await lastError(db) });
    if (action === "run" && post) return await run();
    if (action === "disconnect" && post) {
      await forget(TOKEN);
      return json({ ok: true });
    }
    if (action === "connect" && post) {
      const c = client();
      if (!c) return json({ error: "Il manque l'identifiant OAuth de Google dans les secrets (docs/SETUP.md, « Google Drive »)." }, 409);
      const body = await req.json().catch(() => ({})), back = String(body.back || "");
      if (!/^https:\/\/[^\s#|]+$/.test(back) && !/^http:\/\/localhost(:\d+)?\/[^\s#|]*$/.test(back)) return json({ error: "Adresse de retour invalide." }, 400);
      const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await setConfig(db, STATE, `${state}|${Date.now()}|${back}`);
      return json({ url: consentUrl(c, redirectUri(), state, [DRIVE_SCOPE]) });
    }
    return json({ error: "action" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
});
