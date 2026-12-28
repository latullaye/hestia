// A fictional family for "?demo" (and "?demo=kiosk"): try the app or take screenshots without an account.
// Nothing here is real, and nothing is sent anywhere.
import { addDays, instant, partsIn } from "@shared/time.ts";
import { scoreAll, totals } from "@shared/risks.ts";
import { allocate, equalShares, sharesFromWeights } from "@shared/ledger.ts";
import { type BillLine, computeTotals } from "@shared/bills.ts";
import type { Found } from "@shared/tmdb.ts";
import type { Tables } from "./types";
import type { Weather } from "./weather";
import type { LogRow } from "./journal";
import type { AccessRow } from "./access";

const TZ = "America/Toronto";
let n = 0;
const id = (prefix: string) => `${prefix}-${String(++n).padStart(4, "0")}`;

export function demoTables(): Partial<{ [T in keyof Tables]: Tables[T][] }> {
  n = 0;
  const today = partsIn(Date.now(), TZ).day, d = (k: number) => addDays(today, k);
  const at = (k: number, time: string) => instant(d(k), time, TZ).toISOString();
  const [alex, sam, leo, kiosk] = ["m-alex", "m-sam", "m-leo", "m-kiosk"];
  const members: Tables["members"][] = [
    { id: alex, auth_user_id: "demo-adult", name: "Alex", role: "adult", needs_caregiver: false, color: "#2f6f73", emoji: null, aliases: [], birth_date: null, sort_order: 1, active: true },
    { id: sam, auth_user_id: null, name: "Sam", role: "adult", needs_caregiver: false, color: "#b9765a", emoji: null, aliases: [], birth_date: null, sort_order: 2, active: true },
    { id: leo, auth_user_id: null, name: "Léo", role: "child", needs_caregiver: true, color: "#b89a4e", emoji: null, aliases: [], birth_date: null, sort_order: 3, active: true },
    { id: kiosk, auth_user_id: "demo-kiosk", name: "Kiosque", role: "device", needs_caregiver: false, color: "#6b7a78", emoji: null, aliases: [], birth_date: null, sort_order: 9, active: true },
  ];
  const ev = (k: number, start: string, end: string, title: string, extra: Partial<Tables["events"]> = {}): Tables["events"] => ({
    id: id("e"), title, description: null, location: null, all_day: false, starts_at: at(k, start), ends_at: at(k, end), start_date: null, end_date: null,
    kind: "event", participant_ids: [], caregiver_ids: [], status: "confirmed", approver_ids: [], created_by: alex, ...extra,
  });
  const events = [
    ev(0, "11:00", "12:00", "Pilates", { participant_ids: [sam] }),
    ev(0, "17:00", "19:00", "5 à 7 avec les collègues", { participant_ids: [alex], status: "pending", approver_ids: [sam], location: "Brasserie du coin" }),
    ev(1, "09:45", "10:45", "Suivi 4 mois", { participant_ids: [leo], caregiver_ids: [sam], kind: "medical", location: "Clinique du Parc" }),
    ev(2, "10:00", "10:45", "Bébés nageurs", { participant_ids: [leo], caregiver_ids: [alex], kind: "activity", location: "Piscine municipale" }),
    ev(2, "19:00", "22:00", "Soirée jeux chez les voisins"),
    ev(3, "14:00", "15:00", "Yoga maman-bébé", { participant_ids: [sam, leo], caregiver_ids: [sam] }),
    ev(4, "09:00", "10:00", "Vaccins", { participant_ids: [leo], kind: "medical", location: "CLSC" }),
    ev(5, "18:00", "23:30", "Party de bureau", { participant_ids: [alex], status: "confirmed", approver_ids: [sam], approval_decided_by: sam, approval_decided_at: at(-1, "20:10"), approval_note: "Vas-y, je garde Léo." }),
    ev(8, "18:30", "21:30", "Souper entre amies", { participant_ids: [sam], created_by: sam, status: "pending", approver_ids: [alex], location: "Chez Camille" }),
    ev(10, "08:00", "17:00", "Tournoi de golf", { participant_ids: [alex], status: "declined", approver_ids: [sam], approval_decided_by: sam, approval_decided_at: at(-3, "12:30"), approval_note: "On reçoit mes parents ce jour-là." }),
    { ...ev(6, "00:00", "00:00", "Visite des grands-parents"), all_day: true, start_date: d(6), end_date: d(7), ends_at: at(8, "00:00") },
  ];
  const dishNames = ["Spaghetti carbonara", "Rouleaux de printemps", "Chili végé", "Poulet au beurre", "Saumon teriyaki", "Risotto aux champignons", "Tacos", "Soupe aux lentilles"];
  const desserts = ["Mousse au chocolat", "Crêpes", "Tarte aux pommes"];
  const dishes: Tables["dishes"][] = dishNames.map((name, i) => ({
    id: `d-${i}`, name, tags: i % 2 ? ["rapide"] : [], courses: i === 1 ? ["starter"] : ["main"], source: i === 0 ? "Carnet de famille" : null, ingredients: i === 0 ? "- 400 g de spaghetti\n- 150 g de guanciale\n- 4 jaunes d'œufs\n- 80 g de pecorino\n- Poivre" : null,
    recipe: i === 0 ? "1. Cuire les pâtes al dente.\n2. Faire dorer le guanciale.\n3. Hors du feu, mélanger jaunes et pecorino avec un peu d'eau de cuisson.\n4. Poivrer généreusement." : null,
    source_url: null, note: null, favorite: i < 3, archived: false,
  })).concat(desserts.map((name, i) => ({ id: `d-s${i}`, name, tags: [], courses: i === 1 ? ["breakfast", "dessert"] : ["dessert"], source: null, ingredients: null, recipe: null, source_url: null, note: null, favorite: false, archived: false })));
  const meal = (k: number, slot: "lunch" | "dinner", dish: number | string, extra: Partial<Tables["meal_plan"]> = {}): Tables["meal_plan"] => ({
    id: id("p"), date: d(k), slot, member_ids: [], dish_id: typeof dish === "number" ? `d-${dish}` : null, label: typeof dish === "string" ? dish : null,
    kind: "home", cook_ids: [], note: null, created_at: new Date().toISOString(), ...extra,
  });
  const meal_plan = [
    meal(-2, "dinner", 3, { cook_ids: [sam] }), meal(-1, "dinner", 2, { cook_ids: [alex] }),
    meal(0, "lunch", 2, { member_ids: [alex], kind: "leftovers" }), meal(0, "lunch", "Salade niçoise", { member_ids: [sam] }),
    meal(0, "dinner", 0, { cook_ids: [alex] }), { ...meal(0, "dinner", "x"), dish_id: "d-s0", label: null },
    meal(1, "lunch", 0, { kind: "leftovers" }), meal(1, "dinner", 1, { cook_ids: [alex, sam] }),
    meal(2, "dinner", "Chez Lola", { kind: "restaurant" }),
    meal(3, "dinner", 4, { cook_ids: [sam] }), meal(4, "dinner", 6, { cook_ids: [alex] }),
  ];
  const lists: Tables["shopping_lists"][] = [
    { id: "l-1", name: "Épicerie", emoji: "shopping-cart", sort_order: 1, show_on_kiosk: true }, { id: "l-2", name: "Costco", emoji: "letter-c", sort_order: 2, show_on_kiosk: true },
    { id: "l-3", name: "Pharmacie", emoji: "pill", sort_order: 3, show_on_kiosk: true },
    { id: "l-4", name: "En ligne", emoji: "package", sort_order: 4, show_on_kiosk: false, url: "https://example.com/ma-liste" },
  ];
  const sectionNames: [string, string][] = [["Fruits & légumes", "salad"], ["Boulangerie", "croissant"], ["Viandes & poissons", "beef"], ["Produits laitiers & œufs", "milk"], ["Garde-manger", "wheat"], ["Produits congelés", "snowflake"], ["Ménage & hygiène", "spray-can"]];
  const sections: Tables["shopping_sections"][] = lists.slice(0, 2).flatMap((l) => sectionNames.map(([name, emoji], i) => ({ id: `${l.id}-s${i}`, list_id: l.id, name, emoji, sort_order: i + 1 })));
  const item = (list: string, section: number | null, name: string, needed = true, note: string | null = null): Tables["shopping_items"] =>
    ({ id: id("i"), list_id: list, section_id: section == null ? null : `${list}-s${section}`, name, note, needed, purchased_at: needed ? null : at(-6, "10:00"), sort_order: 0 });
  const shopping_items = [
    item("l-1", 0, "Bananes"), item("l-1", 0, "Avocats", true, "x3"), item("l-1", 0, "Coriandre"), item("l-1", 0, "Carottes", false), item("l-1", 0, "Épinards", false),
    item("l-1", 1, "Tortillas"), item("l-1", 2, "Guanciale"), item("l-1", 2, "Tofu", false), item("l-1", 3, "Œufs", true, "x12"), item("l-1", 3, "Pecorino"), item("l-1", 3, "Yogourt", false),
    item("l-1", 4, "Riz arborio"), item("l-1", 4, "Haricots rouges", false), item("l-1", 5, "Edamames"), item("l-1", 6, "Liquide vaisselle", false),
    item("l-2", 6, "Couches", true, "taille 2"), item("l-2", 6, "Essuie-tout"), item("l-2", 4, "Huile d'olive"), item("l-2", 3, "Parmesan", false),
    item("l-3", null, "Vitamine D"),
  ];
  const chore = (title: string, emoji: string, who: string[], schedule: Tables["chores"]["schedule"], time: Tables["chores"]["time_of_day"], extra: Partial<Tables["chores"]> = {}): Tables["chores"] =>
    ({ id: id("c"), title, emoji, description: null, assignee_ids: who, assignment: "fixed", schedule, time_of_day: time, start_date: d(-30), end_date: null, active: true, sort_order: 0, ...extra });
  const chores = [
    chore("Vider la litière", "cat", [alex], { type: "daily" }, "evening"),
    chore("Ranger la cuisine", "utensils", [alex], { type: "daily" }, "evening"),
    chore("Sortir les poubelles et le recyclage", "trash", [alex], { type: "weekly", weekdays: [3] }, "evening"),
    chore("Sortir le compost", "sprout", [alex], { type: "weekly", weekdays: [1] }, "morning"),
    chore("Nettoyer la salle de bain", "bath", [alex], { type: "weekly", weekdays: [6], grace_days: 1 }, "anytime"),
    chore("Lessive", "washing-machine", [alex, sam], { type: "weekly", weekdays: [2, 5] }, "anytime", { assignment: "rotate" }),
    chore("Laver les vitres", "window", [alex], { type: "yearly", months: [5] }, "anytime"),
  ];
  const occ = (c: Tables["chores"], k: number, status: "todo" | "done" = "todo", who = c.assignee_ids): Tables["chore_occurrences"] => ({
    id: id("o"), chore_id: c.id, title: c.title, emoji: c.emoji, due_date: d(k), due_until: d(k + (c.schedule.grace_days || 0)), time_of_day: c.time_of_day,
    assignee_ids: who, status, done_by: status === "done" ? who[0] : null, done_at: status === "done" ? at(k, "08:10") : null, note: null,
  });
  const dow = (k: number) => partsIn(Date.parse(at(k, "12:00")), TZ).dow;
  const chore_occurrences: Tables["chore_occurrences"][] = [];
  for (let k = 0; k < 8; k++) {
    chore_occurrences.push(occ(chores[0], k), occ(chores[1], k));
    if (dow(k) === 3) chore_occurrences.push(occ(chores[2], k));
    if (dow(k) === 1) chore_occurrences.push(occ(chores[3], k, k === 0 ? "done" : "todo"));
    if (dow(k) === 6) chore_occurrences.push(occ(chores[4], k));
    if (dow(k) === 2 || dow(k) === 5) chore_occurrences.push(occ(chores[5], k, "todo", [dow(k) === 2 ? alex : sam]));
  }
  chore_occurrences.push({ id: id("o"), chore_id: null, title: "Appeler le plombier", emoji: null, due_date: d(-1), due_until: null, time_of_day: "anytime", assignee_ids: [alex], status: "todo", done_by: null, done_at: null, note: null, created_by: sam });
  const bd = (k: number, name: string, year: number | null = null, kind: Tables["birthdays"]["kind"] = "birthday", extra: Partial<Tables["birthdays"]> = {}): Tables["birthdays"] => {
    const day = d(k);
    return { id: id("b"), name, month: Number(day.slice(5, 7)), day: Number(day.slice(8)), year, kind, note: null, gift_ideas: null, ...extra };
  };
  const birthdays = [
    bd(1, "Mamie Jo", 1950), bd(4, "Noah", 2021, "birthday", { gift_ideas: "Livre sur les dinosaures" }), bd(9, "Camille"), bd(16, "Oncle Marc", 1968), bd(40, "Léo", Number(today.slice(0, 4)) - 1),
    bd(75, "Mariage", 2019, "anniversary"), bd(120, "Alex", 1990), bd(200, "Sam", 1991), bd(150, "Papi Louis", 1945, "memorial"), bd(260, "Jade"), bd(300, "Inès", 2015),
  ];
  const year = Number(today.slice(0, 4));
  const countdowns: Tables["countdowns"][] = [
    { id: "cd-1", title: "Noël", emoji: "tree-pine", target_date: `${year}-12-25`, yearly: true, show_on_kiosk: true },
    { id: "cd-2", title: "Vacances", emoji: "umbrella", target_date: d(47), yearly: false, show_on_kiosk: true },
  ];
  const settings: Tables["settings"][] = [
    { id: "household", value: { name: "Hestia", timezone: TZ, locale: "fr-CA", weather: { label: "Montréal", latitude: 45.5019, longitude: -73.5674 }, home: { lat: 45.5268, lng: -73.5695 } } },
    { id: "reminders", value: { morning: "07:30", evening: "20:00", event_minutes_before: 60 } },
  ];
  const notifications: Tables["notifications"][] = [
    { id: "n-1", member_id: alex, kind: "task_assigned", title: "Nouvelle tâche", body: "Sam : Appeler le plombier", url: "#/chores", data: {}, read_at: null, created_at: at(-1, "18:00") },
    { id: "n-2", member_id: alex, kind: "approval_decision", title: "Sam a approuvé", body: "Party de bureau\nVas-y, je garde Léo.", url: "#/inbox", data: {}, read_at: at(-1, "21:00"), created_at: at(-1, "20:10") },
  ];
  const event_comments: Tables["event_comments"][] = [{ id: "ec-1", event_id: events[1].id, author_id: sam, body: "Tu rentres pour le bain ?", created_at: at(0, "08:00") }];
  const bdId = (name: string) => birthdays.find((b) => b.name === name)?.id ?? null;
  const person = (pid: string, name: string, member: string | null, extra: Partial<Tables["gift_people"]> = {}): Tables["gift_people"] =>
    ({ id: pid, name, birthday_id: bdId(name), member_id: member, for_birthday: true, for_christmas: true, note: null, ...extra });
  const gift_people = [person("g-alex", "Alex", alex), person("g-sam", "Sam", sam), person("g-noah", "Noah", null, { for_christmas: false }),
    person("g-jo", "Mamie Jo", null, { for_birthday: false }), person("g-leo", "Léo", null)];
  const xmas = today.slice(5) <= "12-25" ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) + 1;
  const gift = (pid: string, title: string, by: string, extra: Partial<Tables["gifts"]> = {}): Tables["gifts"] =>
    ({ id: id("g"), person_id: pid, title, note: null, url: null, occasion: null, year: null, bought_at: null, bought_by: null, wish_id: null, created_by: by, ...extra });
  const samWish = gift("g-sam", "Roman de science-fiction", sam, { url: "https://example.com/roman" });
  const gifts = [
    gift("g-noah", "Livre sur les dinosaures", alex, { occasion: "birthday", year: Number(d(4).slice(0, 4)), bought_at: at(-2, "15:00"), bought_by: alex }),
    gift("g-noah", "Puzzle 100 pièces", sam, { occasion: "birthday", year: Number(d(4).slice(0, 4)) }),
    gift("g-noah", "Lampe de poche", alex, { url: "https://example.com/lampe" }),
    samWish, gift("g-sam", "Écharpe en laine", alex, { occasion: "christmas", year: xmas, note: "gris clair", kind: "main" }),
    gift("g-sam", "Chaussettes de laine", alex, { occasion: "christmas", year: xmas, kind: "stocking" }),
    gift("g-sam", samWish.title, alex, { occasion: "christmas", year: xmas, wish_id: samWish.id, kind: "stocking" }),
    gift("g-alex", "Casque audio", alex, { note: "sans fil" }),
    gift("g-jo", "Cadre photo", sam, { occasion: "christmas", year: xmas }), gift("g-jo", "Plaid", alex),
  ];
  const arrivals: Tables["arrivals"][] = [{ id: "a-1", member_id: sam, from_label: "du bureau", left_at: new Date(Date.now() - 12 * 60_000).toISOString(),
    eta: new Date(Math.ceil((Date.now() + 18 * 60_000) / 300_000) * 300_000).toISOString(), notify_ids: [alex], arrived_at: null, note: "Je passe chercher le pain" }];
  // Alex's trips home on the weekdays of the last five weeks, for "Mes trajets": leaving a little earlier as weeks go by
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  for (let k = -35; k <= -1; k++) {
    const dow = new Date(d(k) + "T12:00:00Z").getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const r = (n: number) => (((k * 7919 + n * 104729) % 97) + 97) % 97 / 97; // the same "random" every time
    const told = 1035 + Math.round(k * 0.5 + r(1) * 14), left = told + 2 + Math.round(r(2) * 7);
    const planned = Math.ceil((told + 30) / 5) * 5, last = r(3) > 0.8 ? planned + 5 : planned, home = left + 26 + Math.round(r(4) * 7);
    arrivals.push({ id: `a-past${k}`, member_id: alex, from_label: "du bureau", left_at: at(k, hm(told)), created_at: at(k, hm(told)),
      departed_at: at(k, hm(left)), first_eta: at(k, hm(planned)), eta: at(k, hm(last)), notify_ids: [sam], arrived_at: at(k, hm(home)), note: null });
  }
  // Sam on the way, a little over 2 km from home (a park in the demo city, not a real address)
  const arrival_locations: Tables["arrival_locations"][] = [{ id: "a-1", lat: 45.5105, lng: -73.5570, accuracy: 12, located_at: new Date(Date.now() - 40_000).toISOString(), via: "app" }];
  const stays: Tables["stays"][] = [
    { id: "s-1", kind: "visit", status: "confirmed", place: "Chez Mamie Jo", start_date: d(5), end_date: d(7), member_ids: [], transport: "car", carshare: true, carshare_booked: false, note: "fête de Noah", place_id: "pl-1" },
    { id: "s-2", kind: "vacation", status: "planned", place: "Portugal", start_date: d(40), end_date: d(52), member_ids: [], transport: "plane", carshare: false, carshare_booked: false, note: null },
  ];
  // The notebook of a place they go back to: notes for the next time, and what the last inventory said
  const places: Tables["places"][] = [{ id: "pl-1", name: "Chez Mamie Jo" }];
  const place_notes: Tables["place_notes"][] = ([["Apporter une veilleuse pour la chambre", alex], ["Rendre le plat à gratin", sam]] as const)
    .map(([body, by], n) => ({ id: `pn-${n}`, place_id: "pl-1", body, done_at: null, done_by: null, created_by: by, created_at: at(-20 + n, "19:00") }));
  const place_items: Tables["place_items"][] = ([["Lingettes", "ok", 3, "paquets"], ["Couches", "low", 6, "taille 2"], ["Crème hydratante", "none", null, null], ["Pyjama d'Alex", "ok", null, null], ["Pyjama de Sam", "ok", null, null]] as const)
    .map(([name, state, quantity, note], n) => ({ id: `pi-${n}`, place_id: "pl-1", name, state, quantity, note, checked_at: at(-20, "15:00"), checked_by: sam, sort_order: n }));
  // A fictional family register of risks, for "Risques" (adults only); the method is in docs/RISKS.md
  const fam = (key: string, title: string, short: string, n: number) => ({ id: `rf-${key}`, key, title, short_title: short, color_light: null, color_dark: null, sort_order: n, archived: false });
  const risk_families: Tables["risk_families"][] = [fam("fin", "Financier", "Financier", 1), fam("imm", "Immobilier", "Immobilier", 2), fam("emp", "Revenus et carrière", "Revenus", 3),
    fam("vie", "Santé et famille", "Famille", 4), fam("jur", "Juridique", "Juridique", 5), fam("phy", "Physique et environnement", "Physique", 6), fam("soc", "Société et infrastructures", "Société", 7), fam("num", "Numérique", "Numérique", 8)];
  const SUBS: [string, string][] = [["fin.marches", "Marchés et taux"], ["fin.patrimoine", "Patrimoine"], ["imm.batiment", "Bâtiment"], ["imm.location", "Location"], ["emp.emploi", "Emploi"],
    ["emp.revenu", "Revenu familial"], ["vie.parents", "Parents"], ["vie.enfant", "Enfant"], ["vie.bien", "Bien-être"], ["jur.succ", "Succession"], ["jur.resp", "Responsabilité"],
    ["phy.sinistres", "Sinistres"], ["phy.climat", "Climat"], ["phy.accidents", "Accidents"], ["soc.energie", "Énergie"], ["soc.sante", "Santé publique"], ["soc.appro", "Approvisionnement"],
    ["num.fraude", "Fraude et paiements"], ["num.donnees", "Données et accès"]];
  const risk_subcategories: Tables["risk_subcategories"][] = SUBS.map(([key, title], n) => ({ id: `rs-${key}`, family_id: `rf-${key.split(".")[0]}`, key, title, short_title: title, sort_order: n, archived: false }));
  const R: [string, string, number, number][] = [["fin.marches", "Hausse des taux hypothécaires", 3, 4], ["fin.marches", "Baisse des prix de l'immobilier", 2, 3], ["emp.emploi", "Perte d'emploi", 2, 4],
    ["imm.batiment", "Dégât d'eau majeur", 2, 4], ["imm.location", "Logement vacant plusieurs mois", 3, 2], ["vie.parents", "Maladie grave d'un parent", 2, 5], ["vie.bien", "Épuisement parental", 3, 3],
    ["jur.succ", "Testament et mandat non faits", 5, 2], ["phy.accidents", "Accident de vélo", 2, 4], ["soc.energie", "Panne électrique prolongée en hiver", 3, 3], ["soc.sante", "Pandémie et confinement", 2, 3],
    ["soc.appro", "Rupture d'approvisionnement", 2, 2], ["num.fraude", "Fraude par hameçonnage", 3, 2], ["num.donnees", "Perte d'accès aux comptes", 2, 3]];
  const risks: Tables["risks"][] = R.map(([sub, title, p, i], n) => ({ id: `rk-${n + 1}`, code: n + 1, title, description: null, subcategory_id: `rs-${sub}`, p_gross: p, i_gross: i, open_questions: null, owner_id: null, sort_order: 0, archived: false,
    // its own loss range: the impact 5 is about care, the money is less
    ...(n === 5 ? { loss_low: 50_000, loss_high: 400_000 } : {}),
    // no will: it costs nothing by itself, it makes an illness or a death cost more (a condition)
    ...(n === 7 ? { nature: "condition" as const } : {}) }));
  const M: [string, Tables["risk_mitigations"]["status"], boolean, number | null, [number, number, number][]][] = [
    ["Coussin de liquidité de 3 mois", "en_place", true, null, [[1, 0, -1], [3, 0, -1], [5, 0, -1]]], ["Assurance invalidité vérifiée", "en_cours", false, 12, [[6, 0, -1], [9, 0, -1]]],
    ["Testaments et mandats de protection", "a_faire", false, -5, [[8, -2, -1]]], ["Détecteurs de fuite d'eau", "a_faire", false, 20, [[4, -1, 0]]],
    ["Trousse d'autonomie de 10 jours", "a_faire", true, 40, [[10, 0, -2], [11, 0, -1], [12, 0, -1]]], ["Gestionnaire de mots de passe et clés de sécurité", "en_place", false, null, [[13, -1, 0], [14, -1, -1]]],
    ["Fonds de prévoyance de l'immeuble", "a_faire", true, 90, [[4, 0, -1], [5, 0, -1]]], ["Soirée de répit par mois", "en_cours", false, null, [[7, -1, 0]]],
  ];
  const risk_mitigations: Tables["risk_mitigations"][] = M.map(([title, status, is_reserve, due], n) => ({ id: `rm-${n + 1}`, code: n + 1, title, description: null, status, owner_ids: n % 3 === 0 ? [alex, sam] : n % 3 === 1 ? [alex] : [sam],
    due_date: due == null ? null : d(due), done_at: null, is_reserve, cost_estimate: null, note: null, chore_occurrence_id: null }));
  const risk_mitigation_effects: Tables["risk_mitigation_effects"][] = M.flatMap(([, , , , fx], n) => fx.map(([r, dp, di]) => ({ id: `re-${n + 1}-${r}`, mitigation_id: `rm-${n + 1}`, risk_id: `rk-${r}`, delta_p: Math.max(-2, dp), delta_i: di })));
  const L: [number, number, Tables["risk_links"]["kind"], number, string][] = [[1, 2, "contagion", 3, "Les taux pèsent sur les prix"], [1, 3, "contagion", 1, "Un ralentissement touche les deux"],
    [10, 4, "contagion", 2, "Une tempête cause à la fois panne et dégâts"], [10, 12, "contagion", 2, "Même cause"], [8, 6, "aggravation", 3, "Sans mandat, une maladie grave coûte plus cher"],
    [6, 7, "aggravation", 2, "La maladie d'un parent épuise l'autre"], [13, 14, "contagion", 2, "Un compte volé ouvre les autres"], [2, 5, "couverture", -1, "Moins d'acheteurs, plus de locataires"]];
  const risk_links: Tables["risk_links"][] = L.map(([a, b, kind, strength, rationale], n) => ({ id: `rl-${n + 1}`, risk_a_id: `rk-${a}`, risk_b_id: `rk-${b}`, kind, strength, rationale }));
  const risk_scenarios: Tables["risk_scenarios"][] = [{ id: "rsc-1", title: "Tempête de verglas", description: "Panne, dégâts et magasins vides en même temps.", sort_order: 1 },
    { id: "rsc-2", title: "Choc économique", description: "Taux, prix et emploi bougent ensemble.", sort_order: 2 }];
  const risk_scenario_members: Tables["risk_scenario_members"][] = [[1, 10], [1, 4], [1, 12], [2, 1], [2, 2], [2, 3]].map(([s, r]) => ({ id: `rsm-${s}-${r}`, scenario_id: `rsc-${s}`, risk_id: `rk-${r}` }));
  // The first review predates the dollars (its VaR is computed again from its snapshot, nothing in place yet); the second kept its own
  const before = { risks, mitigations: risk_mitigations.map((x) => ({ ...x, status: x.status === "en_place" ? "a_faire" : x.status })), effects: risk_mitigation_effects, links: risk_links };
  // A month ago: R3 rated higher, a measure not started yet, the last one not there, a link weaker (the review sheet's changes)
  const last = `rm-${M.length}`;
  const lately = { risks: risks.map((r) => (r.code === 3 ? { ...r, p_gross: Math.min(5, r.p_gross + 1) } : r)),
    mitigations: risk_mitigations.filter((x) => x.id !== last).map((x) => (x.status === "en_cours" ? { ...x, status: "a_faire" as const } : x)),
    effects: risk_mitigation_effects.filter((e) => e.mitigation_id !== last), links: risk_links.map((l) => (l.id === "rl-1" ? { ...l, strength: 2 } : l)) };
  // Both reviews were made with the assumptions before the recalibration: the curve breaks before today
  const older = { p5: [0.03, 0.12, 0.35, 0.65, 0.9], bands: [[1e3, 5e3], [5e3, 25e3], [25e3, 1e5], [1e5, 3e5], [3e5, 1.5e6]], aggravation: 1.5, rho: 0.2, rhoCover: -0.2, draws: 100_000, seed: 42, threshold: 250_000 };
  const risk_reviews: Tables["risk_reviews"][] = [{ id: "rv-1", reviewed_on: d(-92), note: null, snapshot: { ...before, model: older },
    totals: { brut: 135, actuel: 124, cible: 92, brut_adj: 146, actuel_adj: 137, cible_adj: 101, el_actuel: 210_000, var_actuel: 610_000, cvar_actuel: 790_000 } },
    { id: "rv-2", reviewed_on: d(-30), note: null, snapshot: { ...lately, scores: scoreAll(lately as never), model: older }, totals: { ...totals(scoreAll(lately as never)), el_actuel: 190_000, var_actuel: 540_000, cvar_actuel: 700_000 } }];
  const K: [Tables["preparedness_items"]["kind"], string, number | null, number, string | null][] = [["eau", "Eau embouteillée", 120, 48, "L"], ["nourriture", "Repas non périssables", 10, 10, "jours"],
    ["bebe", "Couches", 80, 30, "couches"], ["sante", "Trousse de premiers soins", 1, 1, null], ["energie", "Lampes frontales", 2, 2, null], ["energie", "Radio à manivelle", 1, 0, null],
    ["outils", "Ouvre-boîte manuel", 1, 1, null], ["argent", "Argent comptant en petites coupures", null, 0, "$"]];
  const preparedness_items: Tables["preparedness_items"][] = K.map(([kind, name, qty_target, qty_on_hand, unit], n) => ({ id: `pi-${n + 1}`, name, kind, qty_target, qty_on_hand, unit,
    expires_on: kind === "eau" ? d(45) : null, note: null, sort_order: n, mitigation_id: "rm-5", shopping_list_id: "l-2", shopping_item_id: null }));
  // Films and series: fictional titles, no posters (the demo reaches no server)
  const watch = (n: number, kind: "movie" | "tv", title: string, year: number, extra: Partial<Tables["watch_items"]> = {}): Tables["watch_items"] => ({
    id: `wi-${n}`, kind, tmdb_id: 900 + n, title, year, poster_path: null, original_title: null, overview: null, runtime: kind === "movie" ? 112 : 48, genres: [], credits: null,
    rating: 7.2, providers: { flatrate: [], rent: [], buy: [], link: null }, services: [], checked_at: at(0, "04:23"), status: "a_voir", proposed_by: alex, note: null, downloaded_at: null, watched_on: null,
    created_at: at(-n, "20:00"), ...extra,
  });
  const watch_items = [
    watch(1, "movie", "La grande traversée", 2024, { services: ["crave"], providers: { flatrate: ["Crave"], rent: ["Apple TV"], buy: [], link: null }, genres: ["Aventure", "Drame"],
      credits: "De Lou Martel · Avec Ines Roy, Paul Brin", overview: "Deux sœurs traversent le pays à vélo pour rendre visite à un père qu'elles n'ont pas vu depuis vingt ans.", rating: 7.8 }),
    watch(2, "tv", "Quart de nuit", 2022, { status: "en_cours", services: ["netflix"], providers: { flatrate: ["Netflix"], rent: [], buy: [], link: null }, genres: ["Policier"], proposed_by: sam,
      credits: "De Mia Côté", overview: "Une équipe d'urgentistes de nuit dans un hôpital de quartier." }),
    watch(3, "movie", "Le Phare", 2019, { original_title: "The Keeper's Light", genres: ["Thriller"], providers: { flatrate: [], rent: ["Apple TV", "Google Play"], buy: [], link: null }, proposed_by: sam, note: "Conseillé par Camille" }),
    watch(4, "movie", "Petites heures", 2023, { downloaded_at: at(-1, "21:00"), genres: ["Comédie"] }),
    watch(5, "tv", "Les Bâtisseurs", 2021, { genres: ["Documentaire"], runtime: 52 }),
    watch(6, "movie", "Hiver indien", 2018, { status: "vu", watched_on: d(-6), services: ["netflix"], rating: 6.9 }),
    watch(7, "movie", "Un été sans fin", 2020, { status: "abandonne", proposed_by: sam }),
    watch(8, "movie", "Notre voisin d'en haut", 2025, { tmdb_id: null, rating: null, runtime: null, providers: null, checked_at: null }),
    watch(9, "tv", "Les Fougères", 2023, { original_title: "Ferns", status: "vu", watched_on: d(-40), services: ["crave"], providers: { flatrate: ["Crave"], rent: [], buy: [], link: null }, genres: ["Drame"], runtime: 45 }),
  ];
  const season = (item: number, number: number, air: string, extra: Partial<Tables["watch_seasons"]> = {}): Tables["watch_seasons"] =>
    ({ id: `ws-${item}-${number}`, item_id: `wi-${item}`, number, name: `Saison ${number}`, episode_count: 8, air_date: air, seen_at: null, downloaded_at: null, ...extra });
  const watch_seasons = [season(2, 1, "2022-03-04", { seen_at: at(-20, "22:00") }), season(2, 2, "2023-03-10"), season(2, 3, addDays(today, 90)),
    season(5, 1, "2021-09-01", { downloaded_at: at(-3, "10:00") }), season(5, 2, "2022-09-01"),
    season(9, 1, "2023-10-02", { seen_at: at(-60, "21:00") }), season(9, 2, "2024-10-07", { seen_at: at(-40, "21:00") }), season(9, 3, addDays(today, 40), { wanted_at: at(-2, "20:00") })];
  return { arrivals, arrival_locations, stays, places, place_notes, place_items, members, settings, events, event_comments, birthdays, countdowns, dishes, meal_plan, shopping_lists: lists, shopping_sections: sections, shopping_items, chores, chore_occurrences, notifications, gift_people, gifts,
    risk_families, risk_subcategories, risks, risk_mitigations, risk_mitigation_effects, risk_links, risk_scenarios, risk_scenario_members, risk_reviews, preparedness_items, watch_items, watch_seasons, ...demoBooks() };
}

