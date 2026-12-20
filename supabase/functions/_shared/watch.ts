// Films and series to watch: where each one can be seen, what the family has done with it, and the words for it. One
// place for the screen, Claude's tools and the server (watch-sync.ts). Plain functions, no dependency.

import type { Providers } from "./tmdb.ts";

// The household's services: something on one of them is ready to watch; anything else is "to download". To add one,
// add a line (its name as TMDB gives it, in Canada).
export const SERVICES = [
  { id: "netflix", label: "Netflix", match: /^netflix\b/i },
  { id: "crave", label: "Crave", match: /^crave\b/i },
] as const;
export type ServiceId = (typeof SERVICES)[number]["id"];
export const serviceLabel = (id: string) => SERVICES.find((s) => s.id === id)?.label ?? id;

// Which of the household's services have it, from TMDB's providers in Canada
export function servicesOf(p: Providers | null | undefined): ServiceId[] {
  const names = p?.flatrate ?? [];
  return SERVICES.filter((s) => names.some((n) => s.match.test(n))).map((s) => s.id);
}

export type WatchStatus = "a_voir" | "en_cours" | "vu" | "abandonne";
export const STATUS_LABEL: Record<WatchStatus, string> = { a_voir: "À voir", en_cours: "En cours", vu: "Vu", abandonne: "Abandonné" };
export const KIND_LABEL = { movie: "Film", tv: "Série" } as const;

type ItemLike = { kind: string; tmdb_id?: number | null; title: string; services?: string[] | null; checked_at?: string | null; downloaded_at?: string | null; providers?: Providers | null };
type SeasonLike = { number: number; air_date?: string | null; seen_at?: string | null; downloaded_at?: string | null; wanted_at?: string | null; deleted_at?: string | null };

// The title shown is the original one (the family's wish), unless it is written in another alphabet (Japanese, Korean,
// Greek…): then the French one. The other one is said beside it, when it differs.
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Zs}\p{M}]+$/u;
export function titles(item: { title: string; original_title?: string | null }): { main: string; other: string | null } {
  const vo = item.original_title?.trim();
  const main = vo && LATIN.test(vo) ? vo : item.title;
  const other = [item.title, vo].find((t) => !!t && t !== main && t.toLowerCase() !== main.toLowerCase()) ?? null;
  return { main, other };
}
export const titleOf = (item: { title: string; original_title?: string | null }) => titles(item).main;

// Where it stands: on our services, to download (or downloaded), or not known yet (never checked, or not found in TMDB)
export type Where = { kind: "service"; services: ServiceId[] } | { kind: "download"; done: boolean } | { kind: "unknown" };
export function whereToWatch(item: ItemLike, seasons: SeasonLike[] = []): Where {
  const on = (item.services ?? []).filter((s): s is ServiceId => SERVICES.some((x) => x.id === s));
  if (on.length) return { kind: "service", services: on };
  if (!item.checked_at && !item.downloaded_at) return { kind: "unknown" }; // (a film added without its TMDB page can still be downloaded)
  // a series is downloaded when every season out so far is (or has been seen)
  const done = item.kind === "tv"
    ? aired(seasons).length > 0 && aired(seasons).every((s) => !!s.downloaded_at || !!s.seen_at)
    : !!item.downloaded_at;
  return { kind: "download", done };
}
export function whereLabel(w: Where): string {
  return w.kind === "service" ? `Sur ${w.services.map(serviceLabel).join(" et ")}` : w.kind === "download" ? (w.done ? "Téléchargé" : "À télécharger") : "Disponibilité à vérifier";
}

// The seasons out already (a date in the past), in order; "today" is the household's day, AAAA-MM-JJ
export function aired<T extends SeasonLike>(seasons: T[], today?: string): T[] {
  const t = today ?? new Date().toISOString().slice(0, 10);
  return seasons.filter((s) => !s.deleted_at && s.number > 0 && !!s.air_date && s.air_date <= t).sort((a, b) => a.number - b.number);
}
// A series' status from its seasons: none seen, to watch; all seen, seen; else under way. A season coming later makes a
// series seen "under way" again (the daily refresh brings it).
export function seriesStatus(seasons: SeasonLike[], today?: string): WatchStatus {
  const out = aired(seasons, today), seen = out.filter((s) => !!s.seen_at).length;
  return !out.length || !seen ? "a_voir" : seen === out.length ? "vu" : "en_cours";
}
// Seasons not out yet (no date, or one to come)
export function coming<T extends SeasonLike>(seasons: T[], today?: string): T[] {
  const t = today ?? new Date().toISOString().slice(0, 10);
  return seasons.filter((s) => !s.deleted_at && s.number > 0 && (!s.air_date || s.air_date > t)).sort((a, b) => a.number - b.number);
}
// A series that waits: nothing out is left to watch, and a season to come is marked "to watch" (or nothing is out yet).
// It shows in "Coming soon" with the first such season; when it comes out, the daily refresh puts the series under way.
export function awaited<T extends SeasonLike>(seasons: T[], today?: string): T | undefined {
  if (nextSeason(seasons, today)) return undefined;
  const later = coming(seasons, today);
  return later.find((s) => !!s.wanted_at) ?? (aired(seasons, today).length ? undefined : later[0]);
}
// The next season to watch: the first one out and not seen
export const nextSeason = <T extends SeasonLike>(seasons: T[], today?: string): T | undefined => aired(seasons, today).find((s) => !s.seen_at);

// What came out since the last look (TMDB's last episode, before and now), said for a notification; null: nothing new.
// Never on the first look (nothing to compare with). A streaming service may put a whole season out at once.
type Episode = { season: number; episode: number; name?: string | null; air_date?: string | null };
export function newEpisodes(before: Episode | null | undefined, now: Episode | null | undefined): string | null {
  if (!before || !now) return null;
  if (now.season < before.season || (now.season === before.season && now.episode <= before.episode)) return null;
  const from = now.season === before.season ? before.episode + 1 : 1;
  return from >= now.episode
    ? `Saison ${now.season}, épisode ${now.episode}${now.name && !/^(épisode|episode) \d+$/i.test(now.name) ? ` : ${now.name}` : ""}`
    : `Saison ${now.season}, épisodes ${from} à ${now.episode}`;
}

// Where to say it was seen: Letterboxd knows films only, and finds them by their TMDB number
export const letterboxdUrl = (item: { kind: string; tmdb_id?: number | null; title: string }) =>
  item.kind === "movie" ? (item.tmdb_id ? `https://letterboxd.com/tmdb/${item.tmdb_id}/` : `https://letterboxd.com/search/films/${encodeURIComponent(item.title)}/`) : null;

export const runtimeLabel = (min: number | null | undefined, kind: string) => {
  if (!min) return null;
  const h = Math.floor(min / 60), m = min % 60, t = h ? `${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}` : `${m} min`;
  return kind === "tv" ? `${t} par épisode` : t;
};
