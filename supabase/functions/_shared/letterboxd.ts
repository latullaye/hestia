// Letterboxd (https://letterboxd.com), read without an API: Letterboxd gives its API to approved apps only. What a public
// profile shows is enough: the diary's RSS feed (each film logged, with its TMDB number and the day it was seen) and the
// watchlist's pages (each film's name on Letterboxd, whose own page gives its TMDB number). Nothing is written there: a
// film seen in Hestia opens its Letterboxd page (watch.ts letterboxdUrl). Plain TypeScript: fetch is given, so the
// tests answer in Letterboxd's place.

export type TextFetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export type Logged = { tmdb_id: number; title: string; year: number | null; watched_on: string | null; rating: number | null };

const SITE = "https://letterboxd.com";
export const isLetterboxdUser = (u: string) => /^[A-Za-z0-9_]{1,40}$/.test(u);

// "@alex", "letterboxd.com/alex/", "https://boxd.it/…" is not a name: the user name alone, or null
export function letterboxdUser(input: string): string | null {
  const s = input.trim().replace(/^@/, "");
  const m = s.match(/letterboxd\.com\/([A-Za-z0-9_]+)/i);
  const u = m ? m[1] : s.replace(/\/+$/, "");
  return isLetterboxdUser(u) ? u : null;
}

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).trim();
const tag = (item: string, name: string) => {
  const m = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : null;
};

// The diary feed: the films logged (a list or a review of a list has no film, and is left out)
export function parseDiary(xml: string): Logged[] {
  const out: Logged[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = m[1], tmdb = Number(tag(item, "tmdb:movieId"));
    if (!tmdb) continue;
    const date = tag(item, "letterboxd:watchedDate"), year = Number(tag(item, "letterboxd:filmYear")), rating = Number(tag(item, "letterboxd:memberRating"));
    out.push({ tmdb_id: tmdb, title: tag(item, "letterboxd:filmTitle") ?? tag(item, "title") ?? "?", year: year || null,
      watched_on: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, rating: rating || null });
  }
  return out;
}

// A watchlist page: the films' names on Letterboxd (the markup has changed over the years: both ways are read)
export function parseWatchlist(html: string): string[] {
  const slugs = new Set<string>();
  for (const m of html.matchAll(/data-(?:film|item)-slug="([a-z0-9-]+)"/g)) slugs.add(m[1]);
  for (const m of html.matchAll(/data-(?:target|item)-link="\/film\/([a-z0-9-]+)\/"/g)) slugs.add(m[1]);
  return [...slugs];
}
export const hasNextPage = (html: string) => /class="next"/.test(html);

// A film's page: its TMDB number (and whether TMDB calls it a film or a series: a mini-series sometimes is on Letterboxd)
export function parseFilmPage(html: string): { tmdb_id: number; kind: "movie" | "tv" } | null {
  const body = html.match(/data-tmdb-id="(\d+)"[^>]*?data-tmdb-type="(movie|tv)"/) ?? html.match(/data-tmdb-type="(movie|tv)"[^>]*?data-tmdb-id="(\d+)"/);
  if (body) return body[1] === "movie" || body[1] === "tv" ? { tmdb_id: Number(body[2]), kind: body[1] } : { tmdb_id: Number(body[1]), kind: body[2] as "movie" | "tv" };
  const link = html.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
  return link ? { tmdb_id: Number(link[2]), kind: link[1] as "movie" | "tv" } : null;
}

export function letterboxdClient(fetcher: TextFetch) {
  async function get(path: string): Promise<string> {
    const r = await fetcher(`${SITE}${path}`, { headers: { accept: "text/html,application/rss+xml", "user-agent": "Hestia (home app)" } });
    if (r.status === 404) throw new Error("Ce profil Letterboxd n'existe pas (ou il est privé)");
    if (!r.ok) throw new Error(`Letterboxd ne répond pas (${r.status})`);
    return r.text();
  }
  return {
    diary: async (user: string) => parseDiary(await get(`/${user}/rss/`)),
    // The whole watchlist, a page at a time (28 films each), at most `pages`
    async watchlist(user: string, pages = 10): Promise<string[]> {
      const all: string[] = [];
      for (let p = 1; p <= pages; p++) {
        const html = await get(`/${user}/watchlist/${p > 1 ? `page/${p}/` : ""}`);
        all.push(...parseWatchlist(html));
        if (!hasNextPage(html)) break;
      }
      return [...new Set(all)];
    },
    film: async (slug: string) => parseFilmPage(await get(`/film/${slug}/`)),
  };
}
export type Letterboxd = ReturnType<typeof letterboxdClient>;

// Hestia → Letterboxd, the way Letterboxd allows it: a file to import (letterboxd.com/import for what was seen, the
// watchlist's own import for what is to watch). Its columns are those Letterboxd reads; the TMDB number makes the match
// sure. Films only (Letterboxd has no series).
type Exportable = { kind: string; tmdb_id?: number | null; title: string; original_title?: string | null; year?: number | null; watched_on?: string | null };
const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function letterboxdCsv(items: Exportable[], seen: boolean): string {
  const rows = items.filter((i) => i.kind === "movie").map((i) => {
    const title = i.original_title || i.title;
    return seen ? [i.tmdb_id ?? "", title, i.year ?? "", i.watched_on ?? ""] : [i.tmdb_id ?? "", title, i.year ?? ""];
  });
  const head = seen ? ["tmdbID", "Title", "Year", "WatchedDate"] : ["tmdbID", "Title", "Year"];
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