// A small fictional building: three units, the family in the third; one year of books, and the figures of the former app
// with one gap, to show what a gap looks like.
function demoBooks(): Partial<{ [T in keyof Tables]: Tables[T][] }> {
  const b = "bld-demo", sync = { updated_via: "app" };
  const units = ["201", "202", "101", "102", "103"].map((code, i) => ({ id: `u-${code}`, building_id: b, code, label: null, owner_occupied: code === "103", sort_order: i, active: true, note: null, ...sync }));
  const acc = (code: string, name: string, kind: Tables["ledger_accounts"]["kind"], allocatable = false, owner_id: string | null = null) =>
    ({ id: `a-${code}`, code, name, kind, parent_id: null, allocatable, active: true, owner_id, note: null, ...sync });
  const ledger_accounts = [acc("1110", "Encaisse", "actif"), acc("1310", "Bâtiment", "actif"), acc("2300", "Hypothèque", "passif"),
    acc("3100", "Mise de fonds Alex", "capitaux", false, "m-alex"), acc("3110", "Contributions Sam", "capitaux", false, "m-sam"), acc("1210", "Loyers à recevoir", "actif", true), acc("2210", "Loyers payés d'avance", "passif", true), acc("4100", "Loyers", "revenu", true), acc("5400", "Entretien et réparations", "depense", true), acc("5600", "Taxes municipales", "depense", true),
    acc("1360", "Améliorations", "actif"), acc("2100", "Comptes fournisseurs", "passif"), acc("3220", "Contributions conjointes", "capitaux"), acc("5100", "Intérêts hypothécaires", "depense", true),
    acc("5200", "Chauffage et électricité", "depense", true),
    { ...acc("1330", "Travaux de 2023", "actif"), active: false, note: "Travaux terminés : les nouveaux vont au 1360." }];
  const uses: Record<string, string> = { 5400: "Plombier, électricien, peinture, quincaillerie, extermination", 1360: "Tout chantier qui améliore l'immeuble ; le détail est dans Travaux" };
  for (const a of ledger_accounts) a.note ??= uses[a.code] ?? null;
  let k = 0;
  const entry = (entry_date: string, description: string, lines: Tables["journal_entries"]["lines"], source = "import") =>
    ({ id: `je-${++k}`, building_id: b, entry_date, description, source, source_ref: null, lines, reverses_id: null, note: null, ...sync });
  const all = units.map((u) => u.id), rented = ["u-101", "u-102"];
  const journal_entries = [
    entry("2025-01-01", "Ouverture", [{ account_id: "a-1310", debit: 600_000, credit: 0 }, { account_id: "a-1110", debit: 5_000, credit: 0 },
      { account_id: "a-2300", debit: 0, credit: 450_000 }, { account_id: "a-3100", debit: 0, credit: 155_000 }]),
    ...Array.from({ length: 12 }, (_, m) => entry(`2025-${String(m + 1).padStart(2, "0")}-01`, "Loyers du mois",
      [{ account_id: "a-1110", debit: 2_300, credit: 0 }, { account_id: "a-4100", debit: 0, credit: 2_300, allocation: allocate(2_300, [{ unit_id: "u-101", percent: 52.1739 }, { unit_id: "u-102", percent: 47.8261 }]) }], "bank")),
    entry("2025-03-14", "Réparation du balcon", [{ account_id: "a-5400", debit: 1_250.5, credit: 0, allocation: allocate(1_250.5, equalShares(all)) }, { account_id: "a-1110", debit: 0, credit: 1_250.5 }]),
    entry("2025-07-02", "Taxes municipales", [{ account_id: "a-5600", debit: 4_800, credit: 0, allocation: allocate(4_800, equalShares(all)) }, { account_id: "a-1110", debit: 0, credit: 4_800 }]),
    entry("2025-09-20", "Peinture du 102", [{ account_id: "a-5400", debit: 640, credit: 0, allocation: allocate(640, equalShares(rented.slice(1))) }, { account_id: "a-1110", debit: 0, credit: 640 }]),
    // 2026: 101 paid up to May (its lease ended in June), 102 up to November
    ...Array.from({ length: 11 }, (_, m) => {
      const day = `2026-${String(m + 1).padStart(2, "0")}-02`, both = m < 5, amount = both ? 2_300 : 1_100;
      return entry(day, both ? "Loyers du mois" : "Virement Interac N. GAGNON", [{ account_id: "a-1110", debit: amount, credit: 0 },
        { account_id: "a-4100", debit: 0, credit: amount, allocation: both ? [{ unit_id: "u-101", percent: 52.1739, amount: 1_200 }, { unit_id: "u-102", percent: 47.8261, amount: 1_100 }] : [{ unit_id: "u-102", percent: 100, amount: 1_100 }] }], "bank");
    }),
    // 2026: Sam puts money in for the roof; the equity screen gives Sam this, plus half of the rest
    entry("2026-04-10", "Contribution de Sam", [{ account_id: "a-1110", debit: 3_000, credit: 0 }, { account_id: "a-3110", debit: 0, credit: 3_000 }], "bank"),
    // 2026: the mortgage's monthly payment, interest and capital
    ...Array.from({ length: 11 }, (_, m) => entry(`2026-${String(m + 1).padStart(2, "0")}-15`, "Versement hypothécaire PR1", [{ account_id: "a-2300", debit: 650, credit: 0 },
      { account_id: "a-5100", debit: 1_800, credit: 0, allocation: allocate(1_800, equalShares(all)) }, { account_id: "a-1110", debit: 0, credit: 2_450 }], "bank")),
  ];
  const buildings = [{ id: b, name: "Immeuble de démonstration", address: null, acquired_on: null, note: null, drive_folders: { releve: "demo-etats-de-compte", facture: "demo-factures-01" }, ...sync }];
  // The bank: the current account, a few lines already recorded, three waiting (one with a rule, one without, one refund)
  const bank_accounts = [{ id: "bk-eop", building_id: b, code: "EOP", label: "Compte courant", kind: "courant" as const, ledger_account_id: "a-1110", active: true, note: null, ...sync }];
  let s = 0;
  const line = (posted_on: string, description: string, amount: number, entry_id: string | null = null): Tables["bank_transactions"] =>
    ({ id: `bt-${++s}`, bank_account_id: "bk-eop", posted_on, seq: s, description, amount, balance: null, interest: null, capital: null, entry_id, ignored_at: null, file: "demo.csv", note: null, ...sync });
  const bank_transactions = [
    line("2025-03-14", "Paiement facture Balcons inc.", -1_250.5, "je-14"), line("2025-07-02", "Taxes municipales", -4_800, "je-15"),
    line("2025-12-01", "Dépôt des loyers de décembre", 2_300, "je-13"),
    line("2026-01-05", "Quincaillerie du coin", -86.23), line("2026-01-06", "Virement Interac loyer 101", 1_200), line("2026-01-09", "Frais de service", -6.95),
    line("2026-01-03", "Virement Interac N. GAGNON", 1_150), line("2026-12-10", "Paiement PLOMBERIE QUARTIER", -396.66),
    line("2026-12-12", "ENERGIR GAZ NATUREL", -412.3),
  ];
  // The July statement kept as a PDF (the taxes are on its second page) and the balcony's bill: the demo draws them
  const docRow = (id: string, kind: "releve" | "facture", title: string, extra: object) => ({ id, building_id: b, kind, title, file_name: `${id}.pdf`, mime: "application/pdf",
    size: 2_048, sha256: id.slice(-1).repeat(64), storage_path: `${b}/${id.slice(-1).repeat(64)}`, uploaded_at: "2026-12-20T12:05:00Z", page_count: 2, doc_date: null,
    period_start: null, period_end: null, bill_id: null, tal_document_id: null, lease_id: null, note: null, drive_file_id: null, drive_folder_id: null, ...sync, ...extra });
  const documents = [docRow("dm-a", "releve", "Relevé de juillet 2025", { period_start: "2025-07-01", period_end: "2025-07-31", doc_date: "2025-07-31", drive_file_id: "demo-releve-2025-07", drive_folder_id: "demo-etats-de-compte" }),
    docRow("dm-b", "facture", "Facture B-2207", { bill_id: "bi-1", doc_date: "2025-03-10", page_count: 1 })];
  Object.assign(bank_transactions[1], { document_id: "dm-a", page: 2 });
  const bank_rules = [
    { id: "br-1", building_id: b, name: "Loyer 101", pattern: "LOYER 101", match: "contains" as const, template: { kind: "rent" as const, unit: "101" }, priority: 10, active: true, note: null, ...sync },
    { id: "br-2", building_id: b, name: "Quincaillerie", pattern: "QUINCAILLERIE", match: "contains" as const, template: { account: "5400", allocation: "rented" as const }, priority: 30, active: true, note: null, ...sync },
    { id: "br-3", building_id: b, name: "Gaz", pattern: "ENERGIR", match: "contains" as const, template: { account: "5200", allocation: { key: "ak-1" } }, priority: 30, active: true, note: null, ...sync },
  ];
  // Renting: two tenants, the first renewed in July
  const tenants = [
    { id: "tn-1", building_id: b, name: "Camille Fortin", phone: null, email: null, bank_pattern: "FORTIN", active: true, note: null, ...sync },
    { id: "tn-2", building_id: b, name: "Noé Gagnon", phone: null, email: null, bank_pattern: "GAGNON", active: true, note: null, ...sync },
  ];
  const lease = (id: string, unit_id: string, tenant: string, start_date: string, end_date: string | null, monthly_rent: number, kind: Tables["leases"]["kind"], previous_id: string | null = null) =>
    ({ id, building_id: b, unit_id, tenant_ids: [tenant], start_date, end_date, monthly_rent, kind, previous_id, terminated_on: null, termination_reason: null, conditions: null, note: null, ...sync });
  const leases = [lease("ls-1", "u-101", "tn-1", "2025-01-01", "2025-06-30", 1_200, "initial"), lease("ls-2", "u-101", "tn-1", "2025-07-01", "2026-06-30", 1_200, "renouvellement", "ls-1"),
    lease("ls-3", "u-102", "tn-2", "2025-01-01", null, 1_100, "initial")];
  // Bills: the balcony, paid from the statement; a plumber's bill still owed (its withdrawal waits in the bank); works and the DPA; the rates
  const supplier = (id: string, name: string, bank_pattern: string | null, default_account: string) =>
    ({ id, building_id: b, name, contact: null, phone: null, email: null, address: null, bank_pattern, default_account, has_bills: true, active: true, note: null, ...sync });
  const suppliers = [supplier("sp-1", "Balcons inc.", "BALCONS", "5400"), supplier("sp-2", "Plomberie du quartier", "PLOMBERIE QUARTIER", "5400"),
    supplier("sp-3", "Fenêtres du Plateau", null, "1360"), supplier("sp-4", "Arrondissement", null, "5400")];
  const bill = (id: string, supplier_id: string, number: string, issued_on: string, description: string, unit_price: number, taxes: boolean, allocation: "all" | "rented") => {
    const lines = [{ description, quantity: 1, unit_price, gst: taxes, qst: taxes, account: "5400", allocation }];
    return { id, building_id: b, supplier_id, number, issued_on, due_on: null, project_id: null, lines, ...computeTotals(lines), mode: "cash" as const, entry_id: null, document_url: null, note: null, ...sync };
  };
  // The windows of the 102, tracked in Suivi des travaux: the permit (a cost that comes with them, current), then the windows
  // with the contractor's 10 % fee (capital), one line being a repair of the frame (current)
  const works = (id: string, supplier_id: string, number: string, issued_on: string, lines: BillLine[]) =>
    ({ id, building_id: b, supplier_id, number, issued_on, due_on: null, project_id: "cp-1", lines, ...computeTotals(lines), mode: "cash" as const, entry_id: null, document_url: null, note: null, ...sync });
  const bills = [bill("bi-1", "sp-1", "B-2207", "2025-03-10", "Réparation du balcon", 1_250.5, false, "all"), bill("bi-2", "sp-2", "4471", "2026-12-01", "Chauffe-eau du 102", 345, true, "rented"),
    works("bi-3", "sp-4", "P-2025-118", "2025-04-15", [{ description: "Permis de transformation", quantity: 1, unit_price: 185, gst: false, qst: false, account: "5400", allocation: "all", cost_kind: "accessoire" }]),
    works("bi-4", "sp-3", "F-0521", "2025-05-20", [
      { description: "Fenêtres du 102, fournies et posées", quantity: 1, unit_price: 9_600, gst: true, qst: true, account: "1360" },
      { description: "Frais de gestion 10 %", quantity: 1, unit_price: 960, gst: true, qst: true, account: "1360", fee: true },
      { description: "Réparation du cadre de la porte", quantity: 1, unit_price: 240, gst: true, qst: true, account: "5400", allocation: "all" }])];
  const bill_payments = [{ id: "bp-1", bill_id: "bi-1", paid_on: "2025-03-14", amount: 1_250.5, method: "eft" as const, bank_transaction_id: "bt-1", entry_id: "je-14", note: null, ...sync }];
  const capital_projects = [{ id: "cp-1", building_id: b, name: "Fenêtres du 102", contractor: null, status: "termine" as const, classification: "capital" as const, cca_class: "cl1",
    fiscal_year: 2025, account: "1360", budget: 11_000, cost: null, start_date: "2025-05-01", end_date: "2025-05-20", note: null, ...sync }];
  const cca_classes = [{ id: "cc-1", building_id: b, code: "cl1", label: "Classe 1 : bâtiments (après 1987)", rate: 0.04, start_year: 2025, opening_ucc: 480_000, claims: {}, note: null, ...sync }];
  const rate = (id: string, start_date: string, prime_rate: number, discount: number) =>
    ({ id, building_id: b, loan: "PR1", start_date, prime_rate, discount, rate: Math.round((prime_rate - discount) * 1000) / 1000, payment: 2_450, frequency: "mensuel" as const, note: null, ...sync });
  const mortgage_rates = [rate("mr-1", "2025-01-01", 7.2, 2), rate("mr-2", "2025-07-01", 6.95, 2.1)];
  return { buildings, building_units: units, ledger_accounts, journal_entries, bank_accounts, bank_transactions, bank_rules, documents, tenants, leases,
    suppliers, bills, bill_payments, capital_projects, cca_classes, mortgage_rates, ...demoTal(b),
    property_valuations: [{ id: "pv-1", building_id: b, kind: "municipale" as const, valued_on: "2025-01-01", value: 640_000, source_date: "2023-07-01", appraiser: null, note: null, ...sync }],
    owner_rents: [{ id: "or-1", building_id: b, unit_id: "u-103", start_date: "2025-01-01", end_date: null, monthly_rent: 1_350, note: null, ...sync }],
    // A named key: the heating shared by floor area
    allocation_keys: [{ id: "ak-1", building_id: b, name: "Superficie", basis: "pi²", sort_order: 0, note: null, ...sync,
      shares: sharesFromWeights([{ unit_id: "u-101", weight: 950 }, { unit_id: "u-102", weight: 800 }, { unit_id: "u-103", weight: 1_250 }]) }] };
}

