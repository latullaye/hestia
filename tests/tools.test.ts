// The tools of the MCP server and the intercom, run against the throwaway database of scripts/test-db.sh
// (npm run test:tools). The family is the fictional one of scripts/test-db.sql.
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMembers, makeDb, type Db } from "../supabase/functions/_shared/db.ts";
import { anthropicTools, instructions, runTool, tools, toolsFor, type Ctx } from "../supabase/functions/_shared/registry.ts";
import { intercomScopes } from "../supabase/functions/_shared/tools.ts";
import { inventoryContext } from "../supabase/functions/_shared/tools-places.ts";
import { notebookNotices } from "../supabase/functions/_shared/notebook-reminders.ts";
import { act, buttons, type Shown } from "../supabase/functions/_shared/notify-actions.ts";
import { addDays, nextDate, partsIn } from "../supabase/functions/_shared/time.ts";
import { enrich, syncLetterboxd } from "../supabase/functions/_shared/watch-sync.ts";

const host = process.env.HESTIA_TEST_PG_HOST, port = Number(process.env.HESTIA_TEST_PG_PORT);
const sql = postgres({ host, port, database: "hestia", username: "postgres", prepare: false, onnotice: () => {} });
let db: Db, c: Ctx, sam: Ctx, kiosk: Ctx;
const tz = "America/Toronto";
const today = partsIn(Date.now(), tz).day;
const run = async (ctx: Ctx, name: string, args: unknown = {}) => {
  const r = await runTool(name, args, ctx);
  return r;
};
const ok = async (ctx: Ctx, name: string, args: unknown = {}) => {
  const r = await run(ctx, name, args);
  expect(r.error, r.text).toBe(false);
  return r.text;
};

beforeAll(async () => {
  db = makeDb(sql);
  const members = await loadMembers(db);
  const base = { db, tz, now: () => Date.now(), members };
  c = { ...base, actor: members.find((m) => m.name === "Alex")!, via: "mcp" };
  sam = { ...base, actor: members.find((m) => m.name === "Sam")!, via: "intercom" };
  kiosk = { ...base, actor: null, via: "intercom" };
});
afterAll(() => sql.end());

// TMDB, answered here (fictional titles): a film on Crave, a series nowhere in Canada, and two films of the same name
const fakeTmdb = {
  async search(query: string) {
    const all = [
      { kind: "movie" as const, tmdb_id: 501, title: "La grande traversée", original_title: "The Long Crossing", year: 2024, poster_path: "/a.jpg", overview: null },
      { kind: "tv" as const, tmdb_id: 502, title: "Quart de nuit", original_title: "Night Shift", year: 2022, poster_path: null, overview: null },
      { kind: "movie" as const, tmdb_id: 503, title: "Le Phare", original_title: "The Lighthouse", year: 1999, poster_path: null, overview: null },
      { kind: "movie" as const, tmdb_id: 504, title: "Le Phare", original_title: "Lighthouse", year: 2019, poster_path: null, overview: null },
    ];
    const q = query.toLowerCase();
    return all.filter((f) => f.title.toLowerCase().includes(q) || f.original_title.toLowerCase().includes(q));
  },
  async details(kind: "movie" | "tv", id: number) {
    const base = (await fakeTmdb.search("")).find((f) => f.tmdb_id === id)!;
    return { ...base, kind, runtime: kind === "tv" ? 45 : 120, genres: ["Drame"], credits: "De Quelqu'un", rating: 7.5, tmdb_status: kind === "tv" ? "Returning Series" : null,
      seasons: kind === "tv" ? [{ number: 1, name: "Saison 1", episode_count: 8, air_date: "2022-01-10" }, { number: 2, name: "Saison 2", episode_count: 8, air_date: "2023-01-10" },
        { number: 3, name: "Saison 3", episode_count: null, air_date: "2099-01-01" }] : [],
      providers: id === 501 ? { flatrate: ["Crave"], rent: [], buy: [], link: null } : { flatrate: [], rent: ["Apple TV"], buy: [], link: null } };
  },
};

describe("registry", () => {
  it("has unique, well-formed tools", () => {
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const t of anthropicTools()) {
      expect(t.name).toMatch(/^[a-z_]{3,64}$/);
      expect(t.input_schema.type).toBe("object");
    }
  });
  it("gives instructions with the members and the lists", async () => {
    const text = await instructions(c);
    expect(text).toContain("Alex");
    expect(text).toContain("Épicerie");
    expect(text).toContain("toujours accompagné");
  });
  it("rejects bad arguments and unknown tools without throwing", async () => {
    expect((await run(c, "nope")).error).toBe(true);
    expect((await run(c, "evenement_ajouter", { titre: "x" })).error).toBe(true);
  });
});

