// Tools: the notebook of a place the family goes back to (notes for the next departure, inventory). Rules: notebook.ts.
import {
  INVENTORY_LATE, type ItemState, type PlaceItemLike, currentStay, forThisTime, inventoryFrom, inventoryStay, lastCheck, nextStay, stateText, toBring,
} from "./notebook.ts";
import { type Ctx, type Row, actorId, addDays, daysBetween, fail, fmtDay, isUuid, list, nameOf, norm, partsIn, pick, relDay, today, tool, z } from "./tools.ts";

type Place = { id: string; name: string; name_key: string };
type Stay = { id: string; place_id: string; start_date: string; end_date: string; status: string };
type Item = PlaceItemLike & { id: string };

const places = (c: Ctx) => c.db.all(`select id, name, name_key from public.places where deleted_at is null order by name`) as Promise<Place[]>;
const staysAt = (c: Ctx) => c.db.all(`select id, place_id, start_date, end_date, status from public.stays
  where deleted_at is null and place_id is not null and end_date >= $1::date order by start_date`, [addDays(today(c), -INVENTORY_LATE)]) as Promise<Stay[]>;
const itemsOf = (c: Ctx, id: string) => c.db.all(`select id, name, state, quantity, note, checked_at from public.place_items
  where place_id = $1::uuid and deleted_at is null order by sort_order, name`, [id]) as Promise<Item[]>;
const openNotes = (c: Ctx, id: string) => c.db.all(`select id, body, created_at, created_by from public.place_notes
  where place_id = $1::uuid and deleted_at is null and done_at is null order by created_at`, [id]);
const placeKey = (s: string) => norm(s).replace(/^(a|au|aux|en) (?=.)/, "");

const lieuArg = z.string().optional().describe("le lieu (ex. « Chelsea ») ; inutile s'il n'y a qu'un carnet : défaut, celui où l'on est ou du prochain séjour");
async function placeOf(c: Ctx, lieu?: string): Promise<Place> {
  const all = await places(c);
  if (!all.length) fail("Aucun lieu n'a encore de carnet. Il s'ouvre dans l'app : Agenda, la fiche d'un séjour, « Ouvrir un carnet pour ce lieu ».");
  if (lieu) {
    const hit = all.find((p) => p.id === lieu || p.name_key === placeKey(lieu));
    return hit ?? pick(all, isUuid(lieu) ? lieu : placeKey(lieu), (p) => p.name, "lieu");
  }
  if (all.length === 1) return all[0];
  const stays = (await staysAt(c)).filter((s) => all.some((p) => p.id === s.place_id));
  const first = stays.find((s) => s.status !== "planned" && s.start_date <= today(c)) ?? stays[0];
  return all.find((p) => p.id === first?.place_id) ?? fail(`Quel lieu ? Carnets : ${all.map((p) => p.name).join(", ")}.`);
}

const nextWords = (c: Ctx, s: Stay | undefined) =>
  s ? `prochain départ ${relDay(today(c), s.start_date)}${daysBetween(today(c), s.start_date) > 1 ? ` (dans ${daysBetween(today(c), s.start_date)} jours)` : ""}${s.status === "planned" ? ", à confirmer" : ""}` : "aucun prochain départ prévu";
const itemLine = (i: Item) => `- ${i.name} : ${stateText(i)}${i.note ? ` (${i.note})` : ""} [${i.id}]`;

// For the overview: a place we are at, or leave for within a week
export async function notebooksSoon(c: Ctx): Promise<string | null> {
  const stays = await staysAt(c), t = today(c), out: string[] = [];
  for (const p of await places(c)) {
    const here = currentStay(stays, p.id, t), next = nextStay(stays, p.id, t);
    if (!here && !(next && daysBetween(t, next.start_date) <= 7)) continue;
    const notes = await openNotes(c, p.id), bring = (await itemsOf(c, p.id)).filter(toBring);
    out.push(`- ${p.name} : ${here ? `sur place jusqu'au ${fmtDay(here.end_date)}` : nextWords(c, next)} ; ${notes.length} note${notes.length > 1 ? "s" : ""}`
      + `${bring.length ? ` ; à apporter : ${bring.map((i) => i.name).join(", ")}` : ""}.`);
  }
  return out.length ? `## Carnets de séjour (détail : outil carnet)\n${out.join("\n")}` : null;
}