// A rent fixing before the TAL for the 102: the application sent, its proof of notice still to send
function demoTal(b: string): Partial<{ [T in keyof Tables]: Tables[T][] }> {
  const sync = { updated_via: "app" };
  const tal_cases = [{ id: "tc-1", building_id: b, unit_id: "u-102", case_number: "000000 00 20261120 F", fixation_year: 2026, kind: "fixation" as const, status: "en_cours" as const,
    hearing_on: null, tal_url: null, note: null, ...sync }];
  const tal_parties = [{ id: "tp-1", case_id: "tc-1", role: "demandeur" as const, name: "Alex", tenant_id: null, contact: null, ...sync },
    { id: "tp-2", case_id: "tc-1", role: "defendeur" as const, name: "Noé Gagnon", tenant_id: "tn-2", contact: null, ...sync }];
  const doc = (id: string, category: string, title: string, transmitted_on: string | null, tal_status: Tables["tal_documents"]["tal_status"]) =>
    ({ id, case_id: "tc-1", category, direction: "envoye" as const, party_id: null, title, doc_date: transmitted_on, signatory: null, signed: "signe" as const, signed_on: transmitted_on,
      tal_status, transmitted_on, tal_url: null, document_url: null, note: null, ...sync });
  const tal_documents = [doc("td-1", "avis", "Avis d'augmentation", null, "na"), doc("td-2", "demande", "Demande de fixation", "2026-11-20", "accepte")];
  const tal_reminders = [{ id: "tr-1", case_id: "tc-1", due_on: "2027-01-15", description: "Rassembler les factures de 2026 pour le formulaire RN", done_on: null, note: null, ...sync }];
  return { tal_cases, tal_parties, tal_documents, tal_reminders };
}

