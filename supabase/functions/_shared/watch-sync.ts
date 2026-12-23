// The server's side of the films and series: what TMDB says goes into public.watch_items and watch_seasons, written as
// "system" (the journal keeps the family's acts, not these). Used by functions/watch (an idea added in the app, the daily
// refresh) and by Claude's tools (an idea added by voice or the connector).
import type { Db } from "./db.ts";
import type { Letterboxd } from "./letterboxd.ts";
import type { Details, Kind, tmdbClient } from "./tmdb.ts";
import { newEpisodes, serviceLabel, servicesOf, titleOf } from "./watch.ts";

export type Tmdb = ReturnType<typeof tmdbClient>;

// Writes what TMDB knows of one film or series (its seasons too); the family's columns stay as they are
export async function applyDetails(db: Db, itemId: string, d: Details) {
  await db.exec(`update public.watch_items set title = $2, year = $3, poster_path = $4, original_title = $5, overview = $6, runtime = $7,
      genres = $8::text[], credits = $9, rating = $10, tmdb_status = $11, providers = $12::text::jsonb, services = $13::text[], checked_at = now(),
      last_episode = $14::text::jsonb, updated_via = 'system'
    where id = $1::uuid`,
    [itemId, d.title, d.year, d.poster_path, d.original_title, d.overview, d.runtime, d.genres, d.credits, d.rating, d.tmdb_status,
      JSON.stringify(d.providers), servicesOf(d.providers), JSON.stringify(d.last_episode ?? null)]);
  for (const s of d.seasons)
    await db.exec(`insert into public.watch_seasons (item_id, number, name, episode_count, air_date, updated_via) values ($1::uuid, $2, $3, $4, $5::date, 'system')
      on conflict (item_id, number) do update set name = excluded.name, episode_count = excluded.episode_count, air_date = excluded.air_date, updated_via = 'system'
      where (watch_seasons.name, watch_seasons.episode_count, watch_seasons.air_date) is distinct from (excluded.name, excluded.episode_count, excluded.air_date)`,
      [itemId, s.number, s.name, s.episode_count, s.air_date]);
}

// One idea, from its TMDB number
export async function enrich(db: Db, tmdb: Tmdb, itemId: string): Promise<boolean> {
  const row = await db.one(`select kind, tmdb_id, last_episode from public.watch_items where id = $1::uuid and deleted_at is null`, [itemId]);
  if (!row?.tmdb_id) return false;
  const d = await tmdb.details(row.kind as Kind, Number(row.tmdb_id));
  await applyDetails(db, itemId, d);
  const news = row.kind === "tv" ? newEpisodes(row.last_episode, d.last_episode) : null;
  if (news) await tellNewEpisode(db, itemId, news);
  // A series seen whose new season is out: under way again
  await db.exec(`update public.watch_items i set status = 'en_cours', updated_via = 'system' where i.id = $1::uuid and i.kind = 'tv' and i.status = 'vu'
    and exists (select 1 from public.watch_seasons s where s.item_id = i.id and s.deleted_at is null and s.number > 0
      and s.air_date <= private.today() and s.seen_at is null)`, [itemId]);
  return true;
}

// A new episode of a series the family follows (to watch, under way, or waiting for a season marked to watch): everyone
// with an account is told (the kitchen screen is not a person). Each one can turn it off (topic new_episode).
async function tellNewEpisode(db: Db, itemId: string, news: string) {
  const it = await db.one(`select i.id, i.title, i.original_title, i.services from public.watch_items i where i.id = $1::uuid and i.kind = 'tv'
    and (i.status in ('a_voir', 'en_cours') or (i.status = 'vu' and exists (select 1 from public.watch_seasons s where s.item_id = i.id
      and s.deleted_at is null and s.wanted_at is not null)))`, [itemId]);
  if (!it) return;
  const where = (it.services ?? []).length ? ` · Sur ${(it.services as string[]).map(serviceLabel).join(" et ")}` : "";
  await db.exec(`insert into public.notifications (member_id, kind, title, body, url, data)
    select m.id, 'new_episode', $2, $3, '#/films', jsonb_build_object('watch_item_id', $1::uuid)
    from public.members m where m.active and m.deleted_at is null and m.role <> 'device' and m.auth_user_id is not null`,
    [itemId, `Nouvel épisode : ${titleOf(it as never)}`, news + where]);
}