const STATES: Record<string, ItemState> = { il_y_en_a: "ok", presque_fini: "low", plus_rien: "none" };
// "Lingettes" and "lingette" are the same thing
const itemKey = (s: string) => norm(s).split(" ").map((w) => (w.length > 3 ? w.replace(/[sx]$/, "") : w)).join(" ");

export const placeTools = [
  tool({
    name: "carnet",
    title: "Carnet d'un lieu de séjour",
    description: "Le carnet d'un lieu où la famille retourne (ex. Chelsea) : prochain départ, notes et rappels à retrouver au prochain départ, dernier inventaire de ce qui est gardé là-bas, et ce qu'il faut apporter. À lire avant de répondre à « qu'est-ce qu'il reste à Chelsea ? », « qu'est-ce qu'on doit apporter ? ».",
    shape: { lieu: lieuArg },
    write: false,
    run: async ({ lieu }, c) => {
      const p = await placeOf(c, lieu), t = today(c), stays = await staysAt(c), items = await itemsOf(c, p.id), notes = await openNotes(c, p.id);
      const here = currentStay(stays, p.id, t), next = nextStay(stays, p.id, t), leaving = inventoryStay(stays, p.id, t);
      const out = [`**${p.name}** : ${here ? `sur place jusqu'au ${fmtDay(here.end_date)} ; ` : ""}${nextWords(c, next)}.`];
      const line = (n: Row) => `- ${n.body}${n.created_by ? ` (${nameOf(c, n.created_by)})` : ""} [${n.id}]`;
      const now = here ? notes.filter((n) => forThisTime(n.created_at, here, c.tz)) : [], later = notes.filter((n) => !now.includes(n));
      if (now.length) out.push(`Notes pour ce séjour :\n${now.map(line).join("\n")}`);
      out.push(`Notes pour le prochain départ :\n${later.length ? later.map(line).join("\n") : "- aucune"}`);
      const at = lastCheck(items);
      out.push(`Inventaire${at ? ` (dernier passage : ${fmtDay(partsIn(Date.parse(at), c.tz).day)})` : ""} :\n${items.length ? items.map(itemLine).join("\n") : "- rien de noté encore"}`);
      if (items.some(toBring)) out.push(`À apporter : ${list(items.filter(toBring).map((i) => i.name))}.`);
      if (leaving) {
        const task = await c.db.one(`select status from public.chore_occurrences where inventory_stay_id = $1::uuid and deleted_at is null`, [leaving.id]);
        out.push(task?.status === "done" ? "L'inventaire de ce séjour est fait." : `L'inventaire de ce séjour reste à faire (départ ${relDay(t, leaving.end_date)}).`);
      }
      return out.join("\n\n");
    },
  }),

  tool({
    name: "carnet_note_ajouter",
    title: "Noter pour le prochain séjour",
    description: "Ajoute une ou plusieurs notes au carnet d'un lieu (ex. Chelsea), même si on n'y est pas : elles seront rappelées une semaine avant le prochain départ, la veille et le jour même, et restent jusqu'à ce qu'on les coche. Pour « rappelle-moi d'apporter… la prochaine fois qu'on va à Chelsea ». Pour ce qui reste sur place (quantités), utilise carnet_inventaire.",
    shape: { notes: z.array(z.string().min(1)).min(1).max(20).describe("une idée par note, courte"), lieu: lieuArg },
    write: true,
    run: async (a, c) => {
      const p = await placeOf(c, a.lieu), known = new Set((await openNotes(c, p.id)).map((n) => norm(n.body))), added: string[] = [];
      for (const body of a.notes.map((n) => n.trim()).filter(Boolean)) {
        if (known.has(norm(body))) continue;
        known.add(norm(body)); added.push(body);
        await c.db.exec(`insert into public.place_notes (place_id, body, updated_by, updated_via) values ($1::uuid, $2, $3::uuid, $4)`, [p.id, body, actorId(c), c.via]);
      }
      if (!added.length) return `C'était déjà noté pour ${p.name}.`;
      return `Noté pour ${p.name} : ${added.join(" ; ")} (${nextWords(c, nextStay(await staysAt(c), p.id, today(c)))}).`;
    },
  }),

  tool({
    name: "carnet_note_modifier",
    title: "Modifier ou cocher une note de séjour",
    description: "Change le texte d'une note du carnet d'un lieu, la coche (« fait » : elle ne reviendra plus), la remet (« fait » : false) ou la retire.",
    shape: { note: z.string().describe("id ou mots de la note"), texte: z.string().min(1).optional(), fait: z.boolean().optional(), retirer: z.boolean().optional(), lieu: lieuArg },
    write: true,
    run: async (a, c) => {
      const rows = isUuid(a.note) ? await c.db.all(`select id, body from public.place_notes where id = $1::uuid and deleted_at is null`, [a.note])
        : await c.db.all(`select id, body from public.place_notes where place_id = $1::uuid and deleted_at is null
            and (done_at is null${a.fait === false ? " or done_at > now() - interval '60 days'" : ""})`, [(await placeOf(c, a.lieu)).id]);
      const n = pick(rows, a.note, (r) => r.body, "note");
      if (a.texte == null && a.fait == null && !a.retirer) fail("Que changer ? Donne « texte », « fait » ou « retirer ».");
      await c.db.exec(`update public.place_notes set body = coalesce($2, body),
          done_at = case when $3::boolean is null then done_at when $3 then coalesce(done_at, now()) end,
          done_by = case when $3::boolean is null then done_by when $3 then $5::uuid end,
          deleted_at = case when $4::boolean then now() end, updated_by = $5::uuid, updated_via = $6 where id = $1::uuid`,
        [n.id, a.texte?.trim() || null, a.fait ?? null, !!a.retirer, actorId(c), c.via]);
      return a.retirer ? `Note retirée : ${n.body}.` : a.fait ? `Coché : ${n.body}.` : a.fait === false ? `La note revient : ${a.texte ?? n.body}.` : `Note changée : ${a.texte}.`;
    },
  }),

  tool({
    name: "carnet_inventaire",
    title: "Inventaire d'un lieu de séjour",
    description: "Note ce qui est gardé dans un lieu de séjour (ex. Chelsea) : « il reste 3 paquets de lingettes, plus de crème hydratante, les pyjamas sont là ». Un article par chose ; reprends le nom exact d'un article déjà dans le carnet (outil carnet) quand c'est la même chose, sinon il est ajouté. « quantite » seulement si on la dit ; sinon « etat ». N'invente rien : un article dont on ne parle pas n'est pas touché. « termine » : seulement quand la personne dit que l'inventaire est fini ; cela coche la tâche du jour du départ (possible dès l'avant-veille).",
    shape: {
      articles: z.array(z.object({
        nom: z.string().min(1).describe("nom court, avec une majuscule (ex. « Lingettes », « Pyjama de Léo »)"),
        quantite: z.number().int().min(0).max(9999).optional().describe("nombre dit ; 0 = plus rien"),
        etat: z.enum(["il_y_en_a", "presque_fini", "plus_rien"]).optional(),
        note: z.string().optional().describe("précision utile (« paquets », « taille 2 », « dans le tiroir ») ; vide pour l'effacer"),
        retirer: z.boolean().optional().describe("ne plus suivre cet article"),
      })).max(60).optional(),
      termine: z.boolean().optional(),
      lieu: lieuArg,
    },
    write: true,
    run: async (a, c) => {
      if (!a.articles?.length && !a.termine) fail("Donne des « articles », ou « termine ».");
      const p = await placeOf(c, a.lieu), items = await itemsOf(c, p.id), done: string[] = [], added: string[] = [], removed: string[] = [];
      for (const x of a.articles ?? []) {
        const hit = items.find((i) => i.id === x.nom || norm(i.name) === norm(x.nom)) ?? items.find((i) => itemKey(i.name) === itemKey(x.nom));
        if (x.retirer) {
          if (!hit) fail(`Article introuvable : « ${x.nom} ». Dans le carnet : ${items.map((i) => i.name).join(", ") || "rien"}.`);
          await c.db.exec(`update public.place_items set deleted_at = now(), updated_by = $2::uuid, updated_via = $3 where id = $1::uuid`, [hit!.id, actorId(c), c.via]);
          removed.push(hit!.name); items.splice(items.indexOf(hit!), 1);
          continue;
        }
        // Said without a count or a state: it is there. A count alone says there is some; a state alone forgets the old count
        const counted = x.quantite != null || x.etat != null || x.note == null || !hit;
        const state: ItemState | null = x.quantite === 0 ? "none" : x.etat ? STATES[x.etat] : counted ? "ok" : hit!.state;
        const quantity = state === "none" ? null : counted ? x.quantite ?? null : hit!.quantity;
        const note = x.note == null ? hit?.note ?? null : x.note.trim() || null;
        if (hit) {
          await c.db.exec(`update public.place_items set state = $2, quantity = $3::int, note = $4, checked_at = case when $5::boolean then now() else checked_at end,
              checked_by = case when $5::boolean then $6::uuid else checked_by end, updated_by = $6::uuid, updated_via = $7 where id = $1::uuid`,
            [hit.id, state, quantity, note, counted, actorId(c), c.via]);
          Object.assign(hit, { state, quantity, note }); done.push(`${hit.name} : ${stateText(hit)}`);
        } else {
          const [row] = await c.db.exec(`insert into public.place_items (place_id, name, state, quantity, note, checked_at, checked_by, updated_by, updated_via)
            values ($1::uuid, $2, $3, $4::int, $5, now(), $6::uuid, $6::uuid, $7) returning id`, [p.id, x.nom.trim(), state, quantity, note, actorId(c), c.via]);
          const fresh: Item = { id: row.id, name: x.nom.trim(), state, quantity, note };
          items.push(fresh); added.push(`${fresh.name} : ${stateText(fresh)}`);
        }
      }
      const out: string[] = [];
      if (done.length) out.push(`Compté à ${p.name} : ${done.join(" ; ")}.`);
      if (added.length) out.push(`Ajouté au carnet : ${added.join(" ; ")}.`);
      if (removed.length) out.push(`Plus suivi : ${removed.join(", ")}.`);
      if (a.termine) {
        const stays = await staysAt(c), t = today(c), s = inventoryStay(stays, p.id, t);
        if (!s) {
          const here = currentStay(stays, p.id, t);
          out.push(here ? `L'inventaire se termine à partir du ${fmtDay(inventoryFrom(here))} (départ le ${fmtDay(here.end_date)}) : ce qui est compté est gardé, la tâche reste à faire.`
            : `Aucun séjour à ${p.name} ne se termine ces jours-ci : ce qui est compté est gardé, il n'y a pas de tâche à cocher.`);
        } else {
          const rows = await c.db.exec(`update public.chore_occurrences set status = 'done', done_by = $2::uuid, updated_by = $2::uuid, updated_via = $3
            where inventory_stay_id = $1::uuid and status = 'todo' and deleted_at is null returning id`, [s.id, actorId(c), c.via]);
          out.push(rows.length ? "Inventaire terminé : la tâche est cochée." : "L'inventaire de ce séjour était déjà terminé.");
        }
      }
      return out.join("\n");
    },
  }),
];

// What the intercom is told when it is opened from the inventory (the app's « Dicter »)
export async function inventoryContext(c: Ctx, placeId: string): Promise<string> {
  const p = (await places(c)).find((x) => x.id === placeId);
  if (!p) return "";
  const items = await itemsOf(c, p.id);
  return `[La personne dicte l'inventaire de ${p.name} (lieu : ${p.id}) depuis son carnet. Ce qui est sur place s'enregistre avec carnet_inventaire, en un seul appel ; ce qu'il faut se rappeler ou apporter la prochaine fois, avec carnet_note_ajouter. `
    + `Ne termine pas l'inventaire, sauf si elle le demande. Articles déjà dans le carnet : ${items.map((i) => i.name).join(", ") || "aucun"}.]`;
}