// The add sheet's search, in the demo: a few fictional titles that match what is typed
const DEMO_FOUND: Found[] = [
  { kind: "movie", tmdb_id: 951, title: "Les Heures claires", original_title: null, year: 2021, poster_path: null, overview: null },
  { kind: "tv", tmdb_id: 952, title: "Les Heures claires", original_title: "Clear Hours", year: 2024, poster_path: null, overview: null },
  { kind: "movie", tmdb_id: 953, title: "Le Dernier Traversier", original_title: null, year: 2016, poster_path: null, overview: null },
  { kind: "tv", tmdb_id: 954, title: "Rive-Sud", original_title: null, year: 2020, poster_path: null, overview: null },
];
export function demoSearch(q: string): Found[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return DEMO_FOUND.filter((f) => norm(f.title).includes(norm(q)) || norm(f.original_title ?? "").includes(norm(q)));
}

// A few lines of the journal (in the app, read from the server), as the audit trigger writes them
export function demoJournal(): LogRow[] {
  const today = partsIn(Date.now(), TZ).day, at = (k: number, time: string) => instant(addDays(today, k), time, TZ).toISOString();
  const [alex, sam] = ["m-alex", "m-sam"];
  let k = 0;
  const row = (when: string, actor: string | null, via: string, action: string, entity_type: string, label: string | null, data: Record<string, unknown>, entity_id: string | null = null): LogRow =>
    ({ id: ++k, at: when, actor_id: actor, via, action, entity_type, entity_id, label, data });
  return [
    row(at(0, "17:42"), sam, "app", "update", "arrivals", "du bureau", { arrived_at: [null, at(0, "17:42")], departed_at: [null, at(0, "17:05")] }),
    row(at(0, "17:21"), sam, "app", "update", "arrivals", "du bureau", { eta: [at(0, "17:30"), at(0, "17:45")] }),
    row(at(0, "16:58"), sam, "app", "create", "arrivals", "du bureau", { eta: at(0, "17:30"), from_label: "du bureau", note: "Je passe prendre du pain" }),
    row(at(0, "15:10"), alex, "intercom", "needed", "shopping_items", "Lait", { needed: [false, true] }),
    row(at(0, "12:31"), alex, "app", "update", "risks", "Maladie grave d'un parent", { p_override: [null, 0.08] }, "rk-6"),
    row(at(0, "12:30"), alex, "app", "update", "risk_mitigations", "Testaments et mandats de protection", { status: ["a_faire", "en_cours"] }, "rm-3"),
    row(at(0, "08:05"), sam, "kiosk", "done", "chore_occurrences", "Vider le lave-vaisselle", { status: ["pending", "done"] }),
    row(at(-1, "21:14"), alex, "mcp", "create", "meal_plan", "Pâtes au pesto", { date: addDays(today, 1), slot: "dinner", label: "Pâtes au pesto" }),
    row(at(-1, "19:02"), null, "gcal", "create", "events", "Souper chez les voisins", { starts_at: at(3, "18:00"), title: "Souper chez les voisins" }),
    row(at(-1, "18:40"), sam, "app", "approved", "events", "5 à 7 avec les collègues", { status: ["pending", "confirmed"] }),
    row(at(-1, "10:15"), alex, "app", "update", "risk_mitigation_effects", "re-3-8", { delta_i: [0, -1] }, "re-3-8"),
  ];
}