describe("films and series", () => {
  it("adds an idea found in TMDB, with where to watch it, once", async () => {
    const tc = { ...c, tmdb: fakeTmdb };
    const text = await ok(tc, "film_ajouter", { titre: "traversée", idee_de: "Sam" });
    expect(text).toMatch(/^Ajouté : \*\*The Long Crossing\*\* « La grande traversée » \(film, 2024, 2 h\) · Sur Crave · idée de Sam/); // the original title first
    expect(await ok(tc, "film_ajouter", { titre: "La grande traversée" })).toBe("La grande traversée est déjà dans la liste (à voir).");
    const row = await db.one(`select genres, services, checked_at is not null as checked, updated_via from public.watch_items where tmdb_id = 501`);
    expect(row).toMatchObject({ genres: ["Drame"], services: ["crave"], checked: true, updated_via: "system" });
    const log = await db.one(`select via, action, actor_id from public.activity_log where entity_type = 'watch_items' and label = 'La grande traversée'`);
    expect(log).toMatchObject({ via: "mcp", action: "create", actor_id: c.actor!.id });
  });
  it("asks which one when two match, then takes the one given", async () => {
    const tc = { ...sam, tmdb: fakeTmdb };
    const two = await run(tc, "film_ajouter", { titre: "Le Phare" });
    expect(two.error).toBe(true);
    expect(two.text).toContain("Le Phare (film, 1999) [tmdb 503] ; Le Phare (film, 2019) [tmdb 504]");
    expect(await ok(tc, "film_ajouter", { titre: "Le Phare", annee: 2019 })).toContain("**Lighthouse** « Le Phare » (film, 2019, 2 h) · À télécharger");
  });
  it("a series: seasons seen in order, downloaded, seen; a film seen gives its Letterboxd page", async () => {
    const tc = { ...kiosk, tmdb: fakeTmdb };
    expect(await ok(tc, "film_ajouter", { titre: "quart de nuit", type: "serie" })).toContain("prochaine : saison 1 (0/2 vues)");
    expect(await ok(tc, "film_modifier", { film: "quart de nuit", saison: 1 })).toBe("Night Shift : saison 1 vue.");
    expect(await ok(tc, "films", { ou: "a_telecharger" })).toMatch(/Quart de nuit.+À télécharger · en cours · prochaine : saison 2 \(1\/2 vues\)/);
    await ok(tc, "film_modifier", { film: "quart de nuit", telecharge: true, saison: 2 });
    expect(await ok(tc, "films", { ou: "pret" })).toContain("Night Shift** « Quart de nuit » (série, 2022, 45 min par épisode) · Téléchargé");
    await ok(tc, "film_modifier", { film: "quart de nuit", saison: 2 });
    expect((await db.one(`select status from public.watch_items where tmdb_id = 502`))!.status).toBe("vu");
    // a season not out yet, to watch: the series waits in "coming soon", in the list of what is to watch
    expect((await run(tc, "film_modifier", { film: "night shift", saison_a_voir: 2 })).text).toContain("pas annoncée comme à venir (à venir : 3)");
    expect(await ok(tc, "film_modifier", { film: "night shift", saison_a_voir: 3 })).toBe("Night Shift : saison 3 à voir quand elle sortira.");
    expect(await ok(tc, "films")).toMatch(/Night Shift.+vu le .+à venir : saison 3 le 2099-01-01, marquée à voir/);
    expect(await ok(c, "film_modifier", { film: "traversée", statut: "vu" })).toBe("The Long Crossing : vu. Pour le noter sur Letterboxd : https://letterboxd.com/tmdb/501/");
    expect(await ok(c, "films", { statut: "vu" })).toMatch(/La grande traversée.+vu le \d{4}-\d\d-\d\d/);
    expect(await ok(c, "films")).not.toContain("La grande traversée");
  });
  it("Letterboxd: a film logged there is seen here, the watchlist comes as ideas, once", async () => {
    const alex = (await db.one(`select id from public.members where name = 'Alex'`))!.id;
    await db.exec(`update public.members set letterboxd_user = 'alex_films' where id = $1::uuid`, [alex]);
    const day = today;
    const asked: string[] = [];
    const lb = {
      diary: async (u: string) => { asked.push(`diary ${u}`); return [{ tmdb_id: 504, title: "Lighthouse", year: 2019, watched_on: day, rating: 4 }, { tmdb_id: 999, title: "Pas ici", year: 2000, watched_on: day, rating: null }]; },
      watchlist: async (u: string) => { asked.push(`watchlist ${u}`); return ["the-long-crossing", "a-new-one"]; },
      film: async (slug: string) => { asked.push(`film ${slug}`); return slug === "the-long-crossing" ? { tmdb_id: 501, kind: "movie" as const } : { tmdb_id: 777, kind: "movie" as const }; },
    };
    expect(await syncLetterboxd(db, lb, null)).toEqual({ seen: 1, added: 1, errors: [] });
    expect(asked).toEqual(["diary alex_films", "watchlist alex_films", "film the-long-crossing", "film a-new-one"]);
    const seen = await db.one(`select status, watched_on::text as d from public.watch_items where tmdb_id = 504`);
    expect(seen).toEqual({ status: "vu", d: day });
    const added = await db.one(`select title, proposed_by, letterboxd_slug from public.watch_items where tmdb_id = 777`);
    expect(added).toEqual({ title: "A new one", proposed_by: alex, letterboxd_slug: "a-new-one" });
    const log = await db.all(`select via, action, actor_id from public.activity_log where entity_type = 'watch_items' and via = 'letterboxd' order by id`);
    expect(log.map((l) => `${l.action} ${l.actor_id === alex}`)).toEqual(["update true", "create true"]);
    // the next read: the films already known are not asked again; a film put back "to watch" is not seen again by an old entry
    await db.exec(`update public.watch_items set status = 'a_voir', updated_via = 'app' where tmdb_id = 504`);
    await db.exec(`update public.members set letterboxd_synced_at = now() + interval '3 days' where id = $1::uuid`, [alex]);
    asked.length = 0;
    expect(await syncLetterboxd(db, lb, null)).toEqual({ seen: 0, added: 0, errors: [] });
    expect(asked).toEqual(["diary alex_films", "watchlist alex_films"]);
    // Letterboxd unreachable: said on the person, the rest goes on
    const down = { ...lb, diary: async () => { throw new Error("Letterboxd ne répond pas (403)"); } };
    const mark = () => db.one(`select letterboxd_synced_at::text as at from public.members where id = $1::uuid`, [alex]), before = await mark();
    expect((await syncLetterboxd(db, down, null)).errors).toEqual(["Alex : journal : Letterboxd ne répond pas (403)"]);
    expect((await db.one(`select letterboxd_error from public.members where id = $1::uuid`, [alex]))!.letterboxd_error).toBe("journal : Letterboxd ne répond pas (403)");
    expect(await mark()).toEqual(before); // not read: the next read starts from the same day
    await db.exec(`update public.members set letterboxd_user = 'alex_autre' where id = $1::uuid`, [alex]);
    expect((await mark())!.at).toBeNull(); // another account: its diary from the start
    await db.exec(`update public.members set letterboxd_user = null, letterboxd_synced_at = null, letterboxd_error = null, updated_via = 'system' where id = $1::uuid`, [alex]);
  });
  it("a new episode of a series followed: everyone with an account is told, once", async () => {
    const id = (await db.one(`select id from public.watch_items where tmdb_id = 502`))!.id; // Night Shift: seen, season 3 marked to watch
    let last = { season: 2, episode: 8, name: null as string | null, air_date: "2023-02-28" };
    const tmdb = { ...fakeTmdb, details: async (kind: "movie" | "tv", n: number) => ({ ...(await fakeTmdb.details(kind, n)), last_episode: last }) };
    const told = () => db.all(`select m.name, n.title, n.body from public.notifications n join public.members m on m.id = n.member_id
      where n.kind = 'new_episode' order by m.name`);
    await enrich(db, tmdb, id); // the first look: nothing to compare with
    expect(await told()).toEqual([]);
    last = { season: 3, episode: 1, name: "Le retour", air_date: "2099-01-01" };
    await enrich(db, tmdb, id);
    expect(await told()).toEqual([
      { name: "Alex", title: "Nouvel épisode : Night Shift", body: "Saison 3, épisode 1 : Le retour" },
      { name: "Sam", title: "Nouvel épisode : Night Shift", body: "Saison 3, épisode 1 : Le retour" },
    ]); // not the kiosk, not a child without an account
    await enrich(db, tmdb, id);
    expect(await told()).toHaveLength(2); // the same episode: nothing more
    // a series not followed (dropped) is not told
    await db.exec(`update public.watch_items set status = 'abandonne' where id = $1::uuid`, [id]);
    last = { season: 3, episode: 2, name: null, air_date: "2099-01-08" };
    await enrich(db, tmdb, id);
    expect(await told()).toHaveLength(2);
    await db.exec(`delete from public.notifications where kind = 'new_episode'`);
  });
  it("without TMDB, an idea is kept as typed", async () => {
    expect((await run(c, "film_ajouter", { titre: "Un film sans nom" })).text).toContain("film ou une série");
    const kept = await ok(c, "film_ajouter", { titre: "Un film sans nom", type: "film" });
    expect(kept).toContain("Disponibilité à vérifier · idée de Alex");
    expect(kept).toContain("(TMDB n'est pas configuré : disponibilité inconnue)");
    expect(await ok(c, "film_modifier", { film: "sans nom", retirer: true })).toBe("Un film sans nom est retiré de la liste.");
  });
});

