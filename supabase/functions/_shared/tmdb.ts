// The Movie Database (https://www.themoviedb.org): finding a film or a series, and what it is (in French, as Québec says
// it when TMDB knows), with where it can be watched in Canada (TMDB's providers, from JustWatch). The key is a secret of
// the functions (TMDB_API_KEY: the v3 key, or the v4 read access token), never in the app. Plain TypeScript: fetch is
// given, so the tests answer in TMDB's place.

export type Kind = "movie" | "tv";
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

// A result of a search
export type Found = { kind: Kind; tmdb_id: number; title: string; original_title: string | null; year: number | null; poster_path: string | null; overview: string | null };
export type Providers = { flatrate: string[]; rent: string[]; buy: string[]; link: string | null };
export type SeasonInfo = { number: number; name: string | null; episode_count: number | null; air_date: string | null };
export type EpisodeInfo = { season: number; episode: number; name: string | null; air_date: string | null };
// What the server keeps of a film or a series
export type Details = Found & {
  runtime: number | null; genres: string[]; credits: string | null; rating: number | null; tmdb_status: string | null;
  seasons: SeasonInfo[]; providers: Providers | null;
  last_episode?: EpisodeInfo | null; // a series: the last one out
};

const API = "https://api.themoviedb.org/3";
const LANG = "fr-CA";
export const posterUrl = (path: string | null | undefined, size: "w92" | "w185" | "w342" | "w500" = "w342") => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);

const yearOf = (d: unknown) => (typeof d === "string" && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// The French of Québec first, then of France, then what TMDB gives (the original, or English)
function inFrench(d: any, kind: Kind): { title: string | null; overview: string | null } {
  const tr: any[] = d?.translations?.translations ?? [];
  const pick = (lang: string, region: string) => tr.find((t) => t.iso_639_1 === lang && t.iso_3166_1 === region)?.data ?? null;
  const ca = pick("fr", "CA"), fr = pick("fr", "FR"), key = kind === "movie" ? "title" : "name";
  return { title: text(ca?.[key]) ?? text(fr?.[key]) ?? text(d?.[key]), overview: text(ca?.overview) ?? text(fr?.overview) ?? text(d?.overview) };
}

function names(xs: unknown): string[] {
  return Array.isArray(xs) ? [...new Set(xs.map((x: any) => text(x?.provider_name)).filter((x): x is string => !!x))] : [];
}

export function tmdbClient(key: string, fetcher: Fetch): { search(query: string, kind?: Kind): Promise<Found[]>; details(kind: Kind, id: number): Promise<Details> } {
  const bearer = key.includes(".");  // a v4 token is a JWT; a v3 key is 32 hex digits
  async function get(path: string, params: Record<string, string> = {}) {
    const q = new URLSearchParams({ language: LANG, ...params, ...(bearer ? {} : { api_key: key }) });
    const r = await fetcher(`${API}${path}?${q}`, { headers: { accept: "application/json", ...(bearer ? { authorization: `Bearer ${key}` } : {}) } });
    if (!r.ok) throw new Error(r.status === 401 ? "TMDB refuse la clé (TMDB_API_KEY)" : `TMDB ${r.status}`);
    return r.json();
  }
  return {
    async search(query, kind) {
      const q = query.trim();
      if (!q) return [];
      const d = await get(kind ? `/search/${kind}` : "/search/multi", { query: q, include_adult: "false", region: "CA" });
      return (d?.results ?? []).map((x: any) => {
        const k: Kind | null = kind ?? (x.media_type === "movie" || x.media_type === "tv" ? x.media_type : null);
        if (!k) return null; // a person
        return { kind: k, tmdb_id: x.id, title: text(k === "movie" ? x.title : x.name) ?? "?", original_title: text(k === "movie" ? x.original_title : x.original_name),
          year: yearOf(k === "movie" ? x.release_date : x.first_air_date), poster_path: text(x.poster_path), overview: text(x.overview) } as Found;
      }).filter((x: Found | null): x is Found => !!x).slice(0, 10);
    },
    async details(kind, id) {
      const d = await get(`/${kind}/${id}`, { append_to_response: "credits,watch/providers,translations" });
      const fr = inFrench(d, kind);
      const ca = d?.["watch/providers"]?.results?.CA;
      const crew: any[] = d?.credits?.crew ?? [], cast: any[] = d?.credits?.cast ?? [];
      const makers = kind === "movie" ? crew.filter((p) => p.job === "Director").map((p) => p.name) : (d?.created_by ?? []).map((p: any) => p.name);
      const actors = cast.slice(0, 3).map((p) => p.name);
      const credits = [makers.length ? `De ${makers.slice(0, 2).join(" et ")}` : "", actors.length ? `Avec ${actors.join(", ")}` : ""].filter(Boolean).join(" · ") || null;
      return {
        kind, tmdb_id: id, title: fr.title ?? "?", original_title: text(kind === "movie" ? d?.original_title : d?.original_name),
        year: yearOf(kind === "movie" ? d?.release_date : d?.first_air_date), poster_path: text(d?.poster_path), overview: fr.overview,
        runtime: kind === "movie" ? (d?.runtime || null) : (d?.episode_run_time?.[0] || null),
        genres: (d?.genres ?? []).map((g: any) => text(g?.name)).filter(Boolean),
        credits, rating: typeof d?.vote_average === "number" && d.vote_count > 0 ? Math.round(d.vote_average * 10) / 10 : null,
        tmdb_status: kind === "tv" ? text(d?.status) : null,
        seasons: kind === "tv" ? (d?.seasons ?? []).filter((s: any) => s.season_number > 0)
          .map((s: any) => ({ number: s.season_number, name: text(s.name), episode_count: s.episode_count ?? null, air_date: text(s.air_date) })) : [],
        last_episode: kind === "tv" && d?.last_episode_to_air?.season_number != null
          ? { season: d.last_episode_to_air.season_number, episode: d.last_episode_to_air.episode_number, name: text(d.last_episode_to_air.name), air_date: text(d.last_episode_to_air.air_date) } : null,
        providers: ca ? { flatrate: names([...(ca.flatrate ?? []), ...(ca.ads ?? []), ...(ca.free ?? [])]), rent: names(ca.rent), buy: names(ca.buy), link: text(ca.link) } : { flatrate: [], rent: [], buy: [], link: null },
      };
    },
  };
}