// Every morning: what is still to watch (a series even seen: a new season may come), one at a time
export async function refreshAll(db: Db, tmdb: Tmdb): Promise<{ checked: number; errors: string[] }> {
  const rows = await db.all(`select id, title from public.watch_items where deleted_at is null and tmdb_id is not null
    and status <> 'abandonne' and (status <> 'vu' or kind = 'tv') order by checked_at nulls first`);
  const errors: string[] = [];
  let checked = 0;
  for (const r of rows) {
    try { if (await enrich(db, tmdb, r.id)) checked++; } catch (e) { errors.push(`${r.title} : ${(e as Error).message}`.slice(0, 200)); }
  }
  return { checked, errors };
}

// Letterboxd, for each adult who linked an account (members.letterboxd_user): a film logged in the diary there is seen
// here (if it is in the list), a film on the watchlist there comes here as their idea. Written as "letterboxd" with the
// person as author, so the journal says it. Only what is new since the last read counts: a film put back "to watch" here
// is not seen again by an old diary entry, a film taken out of the list here does not come back from the watchlist.
export async function syncLetterboxd(db: Db, lb: Letterboxd, tmdb: Tmdb | null, only?: string): Promise<{ seen: number; added: number; errors: string[] }> {
  const people = await db.all(`select id, name, letterboxd_user, letterboxd_synced_at from public.members
    where letterboxd_user is not null and active and deleted_at is null ${only ? "and id = $1::uuid" : ""}`, only ? [only] : []);
  let seen = 0, added = 0;
  const errors: string[] = [];
  for (const p of people) {
    const problems: string[] = [];
    let read = false; // the diary: the mark moves only once it was read, so that the days it was down are read later
    try {
      for (const f of await lb.diary(p.letterboxd_user)) {
        if (!f.watched_on) continue;
        const rows = await db.exec(`update public.watch_items set status = 'vu', watched_on = $2::date, updated_by = $3::uuid, updated_via = 'letterboxd'
          where kind = 'movie' and tmdb_id = $1 and deleted_at is null and status in ('a_voir', 'en_cours')
            and $2::date >= (created_at at time zone private.tz())::date
            and ($4::timestamptz is null or $2::date >= ($4::timestamptz at time zone private.tz())::date - 1)
          returning id`, [f.tmdb_id, f.watched_on, p.id, p.letterboxd_synced_at]);
        seen += rows.length;
      }
      read = true;
    } catch (e) { problems.push(`journal : ${(e as Error).message}`); }
    try {
      const known = new Set((await db.all(`select letterboxd_slug from public.watch_items where letterboxd_slug is not null`)).map((r) => r.letterboxd_slug));
      // a few new ones at a time: each one is a page to read on Letterboxd (the rest come at the next read)
      for (const slug of (await lb.watchlist(p.letterboxd_user)).filter((s) => !known.has(s)).slice(0, 25)) {
        const film = await lb.film(slug);
        const same = film && await db.one(`select id from public.watch_items where kind = $1 and tmdb_id = $2 order by deleted_at nulls first limit 1`, [film.kind, film.tmdb_id]);
        if (same) { // already here (or taken out): remember its name there, nothing else
          await db.exec(`update public.watch_items set letterboxd_slug = $2, updated_via = 'system' where id = $1::uuid`, [same.id, slug]);
          continue;
        }
        const d = film && tmdb ? await tmdb.details(film.kind, film.tmdb_id) : null;
        const [row] = await db.exec(`insert into public.watch_items (kind, tmdb_id, title, year, poster_path, proposed_by, letterboxd_slug, updated_by, updated_via)
          values ($1, $2, $3, $4, $5, $6::uuid, $7, $6::uuid, 'letterboxd') returning id`,
          [film?.kind ?? "movie", film?.tmdb_id ?? null, d?.title ?? titleOfSlug(slug), d?.year ?? null, d?.poster_path ?? null, p.id, slug]);
        if (d) await applyDetails(db, row!.id, d);
        added++;
      }
    } catch (e) { problems.push(`liste : ${(e as Error).message}`); }
    await db.exec(`update public.members set letterboxd_synced_at = case when $3 then now() else letterboxd_synced_at end, letterboxd_error = $2, updated_via = 'system' where id = $1::uuid`,
      [p.id, problems.length ? problems.join(" · ").slice(0, 300) : null, read]);
    errors.push(...problems.map((x) => `${p.name} : ${x}`));
  }
  return { seen, added, errors };
}
// "the-godfather-part-ii" → "The godfather part ii": a name to show until TMDB says better (or when it cannot)
const titleOfSlug = (slug: string) => { const s = slug.replace(/-\d{4}$/, "").replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
