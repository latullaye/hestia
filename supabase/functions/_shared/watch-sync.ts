// The server's side of the films and series: what TMDB says goes into public.watch_items and watch_seasons, written as
// "system" (the journal keeps the family's acts, not these). Used by functions/watch (an idea added in the app, the daily
// refresh) and by Claude's tools (an idea added by voice or the connector).
import type { Db } from "./db.ts";
import type { Details, Kind, tmdbClient } from "./tmdb.ts";
import { servicesOf } from "./watch.ts";

export type Tmdb = ReturnType<typeof tmdbClient>;

// Writes what TMDB knows of one film or series (its seasons too); the family's columns stay as they are
export async function applyDetails(db: Db, itemId: string, d: Details) {
  await db.exec(`update public.watch_items set title = $2, year = $3, poster_path = $4, original_title = $5, overview = $6, runtime = $7,
      genres = $8::text[], credits = $9, rating = $10, tmdb_status = $11, providers = $12::text::jsonb, services = $13::text[], checked_at = now(),
      updated_via = 'system'
    where id = $1::uuid`,
    [itemId, d.title, d.year, d.poster_path, d.original_title, d.overview, d.runtime, d.genres, d.credits, d.rating, d.tmdb_status,
      JSON.stringify(d.providers), servicesOf(d.providers)]);
  for (const s of d.seasons)
    await db.exec(`insert into public.watch_seasons (item_id, number, name, episode_count, air_date, updated_via) values ($1::uuid, $2, $3, $4, $5::date, 'system')
      on conflict (item_id, number) do update set name = excluded.name, episode_count = excluded.episode_count, air_date = excluded.air_date, updated_via = 'system'
      where (watch_seasons.name, watch_seasons.episode_count, watch_seasons.air_date) is distinct from (excluded.name, excluded.episode_count, excluded.air_date)`,
      [itemId, s.number, s.name, s.episode_count, s.air_date]);
}

// One idea, from its TMDB number
export async function enrich(db: Db, tmdb: Tmdb, itemId: string): Promise<boolean> {
  const row = await db.one(`select kind, tmdb_id from public.watch_items where id = $1::uuid and deleted_at is null`, [itemId]);
  if (!row?.tmdb_id) return false;
  await applyDetails(db, itemId, await tmdb.details(row.kind as Kind, Number(row.tmdb_id)));
  // A series seen whose new season is out: under way again
  await db.exec(`update public.watch_items i set status = 'en_cours', updated_via = 'system' where i.id = $1::uuid and i.kind = 'tv' and i.status = 'vu'
    and exists (select 1 from public.watch_seasons s where s.item_id = i.id and s.deleted_at is null and s.number > 0
      and s.air_date <= private.today() and s.seen_at is null)`, [itemId]);
  return true;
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
