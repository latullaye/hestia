// Films and series: finding one in The Movie Database, and keeping what it says (../_shared/watch-sync.ts).
// Called by: the app (GET: is TMDB set up?; POST { search, kind? }: the matches), the database when an idea is added in
// the app (POST { enrich: <id> }), and pg_cron every morning (POST { refresh: true }).
// Secret (Edge Functions › Secrets, or private.config in lower case): TMDB_API_KEY, the v3 key or the v4 read token.
import { config } from "../_shared/db.ts";
import { isInternal, json, memberFromToken, preflight, rememberFunctionsUrl } from "../_shared/http.ts";
import { db, env } from "../_shared/runtime.ts";
import { tmdbClient } from "../_shared/tmdb.ts";
import { enrich, refreshAll } from "../_shared/watch-sync.ts";

Deno.serve(async (req: Request) => {
  const pre = preflight(req);
  if (pre) return pre;
  const internal = await isInternal(req, db);
  if (!internal && !(await memberFromToken(req, db, env))) return json({ error: "auth" }, 401);
  await rememberFunctionsUrl(db, env);
  const key = await config(db, "tmdb_api_key", env);
  if (req.method === "GET") return json({ configured: !!key });
  if (!key) return json({ configured: false, error: "TMDB n'est pas configuré (secret TMDB_API_KEY)." }, 503);
  const tmdb = tmdbClient(key, fetch);
  const body = await req.json().catch(() => ({}));
  try {
    if (typeof body.search === "string") return json({ results: await tmdb.search(body.search, body.kind === "movie" || body.kind === "tv" ? body.kind : undefined) });
    if (typeof body.enrich === "string") return json({ enriched: await enrich(db, tmdb, body.enrich) });
    if (body.refresh === true && internal) return json(await refreshAll(db, tmdb));
    return json({ error: "request" }, 400);
  } catch (e) {
    console.error("watch", e);
    return json({ error: (e as Error).message.slice(0, 300) }, 502);
  }
});