describe("shopping", () => {
  it("adds a new item in the right aisle, and flips a known one back to needed", async () => {
    let text = await ok(kiosk, "courses_ajouter", { articles: [{ nom: "lait d'avoine", rayon: "Boissons", note: "x2" }, { nom: "oeuf" }] });
    expect(text).toContain("Lait d'avoine (x2) → Épicerie, Boissons (nouveau)");
    expect(text).toContain("Œufs → Épicerie"); // known (bought in the SQL tests), singular matches plural
    text = await ok(c, "courses", {});
    expect(text).toMatch(/Boissons : Lait d'avoine \(x2\)/);
    expect(await ok(c, "courses_ajouter", { articles: [{ nom: "Œufs" }] })).toContain("déjà sur la liste");
  });
  it("checks items off and logs who bought them", async () => {
    expect(await ok(sam, "courses_cocher", { articles: ["oeufs", "tofu"] })).toBe("Acheté : Œufs. Pas sur la liste : tofu.");
    const text = await ok(c, "courses_historique", { article: "œufs" });
    expect(text).toContain("acheté 2 fois");
    expect(text).toContain("Sam");
    const log = await db.one(`select via, action, actor_id from public.activity_log where entity_type = 'shopping_items' order by id desc limit 1`);
    expect(log).toMatchObject({ via: "intercom", action: "purchased", actor_id: sam.actor!.id });
  });
  it("creates a list with ordered aisles", async () => {
    const text = await ok(c, "courses_liste_enregistrer", { nom: "Marché", icone: "shopping-basket", rayons: ["Fromager", "Maraîcher"] });
    expect(text).toContain("Fromager, Maraîcher");
    expect(await ok(c, "courses_ajouter", { articles: [{ nom: "Comté", rayon: "fromager" }], liste: "marché" })).toContain("Marché, Fromager");
  });
  it("gives a list the link of the store's own list, and removes it", async () => {
    expect(await ok(c, "courses_liste_enregistrer", { nom: "Marché", lien: "https://example.com/liste" })).toContain("Lien : https://example.com/liste");
    expect(await ok(c, "courses_liste_enregistrer", { nom: "Marché", lien: "" })).not.toContain("Lien");
    expect((await runTool("courses_liste_enregistrer", { nom: "Marché", lien: "pas un lien" }, c)).error).toBe(true);
  });
});

describe("meals", () => {
  it("plans a dinner from the dish list, with who cooks", async () => {
    await ok(c, "plat_enregistrer", { nom: "Spaghetti carbonara", tags: ["pâtes", "rapide"], recette: "1. Cuire les pâtes.\n2. …", favori: true });
    const text = await ok(c, "repas_planifier", { date: "demain", moment: "souper", quoi: "carbonara", cuisine_par: ["moi"] });
    expect(text).toContain("Spaghetti carbonara");
    expect(text).toContain("cuisiné par Alex");
    expect(await ok(c, "plats", { plat: "carbonara" })).toContain("## Recette");
  });
  it("records what a dish is served as and where it comes from", async () => {
    await ok(c, "plat_enregistrer", { nom: "Mousse au chocolat", service: ["dessert"], source: "Carnet de famille" });
    await ok(c, "plat_enregistrer", { nom: "Spaghetti carbonara", service: ["main"] });
    const card = await ok(c, "plats", { plat: "mousse" });
    expect(card).toContain("Service : Dessert");
    expect(card).toContain("Source : Carnet de famille");
    const desserts = await ok(c, "plats", { service: "dessert" });
    expect(desserts).toContain("Mousse au chocolat (Dessert)");
    expect(desserts).not.toContain("carbonara");
    expect(await ok(c, "plats", { plat: "carbonara" })).toContain("Tags : pâtes, rapide"); // untouched by the second call
  });
  it("replaces what was planned, keeps who cooks, and accepts free text", async () => {
    const text = await ok(sam, "repas_planifier", { date: "demain", moment: "souper", quoi: "Chez Lola", type: "restaurant" });
    expect(text).toContain("Chez Lola (hors liste) · resto · cuisiné par Alex");
    expect(text).toContain("remplace : Spaghetti carbonara");
    const meals = await db.all(`select label from public.meal_plan where date = $1::date and slot = 'dinner' and deleted_at is null`, [addDays(today, 1)]);
    expect(meals).toHaveLength(1);
  });
  it("plans a lunch per person and changes only the cook", async () => {
    await ok(c, "repas_planifier", { date: today, moment: "lunch", quoi: "Spaghetti carbonara", type: "restes", pour: ["moi"] });
    await ok(c, "repas_planifier", { date: today, moment: "diner", quoi: "Salade", pour: ["Sam"] });
    const text = await ok(c, "repas", { du: today, au: today });
    expect(text).toContain("Dîner de Alex : Spaghetti carbonara · restes");
    expect(text).toContain("Dîner de Sam : Salade");
    expect(await ok(c, "repas_planifier", { date: today, moment: "souper", cuisine_par: ["nous deux"] })).toContain("Alex, Sam cuisine");
    expect(await ok(c, "repas_retirer", { date: today, moment: "lunch", pour: ["Sam"] })).toContain("Salade");
  });
});

describe("events", () => {
  it("refuses an event for the baby without a caregiver", async () => {
    const r = await run(c, "evenement_ajouter", { titre: "Bébés nageurs", debut: `${addDays(today, 3)} 10:00`, pour: ["Bébé"] });
    expect(r.error).toBe(true);
    expect(r.text).toContain("ne peut pas y aller seul");
    const text = await ok(c, "evenement_ajouter", { titre: "Bébés nageurs", debut: `${addDays(today, 3)} 10:00`, fin: "10:45", pour: ["Bébé"], accompagne_par: ["Sam"] });
    expect(text).toContain("pour Bébé · accompagné par Sam");
    expect(text).toMatch(/10 h–10 h 45/);
  });
  it("runs the approval flow", async () => {
    let text = await ok(c, "evenement_ajouter", { titre: "Soirée jeux", debut: `${addDays(today, 5)} 19:00`, fin: "23:00", pour: ["moi"], approbation: ["Sam"] });
    expect(text).toContain("⏳ en attente de l'accord de Sam");
    expect((await run(c, "evenement_decider", { evenement: "soirée jeux", decision: "approuver" })).text).toContain("C'est à Sam de décider");
    text = await ok(sam, "evenement_decider", { evenement: "soirée jeux", decision: "approuver", commentaire: "Profites-en" });
    expect(text).toContain("Approuvé");
    const n = await db.one(`select title, body from public.notifications where kind = 'approval_decision' order by created_at desc limit 1`);
    expect(n!.body).toContain("Profites-en");
    expect(await ok(c, "agenda", { texte: "jeux" })).not.toContain("⏳");
  });
  it("moves, comments and cancels", async () => {
    expect(await ok(c, "evenement_modifier", { evenement: "soirée jeux", debut: `${addDays(today, 6)} 20:00` })).toMatch(/20 h–21 h/);
    expect(await ok(sam, "evenement_commenter", { evenement: "soirée jeux", texte: "Je garde le petit" })).toContain("Sam : Je garde le petit");
    expect(await ok(c, "evenement_modifier", { evenement: "soirée jeux", annuler: true })).toContain("Annulé");
    expect((await run(c, "evenement_modifier", { evenement: "soirée jeux", lieu: "x" })).error).toBe(true);
  });
  it("adds an all-day event", async () => {
    expect(await ok(c, "evenement_ajouter", { titre: "Visite des grands-parents", debut: addDays(today, 10), fin: addDays(today, 12) })).toContain("(journée)");
  });
});

describe("chores", () => {
  it("lists and ticks today's chores", async () => {
    const text = await ok(c, "taches", {});
    expect(text).toContain("Cuisine");
    expect(await ok(sam, "tache_cocher", { tache: "cuisine" })).toContain("Fait : Cuisine (Sam)");
    expect(await ok(c, "taches", {})).toContain("✅ Cuisine");
    expect(await ok(sam, "tache_cocher", { tache: "cuisine", etat: "a_faire" })).toContain("Remis à faire");
  });
  it("creates rules from plain frequencies", async () => {
    let text = await ok(c, "tache_regle_enregistrer", { titre: "Sortir les poubelles", icone: "trash", pour: ["Alex"], frequence: { type: "weekly", jours_semaine: [3] }, moment: "soir" });
    expect(text).toContain("le mercredi soir");
    text = await ok(c, "tache_regle_enregistrer", { titre: "Laver les vitres", pour: ["Alex"], frequence: { type: "yearly", mois: [5] } });
    expect(text).toContain("en mai, chaque année");
    text = await ok(c, "tache_regle_enregistrer", { regle: "poubelles", frequence: { type: "weekly", jours_semaine: [6], report_jours: 1 }, moment: "journee" });
    expect(text).toContain("le samedi (sinon le lendemain)");
    expect((await run(c, "tache_regle_enregistrer", { titre: "x", frequence: { type: "weekly" } })).text).toContain("Fréquence invalide");
    expect((await run(c, "tache_regle_enregistrer", { titre: "y", icone: "🧹", frequence: { type: "daily" } })).error).toBe(true); // a name of the set, not an emoji
    expect((await db.one(`select emoji from public.chores where title = 'Sortir les poubelles'`))!.emoji).toBe("trash");
    expect(await ok(c, "taches_regles", {})).toContain("Laver les vitres");
    const n = await db.one(`select count(*)::int as n from public.chore_occurrences o join public.chores r on r.id = o.chore_id
      where r.title = 'Sortir les poubelles' and o.deleted_at is null and extract(isodow from o.due_date) <> 6`);
    expect(n!.n).toBe(0);
  });
  it("adds a one-off task for someone else, who is notified", async () => {
    expect(await ok(sam, "tache_ajouter", { titre: "Réparer la poignée", pour: ["Alex"] })).toContain("pour Alex");
    const n = await db.one(`select body from public.notifications where kind = 'task_assigned' order by created_at desc limit 1`);
    expect(n!.body).toContain("Sam : Réparer la poignée");
    expect(await ok(c, "tache_cocher", { tache: "poignée" })).toContain("Fait");
  });
});

describe("a chore put off to another day", () => {
  it("leaves today's list, and is found on its new day", async () => {
    await db.exec(`update public.chore_occurrences o set postponed_to = $1::date + 2, due_until = $1::date + 2 from public.chores r where r.id = o.chore_id and r.title = 'Cuisine' and o.due_date = $1::date`, [today]);
    const count = (text: string) => text.split("\n").filter((l) => l.includes("Cuisine")).length;
    expect(count(await ok(c, "taches", {}))).toBe(0);
    expect(count(await ok(c, "taches", { jour: addDays(today, 2) }))).toBe(2); // its own turn, and the one put off
    await db.exec(`update public.chore_occurrences set postponed_to = null, due_until = due_date where postponed_to is not null`);
  });
});

describe("notification buttons", () => {
  const latest = async (kind: string) => (await db.one(`select id, kind, url, data, action_token from public.notifications where kind = $1 order by created_at desc limit 1`, [kind])) as unknown as Shown & { id: string };
  it("a turn of a rule: Demain puts it off, even if it had been put off to today", async () => {
    const o = (await db.one(`select o.id from public.chore_occurrences o join public.chores r on r.id = o.chore_id where r.title = 'Cuisine' and o.due_date = $1::date + 20`, [today]))!;
    await db.exec(`update public.chore_occurrences set due_date = $2::date - 1, postponed_to = $2::date, due_until = $2::date where id = $1::uuid`, [o.id, today]);
    const [n] = await db.exec(`insert into public.notifications (member_id, kind, title, data) select id, 'chores_evening', 'Tâches', jsonb_build_object('occurrence_ids', jsonb_build_array($1::text)) from public.members where name = 'Alex' returning action_token`, [o.id]);
    expect((await act(db, n.action_token, "tomorrow")).message).toContain("Pour demain");
    const after = (await db.one(`select due_date::text as due, postponed_to::text as on, due_until::text as until from public.chore_occurrences where id = $1::uuid`, [o.id]))!;
    expect(after).toEqual({ due: addDays(today, -1), on: addDays(today, 1), until: addDays(today, 1) });
  });
  it("a new task: Demain, then Fait, from the notification", async () => {
    await ok(sam, "tache_ajouter", { titre: "Arroser les plantes", pour: ["Alex"] });
    const n = await latest("task_assigned");
    expect((await buttons(db, n)).actions?.map((a) => a.action)).toEqual(["done", "tomorrow"]);
    expect((await act(db, n.action_token, "tomorrow")).message).toBe("Pour demain : Arroser les plantes");
    expect((await db.one(`select due_date::text as d from public.chore_occurrences where title = 'Arroser les plantes'`))!.d).toBe(addDays(today, 1));
    expect((await act(db, n.action_token, "done")).message).toBe("Fait : Arroser les plantes");
    const o = await db.one(`select status, done_by, updated_via from public.chore_occurrences where title = 'Arroser les plantes'`);
    expect(o).toMatchObject({ status: "done", done_by: c.actor!.id, updated_via: "app" });
    expect((await act(db, n.action_token, "done")).message).toBe("C'était déjà fait.");
    expect((await db.one(`select read_at is not null as r from public.notifications where id = $1::uuid`, [n.id]))!.r).toBe(true);
  });
  it("an event reminder: the way there, and again in 10 minutes", async () => {
    const e = await db.one(`select id from public.events where deleted_at is null and location is not null limit 1`)
      ?? await db.one(`update public.events set location = '1 rue du Parc, Montréal' where id = (select id from public.events where deleted_at is null limit 1) returning id`);
    await db.exec(`insert into public.notifications (member_id, kind, title, url, data) values ($1::uuid, 'reminder', 'Bientôt', $2, $3::text::jsonb)`,
      [c.actor!.id, `#/event/${e!.id}`, JSON.stringify({ event_id: e!.id })]);
    const n = await latest("reminder");
    const b = await buttons(db, n);
    expect(b.actions?.map((a) => a.action)).toEqual(["directions", "snooze"]);
    expect(b.links?.directions).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/);
    expect((await act(db, n.action_token, "snooze")).message).toMatch(/^Je te le rappelle à \d+ h/);
    const again = await db.one(`select pushed_at, extract(epoch from send_after - now())::int as wait from public.notifications where id = $1::uuid`, [n.id]);
    expect(again!.pushed_at).toBeNull();
    expect(again!.wait).toBeGreaterThan(540);
  });
  it("a trip still open after its time: home at the time given, or just now", async () => {
    const [t] = await db.exec(`insert into public.arrivals (member_id, from_label, left_at, eta, notify_ids, updated_via)
      values ($1::uuid, 'du bureau', now() - interval '60 minutes', now() - interval '25 minutes', '{}', 'system') returning id, eta`, [c.actor!.id]);
    await db.exec(`insert into public.notifications (member_id, kind, title, url, data) values ($1::uuid, 'trip_check', 'Bien arrivé ?', '#/leaving', $2::text::jsonb)`,
      [c.actor!.id, JSON.stringify({ arrival_id: t.id, eta: new Date(t.eta).toISOString() })]);
    await db.exec(`update public.arrivals set eta = eta + interval '10 minutes', updated_via = 'system' where id = $1::uuid`, [t.id]); // changed since
    const n = await latest("trip_check");
    const b = await buttons(db, n);
    expect(b.actions?.map((a) => a.action)).toEqual(["arrived_eta", "arrived_now"]);
    expect(b.actions?.[0].title).toMatch(/^Arrivé vers \d+ h/);
    expect((await act(db, n.action_token, "arrived_eta")).message).toMatch(/^Bienvenue à la maison : arrivée notée à \d+ h/);
    const row = await db.one(`select arrived_at = $2::timestamptz as on_time from public.arrivals where id = $1::uuid`, [t.id, new Date(t.eta).toISOString()]);
    expect(row!.on_time).toBe(true);
    expect(await act(db, n.action_token, "arrived_now")).toMatchObject({ ok: false, message: "Ce trajet était déjà terminé." });
    // A button of the wrong kind of notification is refused
    await db.exec(`insert into public.notifications (member_id, kind, title, url, data) values ($1::uuid, 'arrival', 'x', '#/', '{}')`, [c.actor!.id]);
    expect((await act(db, (await latest("arrival")).action_token, "arrived_now")).status).toBe(400);
  });
  it("someone coming home: see where, or just OK", async () => {
    await db.exec(`insert into public.notifications (member_id, kind, title, url, data) values ($1::uuid, 'arrival', 'Sam rentre', '#/trip/x', '{}')`, [c.actor!.id]);
    const n = await latest("arrival");
    expect(await buttons(db, n)).toMatchObject({ links: { open: "#/trip/x" } });
    expect(await act(db, n.action_token, "seen")).toMatchObject({ ok: true, quiet: true });
    expect((await act(db, n.action_token, "drop_table")).status).toBe(400);
    expect((await act(db, "0".repeat(64), "seen")).status).toBe(404);
  });
});

