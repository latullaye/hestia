import { describe, expect, it } from "vitest";
import { type Fetch, posterUrl, tmdbClient } from "../supabase/functions/_shared/tmdb.ts";
import { aired, letterboxdUrl, nextSeason, runtimeLabel, seriesStatus, servicesOf, whereLabel, whereToWatch } from "../supabase/functions/_shared/watch.ts";

// TMDB's answers, as it gives them (trimmed), for a fictional film and series
const FILM = {
  id: 101, title: "The Long Crossing", original_title: "The Long Crossing", release_date: "2024-03-01", runtime: 155, poster_path: "/p.jpg",
  overview: "English overview", vote_average: 7.84, vote_count: 900, genres: [{ id: 1, name: "Science-Fiction" }, { id: 2, name: "Aventure" }],
  credits: { crew: [{ job: "Director", name: "Réalisatrice Une" }, { job: "Writer", name: "X" }], cast: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }] },
  translations: { translations: [
    { iso_639_1: "fr", iso_3166_1: "FR", data: { title: "La Longue Traversée", overview: "Résumé de France" } },
    { iso_639_1: "fr", iso_3166_1: "CA", data: { title: "La grande traversée", overview: "" } },
  ] },
  "watch/providers": { results: { CA: { link: "https://www.themoviedb.org/movie/101/watch?locale=CA", flatrate: [{ provider_name: "Crave" }], rent: [{ provider_name: "Apple TV" }], buy: [{ provider_name: "Apple TV" }] } } },
};
const SERIES = {
  id: 202, name: "Night Shift", original_name: "Night Shift", first_air_date: "2022-01-10", episode_run_time: [45], status: "Returning Series",
  created_by: [{ name: "Créateur" }], credits: { cast: [] }, genres: [], vote_count: 0,
  seasons: [{ season_number: 0, name: "Spéciaux" }, { season_number: 1, name: "Saison 1", episode_count: 8, air_date: "2022-01-10" }, { season_number: 2, name: "Saison 2", episode_count: 8, air_date: "2099-01-01" }],
  "watch/providers": { results: { US: { flatrate: [{ provider_name: "Netflix" }] } } },
};

function fakeFetch(seen: string[]): Fetch {
  return async (url, init) => {
    seen.push(`${url} ${init?.headers?.authorization ?? ""}`);
    const u = new URL(url);
    const body = u.pathname.endsWith("/search/multi") ? { results: [{ media_type: "person", id: 9, name: "Quelqu'un" }, { media_type: "movie", id: 101, title: "La grande traversée", release_date: "2024-03-01" }, { media_type: "tv", id: 202, name: "Night Shift", first_air_date: "2022-01-10" }] }
      : u.pathname.endsWith("/movie/101") ? FILM : u.pathname.endsWith("/tv/202") ? SERIES : null;
    return { ok: !!body, status: body ? 200 : 404, json: async () => body };
  };
}

describe("TMDB", () => {
  it("searches films and series, not people, in the French of Québec", async () => {
    const seen: string[] = [];
    const found = await tmdbClient("0123456789abcdef0123456789abcdef", fakeFetch(seen)).search("traversée");
    expect(found.map((f) => [f.kind, f.tmdb_id, f.title, f.year])).toEqual([["movie", 101, "La grande traversée", 2024], ["tv", 202, "Night Shift", 2022]]);
    expect(seen[0]).toContain("language=fr-CA");
    expect(seen[0]).toContain("api_key="); // a v3 key goes in the address…
  });
  it("keeps what matters of a film: Québec's title, France's summary when Québec has none, who made it, where to watch in Canada", async () => {
    const seen: string[] = [];
    const d = await tmdbClient("eyJ.a.b", fakeFetch(seen)).details("movie", 101);
    expect(seen[0]).toContain("Bearer eyJ.a.b"); // …a v4 token in the header
    expect(seen[0]).not.toContain("api_key");
    expect(d).toMatchObject({ title: "La grande traversée", overview: "Résumé de France", year: 2024, runtime: 155, rating: 7.8, genres: ["Science-Fiction", "Aventure"],
      credits: "De Réalisatrice Une · Avec A, B, C", providers: { flatrate: ["Crave"], rent: ["Apple TV"], buy: ["Apple TV"] } });
    expect(servicesOf(d.providers)).toEqual(["crave"]);
  });
  it("a series: its seasons without the specials; nothing in Canada is nothing to stream", async () => {
    const d = await tmdbClient("k", fakeFetch([])).details("tv", 202);
    expect(d.seasons.map((s) => s.number)).toEqual([1, 2]);
    expect(d).toMatchObject({ runtime: 45, tmdb_status: "Returning Series", rating: null, credits: "De Créateur", providers: { flatrate: [], link: null } });
    expect(servicesOf(d.providers)).toEqual([]);
  });
  it("says when the key is refused", async () => {
    const no: Fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
    await expect(tmdbClient("k", no).search("x")).rejects.toThrow("TMDB refuse la clé");
    expect(posterUrl("/p.jpg", "w185")).toBe("https://image.tmdb.org/t/p/w185/p.jpg");
    expect(posterUrl(null)).toBeNull();
  });
});

