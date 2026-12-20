import { describe, expect, it } from "vitest";
import { type Fetch, posterUrl, tmdbClient } from "../supabase/functions/_shared/tmdb.ts";
import { hasNextPage, letterboxdClient, letterboxdUser, parseDiary, parseFilmPage, parseWatchlist } from "../supabase/functions/_shared/letterboxd.ts";
import { aired, awaited, coming, newEpisodes, letterboxdUrl, nextSeason, runtimeLabel, seriesStatus, servicesOf, titleOf, titles, whereLabel, whereToWatch } from "../supabase/functions/_shared/watch.ts";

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
  last_episode_to_air: { season_number: 1, episode_number: 8, name: "La relève", air_date: "2022-02-28" },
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
    expect(d.last_episode).toEqual({ season: 1, episode: 8, name: "La relève", air_date: "2022-02-28" });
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

describe("the title shown, and the seasons to come", () => {
  it("the original title first, unless it is in another alphabet", () => {
    expect(titles({ title: "La grande traversée", original_title: "The Long Crossing" })).toEqual({ main: "The Long Crossing", other: "La grande traversée" });
    expect(titles({ title: "Incendies", original_title: "Incendies" })).toEqual({ main: "Incendies", other: null });
    expect(titles({ title: "L'Été d'Amélie", original_title: "L'été d'Amélie" })).toEqual({ main: "L'été d'Amélie", other: null });
    expect(titles({ title: "Le Voyage de Chihiro", original_title: "千と千尋の神隠し" })).toEqual({ main: "Le Voyage de Chihiro", other: "千と千尋の神隠し" });
    expect(titleOf({ title: "Sans fiche", original_title: null })).toBe("Sans fiche");
  });
  it("a series waits for a season marked to watch, or for its first one", () => {
    const today = "2026-12-19";
    const seen = [{ number: 1, air_date: "2022-01-10", seen_at: "x" }, { number: 2, air_date: "2027-01-08", seen_at: null }];
    expect(coming(seen, today).map((s) => s.number)).toEqual([2]);
    expect(awaited(seen, today)).toBeUndefined(); // not marked: the daily refresh brings it back when it is out
    expect(awaited([seen[0], { ...seen[1], wanted_at: "t" }], today)?.number).toBe(2);
    expect(awaited([{ number: 1, air_date: "2027-03-01", seen_at: null }], today)?.number).toBe(1); // nothing out yet
    expect(awaited([{ number: 1, air_date: "2022-01-10", seen_at: null }, { number: 2, air_date: null, seen_at: null, wanted_at: "t" }], today)).toBeUndefined(); // season 1 first
  });
});

describe("Letterboxd", () => {
  it("reads the diary feed: films only, with their TMDB number and the day", () => {
    const xml = `<rss><channel><item><title>Lighthouse, 2019 - ★★★★</title><letterboxd:watchedDate>2026-12-18</letterboxd:watchedDate>
      <letterboxd:filmTitle><![CDATA[Lighthouse & co]]></letterboxd:filmTitle><letterboxd:filmYear>2019</letterboxd:filmYear>
      <letterboxd:memberRating>4.0</letterboxd:memberRating><tmdb:movieId>504</tmdb:movieId></item>
      <item><title>A list</title><description>…</description></item></channel></rss>`;
    expect(parseDiary(xml)).toEqual([{ tmdb_id: 504, title: "Lighthouse & co", year: 2019, watched_on: "2026-12-18", rating: 4 }]);
  });
  it("reads a watchlist page and a film's page", () => {
    const page = `<li class="poster-container"><div class="react-component" data-item-slug="the-long-crossing" data-item-link="/film/the-long-crossing/"></div></li>
      <li><div class="poster film-poster" data-film-slug="night-shift-2022" data-target-link="/film/night-shift-2022/"></div></li><a class="next" href="/x/watchlist/page/2/">`;
    expect(parseWatchlist(page)).toEqual(["the-long-crossing", "night-shift-2022"]);
    expect(hasNextPage(page)).toBe(true);
    expect(parseFilmPage(`<body class="film" data-tmdb-id="501" data-tmdb-type="movie">`)).toEqual({ tmdb_id: 501, kind: "movie" });
    expect(parseFilmPage(`<a href="https://www.themoviedb.org/tv/502/" class="micro-button">TMDB</a>`)).toEqual({ tmdb_id: 502, kind: "tv" });
    expect(parseFilmPage(`<body>`)).toBeNull();
  });
  it("takes the user name however it is given", () => {
    expect(letterboxdUser("@alex_f")).toBe("alex_f");
    expect(letterboxdUser("https://letterboxd.com/alex_f/films/")).toBe("alex_f");
    expect(letterboxdUser("alex f")).toBeNull();
  });
  it("a whole watchlist, a page at a time; a profile not found is said", async () => {
    const asked: string[] = [];
    const lb = letterboxdClient(async (url) => {
      asked.push(url);
      if (url.includes("/nobody/")) return { ok: false, status: 404, text: async () => "" };
      return { ok: true, status: 200, text: async () => (url.endsWith("/page/2/") ? `<div data-film-slug="b">` : `<div data-film-slug="a"><a class="next">`) };
    });
    expect(await lb.watchlist("alex")).toEqual(["a", "b"]);
    expect(asked).toEqual(["https://letterboxd.com/alex/watchlist/", "https://letterboxd.com/alex/watchlist/page/2/"]);
    await expect(lb.diary("nobody")).rejects.toThrow("n'existe pas");
  });
});

describe("a new episode", () => {
  const ep = (season: number, episode: number, name: string | null = null) => ({ season, episode, name });
  it("says what came out since the last look, never on the first one", () => {
    expect(newEpisodes(null, ep(1, 3))).toBeNull();
    expect(newEpisodes(ep(1, 3), ep(1, 3))).toBeNull();
    expect(newEpisodes(ep(1, 3), ep(1, 4, "Le retour"))).toBe("Saison 1, épisode 4 : Le retour");
    expect(newEpisodes(ep(1, 3), ep(1, 4, "Épisode 4"))).toBe("Saison 1, épisode 4"); // a name that says nothing more
    expect(newEpisodes(ep(1, 8), ep(2, 1))).toBe("Saison 2, épisode 1");
    expect(newEpisodes(ep(1, 8), ep(2, 10))).toBe("Saison 2, épisodes 1 à 10"); // a whole season at once
    expect(newEpisodes(ep(2, 3), ep(2, 6))).toBe("Saison 2, épisodes 4 à 6");
    expect(newEpisodes(ep(2, 3), ep(1, 9))).toBeNull(); // TMDB going back is not news
  });
});