describe("birthdays, countdowns, overview, log", () => {
  it("adds and completes a birthday", async () => {
    const in5 = addDays(today, 5);
    await ok(c, "anniversaire_enregistrer", { nom: "Mamie Jo", jour: Number(in5.slice(8)), mois: Number(in5.slice(5, 7)) });
    await ok(c, "anniversaire_enregistrer", { nom: "mamie jo", annee: 1950, idees_cadeaux: "un livre" });
    const text = await ok(c, "anniversaires", { jours: 10 });
    expect(text).toMatch(/Mamie Jo \(\d+ ans\)/);
    expect(text).toContain("🎁 un livre");
    // gift ideas follow the gifts' access: not at the kiosk, not through a Claude address without "cadeaux"
    for (const x of [kiosk, { ...c, scopes: ["risques"] as Ctx["scopes"] }]) {
      expect(await ok(x, "anniversaires", { jours: 10 })).toMatch(/Mamie Jo/);
      expect(await ok(x, "anniversaires", { jours: 10 })).not.toContain("un livre");
      expect((await run(x, "anniversaire_enregistrer", { nom: "Mamie Jo", idees_cadeaux: "autre" })).error).toBe(true);
    }
  });
  it("manages countdowns", async () => {
    expect(await ok(c, "decompte_enregistrer", { titre: "Vacances", date: addDays(today, 30), icone: "umbrella" })).toContain("dans 30 jours");
  });
  it("gives the overview", async () => {
    const text = await ok(kiosk, "hestia_aujourdhui");
    for (const part of ["## Événements", "## Repas", "## Tâches du jour", "## Courses", "## Anniversaires", "## Décomptes", "Noël", "Bébés nageurs"]) expect(text).toContain(part);
  });
  it("reads the activity log", async () => {
    const text = await ok(c, "journal", { domaine: "courses", action: "purchased" });
    expect(text).toContain("a acheté « Œufs »");
    expect(text).toContain("via intercom");
  });
});