describe("where to watch, and how far along", () => {
  const today = "2026-12-19";
  const seasons = [{ number: 1, air_date: "2022-01-10", seen_at: "x" }, { number: 2, air_date: "2023-01-10", seen_at: null }, { number: 3, air_date: "2099-01-01", seen_at: null }];
  it("on a service, to download, downloaded, or not known yet", () => {
    expect(whereLabel(whereToWatch({ kind: "movie", title: "x", services: ["netflix", "crave"], checked_at: "t" }))).toBe("Sur Netflix et Crave");
    expect(whereLabel(whereToWatch({ kind: "movie", title: "x", services: [], checked_at: "t" }))).toBe("À télécharger");
    expect(whereLabel(whereToWatch({ kind: "movie", title: "x", services: [], checked_at: "t", downloaded_at: "t" }))).toBe("Téléchargé");
    expect(whereLabel(whereToWatch({ kind: "movie", title: "x", services: [] }))).toBe("Disponibilité à vérifier");
    // a film added without its TMDB page, downloaded all the same
    expect(whereLabel(whereToWatch({ kind: "movie", title: "x", downloaded_at: "t" }))).toBe("Téléchargé");
    // a series is downloaded when every season out is (or was seen)
    expect(whereToWatch({ kind: "tv", title: "x", checked_at: "t" }, [{ number: 1, air_date: "2022-01-10", seen_at: "x" }, { number: 2, air_date: "2023-01-10", downloaded_at: "t" }])).toEqual({ kind: "download", done: true });
    expect(whereToWatch({ kind: "tv", title: "x", checked_at: "t" }, seasons)).toEqual({ kind: "download", done: false });
  });
  it("a series: seasons out, the next one, its status", () => {
    expect(aired(seasons, today).map((s) => s.number)).toEqual([1, 2]);
    expect(nextSeason(seasons, today)?.number).toBe(2);
    expect(seriesStatus(seasons, today)).toBe("en_cours");
    expect(seriesStatus(seasons.map((s) => ({ ...s, seen_at: null })), today)).toBe("a_voir");
    expect(seriesStatus(seasons.map((s) => ({ ...s, seen_at: "x" })), today)).toBe("vu"); // the season to come does not count
  });
  it("Letterboxd for films only, by their TMDB number", () => {
    expect(letterboxdUrl({ kind: "movie", tmdb_id: 101, title: "x" })).toBe("https://letterboxd.com/tmdb/101/");
    expect(letterboxdUrl({ kind: "movie", tmdb_id: null, title: "Un film à moi" })).toBe("https://letterboxd.com/search/films/Un%20film%20%C3%A0%20moi/");
    expect(letterboxdUrl({ kind: "tv", tmdb_id: 202, title: "x" })).toBeNull();
    expect(runtimeLabel(155, "movie")).toBe("2 h 35");
    expect(runtimeLabel(45, "tv")).toBe("45 min par épisode");
  });
});