// A few made-up lines for the access log: an ordinary week, and one night sign-in from a device never seen
export function demoAccess(): AccessRow[] {
  const today = partsIn(Date.now(), TZ).day, at = (k: number, time: string) => instant(addDays(today, k), time, TZ).toISOString();
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36";
  const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/133.0";
  let k = 100;
  const row = (when: string, member_id: string | null, kind: string, more: Partial<AccessRow> = {}): AccessRow =>
    ({ id: --k, at: when, member_id, kind, via: "app", area: null, what: null, device: null, ip: "203.0.113.20", ok: true, ...more });
  return [
    row(at(0, "12:31"), "m-alex", "view", { area: "risques", device: MAC }),
    row(at(0, "09:02"), "m-alex", "tool", { via: "mcp", area: "risques", what: "risques · Ordinateur", device: "Claude-User" }),
    row(at(0, "03:12"), "m-sam", "second_factor", { device: WINDOWS, ip: "198.51.100.77" }),
    row(at(0, "03:11"), "m-sam", "signin", { device: WINDOWS, ip: "198.51.100.77" }),
    row(at(-1, "21:40"), "m-sam", "view", { area: "cadeaux", device: IPHONE }),
    row(at(-1, "18:05"), null, "refused", { via: "mcp", ok: false, ip: "192.0.2.5", device: "python-httpx/0.27" }),
    row(at(-1, "08:15"), "m-sam", "signin", { device: IPHONE }),
    row(at(-2, "19:30"), "m-alex", "token_created", { area: "risques", what: "Ordinateur", device: MAC }),
    row(at(-2, "19:20"), "m-alex", "factor_on", { device: MAC }),
    row(at(-2, "19:18"), "m-alex", "signin", { device: MAC }),
  ];
}

export function demoWeather(): Weather {
  const today = partsIn(Date.now(), TZ).day;
  const codes = [2, 61, 3, 71, 0, 1, 73, 2], max = [6, 4, 2, -1, -3, 1, 0, 3], min = [1, 0, -2, -6, -9, -5, -4, -2];
  return {
    at: Date.now(), current: { temperature: 4, feels: 1, code: 2, isDay: true },
    days: codes.map((code, i) => ({ date: addDays(today, i), code, max: max[i], min: min[i], rain: [20, 80, 30, 70, 5, 10, 60, 20][i], precipitation: 0, snow: code > 70 ? 3 : 0 })),
  };
}