describe("trips home", () => {
  it("tells when one said it, left, announced and was home", async () => {
    const text = await ok(sam, "trajets");
    expect(text).toContain("## Trajets de Sam");
    expect(text).toMatch(/prévenu \d+ h/);
    expect(text).toMatch(/parti \d+ h/);       // found from the position (scripts/test-db.sql)
    expect(text).toContain("(puis ");           // the time moved after it was first announced
    expect(text).toMatch(/arrivé \d+ h/);
    expect(await ok(c, "trajets", { qui: "Sam" })).toContain("## Trajets de Sam");
    expect((await run(kiosk, "trajets")).error).toBe(true); // whose?
    expect(await ok(c, "trajets", { du: "2020-01-01", au: "2020-01-31" })).toContain("Aucun trajet d'Alex");
  });
});

describe("the family's risks", () => {
  const atKiosk = () => ({ ...c, via: "intercom" as const, place: "kiosk" as const });
  it("are for an adult, never at the kiosk", async () => {
    expect(toolsFor(c).some((t) => t.name === "risques")).toBe(true);
    expect(anthropicTools(atKiosk()).some((t) => t.name === "risques")).toBe(false); // an adult picked on the kiosk
    expect(anthropicTools(kiosk).some((t) => t.name.startsWith("risque") || t.name.startsWith("trousse") || t.name.startsWith("mesure"))).toBe(false);
    const r = await run(atKiosk(), "risques");
    expect([r.error, r.text]).toEqual([true, "Cet outil n'est pas disponible ici."]);
    expect(await instructions(kiosk)).not.toContain("Risques de la famille");
  });
  it("are not on the intercom, which keeps the gifts, and the building with two factors", async () => {
    for (const twoFactors of [true, false]) {
      const phone = { ...sam, scopes: intercomScopes(twoFactors) }, names = toolsFor(phone).map((t) => t.name);
      expect(names.some((n) => /^(risque|mesure|trousse|lien_risques|taxonomie)/.test(n))).toBe(false);
      expect(names).toEqual(expect.arrayContaining(["courses_ajouter", "cadeaux"]));
      expect(names.includes("immeuble")).toBe(twoFactors);
      expect((await run(phone, "risques")).error).toBe(true);
      expect(await instructions(phone)).not.toContain("Risques de la famille");
    }
  });
  it("come through Claude only with a token given them", async () => {
    const token = (scopes: Ctx["scopes"]) => ({ ...c, via: "mcp" as const, scopes });
    expect(toolsFor(token([])).some((t) => t.name.startsWith("risque") || t.name.startsWith("cadeau"))).toBe(false);
    expect(toolsFor(token(["risques"])).some((t) => t.name === "risques")).toBe(true);
    expect(toolsFor(token(["risques"])).some((t) => t.name === "cadeaux")).toBe(false);
    expect((await run(token(["cadeaux"]), "risques")).text).toBe("Cet outil n'est pas disponible ici.");
    expect(await instructions(token([]))).not.toContain("Risques de la famille");
    expect(await instructions(token([]))).not.toContain("cadeaux");
    expect(toolsFor(token([])).some((t) => t.name === "courses")).toBe(true); // the rest of the house stays
  });
  it("leave a line in the access log, read or written, refused or not", async () => {
    const withSource = { ...c, via: "mcp" as const, scopes: ["risques" as const], source: { label: "Ordi", device: "Claude-User", ip: "192.0.2.9" } };
    await ok(withSource, "risques");
    await run({ ...withSource, scopes: [] }, "risques");
    const rows = await db.all(`select kind, via, area, what, device, ip, ok, member_id from private.access_log where kind = 'tool' and ip = '192.0.2.9' order by id`);
    expect(rows).toEqual([{ kind: "tool", via: "mcp", area: "risques", what: "risques · Ordi", device: "Claude-User", ip: "192.0.2.9", ok: true, member_id: c.actor!.id }]);
    await ok(kiosk, "courses");
    expect(await db.one(`select via, device, member_id from private.access_log where kind = 'tool' and what = 'courses' order by id desc limit 1`))
      .toEqual({ via: "intercom", device: null, member_id: null });
  });
  it("list, add and detail risks with the shared engine", async () => {
    expect(await ok(c, "risques")).toContain("R1 · Panne prolongée en hiver");
    expect(await ok(c, "risque_ajouter", { titre: "Hameçonnage", sous_categorie: "num.fraude", p: 3, i: 2 })).toContain("R3 · Hameçonnage");
    expect(await ok(sam, "risque_modifier", { risque: "R3", p: 4 })).toContain("Score actuel : 6 → 8");
    const detail = await ok(c, "risque_detail", { risque: "panne" });
    for (const part of ["## R1 · Panne prolongée en hiver", "Société et infrastructures › Énergie", "- Actuel ajusté :", "M1 · Trousse de 10 jours", "↔".length ? "contagion R2" : ""]) expect(detail).toContain(part);
    expect(await ok(c, "risques")).toMatch(/En dollars sur 5 ans : perte attendue \d[\d,]* k\$, VaR 95 .+, CVaR 95 .+\./);
    expect(await ok(c, "risques", { categorie: "Numérique", vue: "brut" })).toContain("exposition 8");
    expect(await ok(c, "risques", { categorie: "Numérique" })).toContain("En dollars sur 5 ans, ces risques seuls :");
    expect(detail).toContain("### En dollars, vue actuelle");
  });
  it("read the risks in dollars, and a risk's own loss range", async () => {
    const usd = await ok(c, "risques_dollars");
    // A deleted effect stays in the table (soft delete) and counts for nothing: same numbers, not in the sheet
    await db.exec(`insert into public.risk_mitigation_effects (mitigation_id, risk_id, delta_p, delta_i, deleted_at, updated_via)
      select m.id, r.id, -2, -2, now(), 'system' from public.risk_mitigations m, public.risks r where m.code = 1 and r.code = 3`);
    expect(await ok(c, "risques_dollars")).toBe(usd);
    expect(await ok(c, "risque_detail", { risque: "R3" })).not.toContain("Trousse de 10 jours");
    for (const part of ["## Risques en dollars, vue Actuel, sur 5 ans", "- Perte attendue :", "- CVaR 95 :", "Probabilité de perdre plus de 100 k$", "Brut ", "Le stress et la détresse sont suivis dans les points"]) expect(usd).toContain(part);
    expect(await ok(c, "risques_dollars", { vue: "brut", correlation: false })).toContain("vue Brut, sans corrélation");
    expect(await ok(c, "risque_modifier", { risque: "R2", perte_min: 20_000, perte_max: 80_000 })).toContain("Perte si ça arrive : 20 k$ à 80 k$.");
    expect(await ok(c, "risque_detail", { risque: "R2" })).toContain("(fourchette propre au risque)");
    const half = await run(c, "risque_modifier", { risque: "R2", perte_max: null });
    expect([half.error, half.text]).toEqual([true, "Donne les deux bornes de la perte, ou null aux deux pour revenir à l'échelle d'impact."]);
    expect((await run(c, "risque_modifier", { risque: "R2", perte_min: 90_000 })).error).toBe(true);
    expect(await ok(c, "risque_modifier", { risque: "R2", perte_min: null, perte_max: null })).toContain("Perte : selon l'échelle d'impact.");  });
  it("keep a condition out of the dollars, and take a risk's own probability", async () => {
    const before = await ok(c, "risques_dollars");
    await ok(c, "lien_risques_enregistrer", { risque_a: "R2", risque_b: "R1", type: "aggravation", force: 2 });
    expect(await ok(c, "risque_modifier", { risque: "R2", nature: "condition" })).toContain("Nature : condition (pas dans les dollars).");
    const detail = await ok(c, "risque_detail", { risque: "R2" });
    expect(detail).toContain("Nature : condition");
    expect(detail).toContain("Condition : n'entre pas dans les dollars ; aggrave R1.");
    expect(await ok(c, "risques")).toContain("[condition]");
    expect(await ok(c, "risques_dollars")).not.toBe(before);
    expect(await ok(c, "risque_modifier", { risque: "R2", nature: "evenement", probabilite: 10 })).toContain("Probabilité propre : 10 % sur 5 ans.");
    expect(await ok(c, "risque_detail", { risque: "R2" })).toContain("(propre au risque : 10 % au niveau brut)");
    expect((await db.one(`select p_override::text as p from public.risks where code = 2`))?.p).toBe("0.1");
    expect(await ok(c, "risque_modifier", { risque: "R2", probabilite: null })).toContain("Probabilité : selon la cote P.");
    await ok(c, "lien_risques_enregistrer", { risque_a: "R2", risque_b: "R1", type: "aggravation", retirer: true });
    expect(await ok(c, "risques_dollars")).toBe(before);
  });
  it("plan measures: gain, status, effects, links", async () => {
    expect(await ok(c, "mesure_ajouter", { titre: "Clé de sécurité", responsables: ["nous deux"], echeance: addDays(today, -3), effets: [{ risque: "R3", p: -2 }] }))
      .toContain("M2 · Clé de sécurité (gain -4");
    const plan = await ok(c, "mesures", { en_retard: true });
    expect(plan).toMatch(/M2 · Clé de sécurité — À faire · gain CVaR −\d+ k\$, perte attendue −\d+ k\$, -4 pts/);
    expect(plan).toContain("CVaR 95 sur 5 ans");
    expect(plan).toContain("(en retard)");
    expect(await ok(sam, "mesure_statut", { mesure: "M2", statut: "en_place" })).toMatch(/Exposition actuelle (\d+) → (\d+) \(-4\)/);
    expect(await ok(c, "mesure_modifier", { mesure: "clé", retirer_effets: ["R3"] })).toContain("Exposition actuelle");
    // a prerequisite (P 0, I 0) is an effect like the others: changing the measure keeps it
    await ok(c, "mesure_ajouter", { titre: "Liste des polices", effets: [{ risque: "R1" }] });
    await ok(c, "mesure_modifier", { mesure: "polices", titre: "Liste des polices d'assurance", statut: "en_cours", effets: [{ risque: "R2", i: -1 }] });
    const pre = await db.all(`select r.code, e.delta_p, e.delta_i from public.risk_mitigation_effects e join public.risks r on r.id = e.risk_id
      join public.risk_mitigations m on m.id = e.mitigation_id where m.title = 'Liste des polices d''assurance' and e.deleted_at is null order by r.code`);
    expect(pre).toEqual([{ code: 1, delta_p: 0, delta_i: 0 }, { code: 2, delta_p: 0, delta_i: -1 }]);
    expect(await ok(c, "risque_detail", { risque: "R1" })).toMatch(/Liste des polices d'assurance \(En cours\) : prérequis/);
    expect(await ok(c, "lien_risques_enregistrer", { risque_a: "R3", risque_b: "R1", type: "aggravation", force: 2, raison: "un compte volé retarde tout" })).toContain("R3 aggrave R1");
    expect(await ok(c, "lien_risques_enregistrer", { risque_a: "R3", risque_b: "R1", type: "aggravation", retirer: true })).toContain("Lien retiré");
  });
  it("keep reviews and the taxonomy", async () => {
    expect(await ok(c, "risques_revue", { note: "première" })).toContain("C'est la première revue");
    // What changed since: listed without recording (apercu), then put back, and the review says nothing changed
    const p = Number((await db.one(`select p_gross from public.risks where code = 3`))!.p_gross), q = p === 5 ? 4 : p + 1;
    await ok(c, "risque_modifier", { risque: "R3", p: q });
    const count = async () => Number((await db.one(`select count(*)::int as n from public.risk_reviews`))!.n);
    const before = await count(), preview = await ok(c, "risques_revue", { apercu: true });
    expect(preview).toContain("Aperçu, rien n'est enregistré.");
    expect(preview).toContain("**Risques**");
    expect(preview).toMatch(new RegExp(`- R3 · .+ : Probabilité brute \\(5 ans\\) ${p} · .+ → ${q} · `));
    expect(preview).toContain("**Scores, vue actuelle**");
    expect(await count()).toBe(before);
    await ok(c, "risque_modifier", { risque: "R3", p });
    const second = await ok(c, "risques_revue");
    expect(second).toContain("Rien n'a changé depuis la revue du");
    expect(second, second).toMatch(/Depuis la revue du .+ : actuel \d+ → \d+, cible \d+ → \d+, CVaR 95 actuelle .+ → .+\./);
    const kept = await db.one(`select totals::text as tot, snapshot -> 'model' ->> 'draws' as draws from public.risk_reviews order by created_at desc limit 1`);
    expect(Object.keys(JSON.parse(kept!.tot))).toEqual(expect.arrayContaining(["actuel", "el_actuel", "var_actuel", "cvar_actuel", "pover_cible"]));
    expect(kept!.draws).toBe("100000");
    const wheel = await ok(c, "risques_roue");
    expect(wheel).toContain("**Numérique** [num]");
    expect(wheel).toContain("Fraude et paiements [num.fraude] : 1");
    expect(await ok(c, "taxonomie_modifier", { niveau: "sous_categorie", action: "ajouter", cle: "num.vie_privee", titre: "Vie privée" })).toContain("Ajouté");
    const no = await run(c, "taxonomie_modifier", { niveau: "sous_categorie", action: "archiver", cle: "num.fraude" });
    expect([no.error, no.text]).toEqual([true, "Fraude et paiements contient encore des risques actifs : déplace-les ou archive-les d'abord."]);
  });
  it("keep the kit, and send what is missing to the shopping once", async () => {
    expect(await ok(c, "trousse")).toContain("La trousse est vide");
    expect(await ok(c, "trousse_modifier", { article: "Eau embouteillée", ajouter: true, type: "eau", cible: 120, en_stock: 40, unite: "L" })).toContain("Ajouté à la trousse");
    expect(await ok(c, "trousse_modifier", { article: "Réchaud au butane", ajouter: true, type: "energie", cible: 1 })).toContain("extérieur seulement");
    expect(await ok(c, "trousse")).toContain("Eau · Eau embouteillée : 40 sur 120 L");
    expect(await ok(c, "trousse_vers_courses", { liste: "Épicerie" })).toContain("Eau embouteillée (80 L (trousse)) → Épicerie");
    const again = await ok(c, "trousse_vers_courses", { liste: "Épicerie" });
    expect(again, again).toContain("déjà sur la liste");
  });
  it("keep their lines of the journal and the overview for the adults", async () => {
    expect(await ok(c, "journal", { texte: "Hameçonnage", jours: 2 })).toContain("« Hameçonnage »");
    expect(await ok(kiosk, "journal", { texte: "Hameçonnage", jours: 2 })).toBe("Rien au journal pour ces critères.");
    await ok(c, "mesure_ajouter", { titre: "Testaments", echeance: addDays(today, -1) });
    expect(await ok(c, "hestia_aujourdhui")).toContain("Plan des risques : 1 mesure en retard.");
    expect(await ok(kiosk, "hestia_aujourdhui")).not.toContain("Plan des risques");
  });
});


describe("gifts", () => {
  const xmas = Number(nextDate(today, 12, 25).slice(0, 4));
  const atKiosk = () => ({ ...c, via: "intercom" as const, place: "kiosk" as const });
  it("are for an adult on their own device, never the kiosk", async () => {
    expect(toolsFor(c).some((t) => t.name === "cadeaux")).toBe(true);
    expect(anthropicTools(kiosk).some((t) => t.name.startsWith("cadeau"))).toBe(false);
    expect(anthropicTools(atKiosk()).some((t) => t.name.startsWith("cadeau"))).toBe(false);
    expect((await run(atKiosk(), "cadeaux")).error).toBe(true);
    expect(await instructions(c)).toContain("cadeaux");
    expect(await instructions(kiosk)).not.toContain("cadeaux");
  });
  it("keep the surprise from the person they are for", async () => {
    expect(await ok(c, "cadeau_personne_enregistrer", { nom: "Mamie", anniversaire: "Mamie Jo" })).toContain("Modifié : Mamie, anniversaire et Noël (le ");
    expect(await ok(c, "cadeau_ajouter", { personne: "Sam", titre: "Livre de cuisine", occasion: "noel", annee: xmas })).toBe(`Ajouté pour Sam : Livre de cuisine (gros cadeau), Noël ${xmas}.`);
    const alex = await ok(c, "cadeaux", { occasion: "noel", annee: xmas });
    expect(alex).toContain("Livre de cuisine (gros cadeau) · à acheter");
    const later = await ok(c, "cadeaux", { annee: xmas + 1 }); // another year: its own dates, near or far
    expect(later).toMatch(new RegExp(`Noël ${xmas + 1} · .+ \\(dans \\d{3} jours\\)`));
    expect(later).toContain("Anniversaire de Mamie");
    expect(later).not.toContain("Livre de cuisine");
    const mine = await ok(sam, "cadeaux", { personne: "Sam" });
    expect(mine).toContain("Envie de Sam");
    expect(mine).not.toContain("Livre de cuisine");
    expect(mine).not.toContain("Surprise");
    const list = await ok(sam, "cadeaux", { occasion: "noel" });
    expect(list).toContain("ce qu'on t'offre reste une surprise");
    expect(list).not.toContain("Livre de cuisine");
    expect((await run(sam, "cadeau_modifier", { cadeau: "Livre de cuisine" })).error).toBe(true); // not even found
  });
  it("answer a wish with a copy its author does not see", async () => {
    expect(await ok(c, "cadeau_modifier", { cadeau: "Envie de Sam", occasion: "noel", annee: xmas, type: "bas" })).toContain("Sam ne le verra pas");
    expect((await run(c, "cadeau_modifier", { personne: "Sam", cadeau: "Envie" })).error).toBe(false); // the copy, not the wish
    expect(await ok(c, "cadeau_modifier", { cadeau: "Envie de Sam", achete: true })).toContain("Envie de Sam (bas de Noël) · acheté par Alex · répond à son souhait");
    const mine = await ok(sam, "cadeaux", { personne: "Sam" });
    expect(mine).toContain("Envie de Sam");
    expect(mine).not.toContain("acheté");
  });
  it("take wishes, people, and show in the overview", async () => {
    expect(await ok(sam, "cadeau_ajouter", { personne: "Sam", titre: "Gants", occasion: "noel" })).toContain("Ajouté à tes souhaits : Gants");
    expect(await ok(c, "cadeaux", { personne: "Sam" })).toContain("Gants · souhait de Sam");
    expect((await run(c, "cadeau_modifier", { cadeau: "Gants", titre: "Mitaines" })).error).toBe(true);
    expect(await ok(c, "cadeau_personne_enregistrer", { nom: "Oncle Paul", pour_anniversaire: false })).toBe("Ajouté : Oncle Paul, Noël.");
    expect(await ok(c, "cadeau_personne_enregistrer", { nom: "oncle paul", retirer: true })).toContain("retiré");
    expect(await ok(c, "hestia_aujourdhui")).toContain("anniversaire de Mamie dans 5 jours");
    expect(await ok(kiosk, "hestia_aujourdhui")).not.toContain("Cadeaux");
  });
});

describe("gifts, back to ideas and ages", () => {
  it("keeps an occasion listed for 30 days once past", async () => {
    const at = async (day: string) => ok({ ...c, now: () => Date.parse(day + "T17:00:00Z") }, "cadeaux");
    expect(await at("2027-01-24")).toContain("## Noël 2026 ·");
    expect(await at("2027-01-24")).toContain("(il y a 30 jours)");
    expect(await at("2027-01-25")).not.toContain("Noël 2026");
    expect((await at("2026-12-25")).match(/## Noël 2026/g)).toHaveLength(1);
  });

  it("keeps a pasted address as a link, never in the name, there and back", async () => {
    await ok(c, "cadeau_ajouter", { personne: "Mamie", titre: "Bol bleu https://example.com/bol", occasion: "noel" });
    expect(await ok(c, "cadeau_modifier", { cadeau: "Bol bleu", occasion: "idee" })).toContain("Bol bleu · https://example.com/bol, en idée");
    // A wish from before, with the address in its name: the hidden copy is clean
    await c.db.exec(`insert into public.gifts (person_id, title, created_by, updated_via) select id, 'Vase https://example.com/vase', member_id, 'app' from public.gift_people where name = 'Sam'`);
    expect(await ok(c, "cadeau_modifier", { cadeau: "Vase", occasion: "noel" })).toContain("repris : Vase, Noël");
    expect(await ok(c, "cadeaux", { personne: "Sam" })).toContain("Vase (gros cadeau) · à acheter · répond à son souhait · https://example.com/vase");
  });

  it("tells the age turned, and puts a present back among the ideas", async () => {
    await ok(c, "anniversaire_enregistrer", { nom: "Mamie Jo", annee: 1950 });
    const y = Number(addDays(today, 5).slice(0, 4));
    expect(await ok(c, "cadeaux")).toContain(`(dans 5 jours, ${y - 1950} ans)`);
    expect(await ok(c, "cadeaux", { personne: "Mamie" })).toContain(`${y - 1950} ans`);
    await ok(c, "cadeau_ajouter", { personne: "Mamie", titre: "Théière", occasion: "anniversaire", achete: true });
    expect(await ok(c, "cadeau_modifier", { cadeau: "Théière", occasion: "idee" })).toContain("en idée");
    expect(await ok(c, "cadeaux", { personne: "Mamie" })).toMatch(/\*\*Idées\*\* : [\s\S]*Théière/);
    // A present answering a wish goes away: the wish is the idea again
    expect(await ok(c, "cadeau_modifier", { cadeau: "Envie de Sam", occasion: "idee" })).toContain("de nouveau un souhait de Sam");
    expect(await ok(c, "cadeaux", { personne: "Sam" })).toMatch(/\*\*Idées\*\* : [\s\S]*Envie de Sam · souhait de Sam/);
  });
});

describe("the notebook of a place", () => {
  const place = "80000000-0000-0000-0000-0000000000a1", now = "71000000-0000-0000-0000-000000000001", later = "71000000-0000-0000-0000-000000000002";
  const adults = () => c.members.filter((m) => m.role === "adult");
  const itemRows = () => db.all(`select name, state, quantity, note from public.place_items where place_id = '${place}' and deleted_at is null order by name`);
  afterAll(async () => { // the other tests' days are left as they were
    await db.exec(`update public.stays set deleted_at = now(), updated_via = 'system' where id in ('${now}', '${later}')`);
    await db.exec(`update public.places set deleted_at = now(), updated_via = 'system' where id = '${place}'`);
  });

  it("says how to open one when there is none", async () => {
    expect((await run(c, "carnet")).text).toContain("Aucun lieu n'a encore de carnet");
  });

  it("keeps notes for the next departure, from anywhere", async () => {
    await db.exec(`insert into public.places (id, name, updated_via) values ('${place}', 'Lac-Rond', 'system')`);
    await db.exec(`insert into public.stays (id, place, start_date, end_date, updated_via) values ('${later}', 'Lac-Rond', $1::date, $2::date, 'system')`, [addDays(today, 7), addDays(today, 9)]);
    expect(await ok(c, "carnet_note_ajouter", { notes: ["Apporter une veilleuse", "Rendre le plat"], lieu: "à Lac-Rond" })).toMatch(/Noté pour Lac-Rond : Apporter une veilleuse ; Rendre le plat \(prochain départ .*dans 7 jours\)/);
    expect(await ok(sam, "carnet_note_ajouter", { notes: ["apporter une veilleuse"] })).toContain("déjà noté");
    expect(await ok(c, "carnet_note_modifier", { note: "plat", fait: true })).toContain("Coché : Rendre le plat");
    const text = await ok(kiosk, "carnet");
    expect(text).toContain("Apporter une veilleuse (Alex)");
    expect(text).not.toContain("Rendre le plat");
    expect((await run(c, "carnet", { lieu: "Tombouctou" })).error).toBe(true);
  });

  it("records an inventory as it is said, and ticks the task only in the last days", async () => {
    await db.exec(`insert into public.stays (id, place, start_date, end_date, updated_via) values ('${now}', 'Lac-Rond', $1::date, $2::date, 'system')`, [addDays(today, -3), addDays(today, 3)]);
    const first = await ok(sam, "carnet_inventaire", { articles: [{ nom: "Lingettes", quantite: 3, note: "paquets" }, { nom: "Crème hydratante", etat: "plus_rien" }, { nom: "Pyjama de Sam" }], termine: true });
    expect(first).toContain("Ajouté au carnet : Lingettes : 3 ; Crème hydratante : plus rien ; Pyjama de Sam : il y en a.");
    expect(first).toContain("L'inventaire se termine à partir du");
    const status = async () => (await db.one(`select status, done_by from public.chore_occurrences where inventory_stay_id = '${now}'`))!;
    expect((await status()).status).toBe("todo");
    await db.exec(`update public.stays set end_date = $1::date, updated_via = 'system' where id = '${now}'`, [addDays(today, 1)]); // leaving tomorrow
    expect(await ok(sam, "carnet_inventaire", { articles: [{ nom: "lingette", quantite: 1, etat: "presque_fini" }, { nom: "Crème hydratante", note: "à la lavande" }] })).toContain("Lingettes : 1, presque fini");
    expect(await itemRows()).toEqual([
      { name: "Crème hydratante", state: "none", quantity: null, note: "à la lavande" }, // a word about it is not a count
      { name: "Lingettes", state: "low", quantity: 1, note: "paquets" }, { name: "Pyjama de Sam", state: "ok", quantity: null, note: null }]);
    expect(await ok(c, "carnet")).toContain("L'inventaire de ce séjour reste à faire (départ demain)");
    expect(await ok(sam, "carnet_inventaire", { termine: true })).toContain("la tâche est cochée");
    expect(await status()).toEqual({ status: "done", done_by: sam.actor!.id });
    expect(await ok(c, "hestia_aujourdhui")).toMatch(/Carnets de séjour[\s\S]*Lac-Rond : sur place jusqu'au .*1 note ; à apporter : Crème hydratante, Lingettes/);
    expect(await inventoryContext(c, place)).toContain("Lingettes");
  });

  it("reminds of the inventory on the last day, of the notebook a week before, the day before and on the day", async () => {
    const at = async (day: string) => (await notebookNotices(db, day, tz, adults())).filter((n) => n.url === `#/lieux/${place}`);
    const leaving = addDays(today, 1), next = addDays(today, 7);
    expect(await at(leaving)).toSatisfy((ns: { title: string }[]) => ns.every((n) => !n.title.startsWith("Départ"))); // already made
    await db.exec(`update public.chore_occurrences set status = 'todo', updated_via = 'system' where inventory_stay_id = '${now}'`);
    expect((await at(leaving)).filter((n) => n.title === "Départ aujourd'hui · Lac-Rond").map((n) => n.member_id).sort()).toEqual(adults().map((m) => m.id).sort());
    const week = await at(today);
    expect(week.map((n) => n.title)).toEqual(["Lac-Rond dans une semaine", "Lac-Rond dans une semaine"]);
    expect(week[0].body).toContain("Notes : Apporter une veilleuse\nÀ apporter : Crème hydratante (plus rien), Lingettes (1, presque fini)\nSur place : Pyjama de Sam\nInventaire du ");
    // Between the two, the same key: sent once (functions/notify)
    expect((await at(addDays(today, 3)))[0].key).toBe(week[0].key);
    expect((await at(addDays(next, -1)))[0].title).toBe("Lac-Rond demain");
    expect((await at(next))[0].title).toBe("Lac-Rond aujourd'hui");
    expect(await at(addDays(next, 1))).toEqual([]);
    // Only the adult who goes
    await db.exec(`update public.stays set member_ids = array[$1::uuid], updated_via = 'system' where id = '${later}'`, [sam.actor!.id]);
    expect((await at(next)).map((n) => n.member_id)).toEqual([sam.actor!.id]);
  });
});

describe("the building", () => {
  const atKiosk = () => ({ ...kiosk, actor: c.actor, place: "kiosk" as const });
  it("is for an adult, never at the kiosk, and through Claude only with its domain", async () => {
    expect(toolsFor(c).some((t) => t.name === "immeuble")).toBe(true);
    expect(toolsFor({ ...c, scopes: ["risques"] }).some((t) => t.name.startsWith("immeuble"))).toBe(false);
    expect(toolsFor({ ...c, scopes: ["immeuble"] }).some((t) => t.name === "immeuble_rapport")).toBe(true);
    expect((await run(atKiosk(), "immeuble")).error).toBe(true);
    expect(await instructions({ ...c, scopes: [] })).not.toContain("immeuble locatif");
  });
  it("says what is waiting, and reports a year from the books", async () => {
    const o = await ok(c, "immeuble");
    expect(o).toContain("# Immeuble fictif");
    expect(o).toMatch(/## Factures[\s\S]*Aucune facture à payer/);
    const r = await ok(c, "immeuble_rapport", { annee: 2025 });
    expect(r).toContain("5400 Entretien : 100,01 $ (famille 50,00 $, déductible 50,01 $)");
    expect(r).toContain("Équilibré.");
    expect(r).toMatch(/## Flux de trésorerie\nExploitation : [\s\S]*Investissement : [\s\S]*Financement : [\s\S]*Variation de la trésorerie : 1\s099,99 \$ \(de 0,00 \$/);
    // Alex's 1 000 $, Sam's nothing, and the common part (200 $ joint, less the repair) halved, the odd cent to Alex
    expect(r).toContain("plus le commun à parts égales : 99,99 $");
    expect(r).toMatch(/- Alex : 1\s050,00 \$ \(ses comptes 3100 : 1\s000,00 \$ ; part du commun 50,00 \$\)/);
    expect(r).toContain("- Sam : 49,99 $ (ses comptes : 0,00 $ ; part du commun 49,99 $)");
    const e = await ok(c, "immeuble_ecritures", { compte: "5400", texte: "Réparation" });
    expect(e, e).toMatch(/débit .* \[A 50,01 \$, B 50,00 \$\]/);
    expect((await run(c, "immeuble_ecritures", { compte: "9999" })).text).toContain("Compte inconnu");
  });
});
