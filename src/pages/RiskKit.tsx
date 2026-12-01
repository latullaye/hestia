// The 10-day self-sufficiency kit (a blackout in winter, a pandemic, a cyberattack): what to keep, what there is, what
// goes off soon. What is missing goes to a shopping list (Costco by default), once; what was bought is offered back to
// the stock. A starting list is computed from the household (adults, children and their age) and the number of days.
import { useState } from "react";
import { norm } from "@shared/time.ts";
import { Field, toast } from "../components/ui";
import { useHousehold, useMembers, useTable, useToday } from "../lib/hooks";
import { addDays, fmtDay } from "../lib/domain";
import type { RiskModel } from "../lib/risks";
import { store } from "../lib/store";
import type { PreparednessItem } from "../lib/types";

const KINDS: { k: PreparednessItem["kind"]; label: string }[] = [
  { k: "eau", label: "Eau" }, { k: "nourriture", label: "Nourriture" }, { k: "bebe", label: "Bébé" }, { k: "sante", label: "Santé" }, { k: "energie", label: "Énergie" },
  { k: "outils", label: "Outils" }, { k: "documents", label: "Documents" }, { k: "argent", label: "Argent" }, { k: "autre", label: "Autre" },
];
const OUTDOORS = /r[ée]chaud|combustible|g[ée]n[ée]ratrice|propane|butane|k[ée]ros[èe]ne/i;
const missing = (i: PreparednessItem) => (i.qty_target != null ? Math.max(0, Number(i.qty_target) - Number(i.qty_on_hand || 0)) : 0);
const complete = (i: PreparednessItem) => i.qty_target == null || missing(i) === 0;

// Planning marks, to adjust: 4 L of water per person per day; for a baby, by age
function template(days: number, adults: number, babies: { months: number }[], kids: number) {
  const people = adults + babies.length + kids, out: Omit<PreparednessItem, "id" | "mitigation_id" | "shopping_list_id" | "shopping_item_id">[] = [];
  const add = (kind: PreparednessItem["kind"], name: string, qty_target: number | null, unit: string | null, note: string | null = null) =>
    out.push({ kind, name, qty_target, qty_on_hand: 0, unit, expires_on: null, note, sort_order: out.length });
  add("eau", "Eau embouteillée (boire, cuisiner, biberons, hygiène)", 4 * people * days, "L", "4 L par personne par jour");
  add("nourriture", "Repas non périssables sans cuisson (conserves, légumineuses, noix, céréales, barres)", days, "jours", `${adults + kids} personne(s)`);
  for (const b of babies) {
    add("bebe", b.months < 6 ? "Préparation pour nourrisson" : b.months < 12 ? "Préparation et purées adaptées à l'âge" : "Purées et collations adaptées à l'âge", days, "jours", null);
    add("bebe", "Couches", (b.months < 12 ? 8 : 6) * days, "couches", null);
    add("bebe", "Lingettes", Math.ceil(days / 4), "paquets", null);
  }
  add("sante", "Trousse de premiers soins", 1, null);
  add("sante", "Médicaments habituels", 30, "jours", "1 mois");
  if (babies.length || kids) add("sante", "Acétaminophène pour enfant (selon l'âge)", 1, null);
  add("energie", "Lampes frontales", adults, null);
  add("energie", "Piles de rechange", adults * 2, "jeux");
  add("energie", "Radio à manivelle ou à piles", 1, null);
  add("energie", "Station électrique portable", 1, null);
  add("outils", "Ouvre-boîte manuel", 1, null);
  add("outils", "Sacs de couchage grand froid", people, null);
  add("outils", "Couvertures", people, null);
  add("outils", "Briquet", 2, null);
  add("outils", "Détecteur de monoxyde de carbone à piles", 1, null);
  add("documents", "Copies des pièces importantes et des polices d'assurance (pochette étanche)", 1, "jeu");
  add("argent", "Argent comptant en petites coupures", null, "$", "montant choisi par la famille");
  return out;
}

export function RiskKit({ m }: { m: RiskModel }) {
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers();
  const lists = useTable("shopping_lists").filter((l) => !l.deleted_at), sections = useTable("shopping_sections"), shopping = useTable("shopping_items");
  const [days, setDays] = useState(10), [listId, setListId] = useState(() => lists.find((l) => norm(l.name) === "costco")?.id ?? lists[0]?.id ?? "");
  const items = [...m.kit].sort((a, b) => KINDS.findIndex((x) => x.k === a.kind) - KINDS.findIndex((x) => x.k === b.kind) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const kitMeasure = m.mitigationRows.find((x) => items.some((i) => i.mitigation_id === x.id)) ?? m.mitigationRows.find((x) => /trousse/i.test(x.title));
  const done = items.filter(complete).length, soon = items.filter((i) => i.expires_on && i.expires_on <= addDays(today, 60));
  const bought = items.filter((i) => { const s = i.shopping_item_id && shopping.find((x) => x.id === i.shopping_item_id); return s && !s.needed && s.purchased_at && (!i.updated_at || s.purchased_at > i.updated_at); });

  const start = () => {
    const age = (d: string | null) => (d ? (Date.now() - Date.parse(d)) / (30.44 * 864e5) : 120);
    const kids = members.all.filter((x) => x.role === "child"), babies = kids.filter((k) => age(k.birth_date) < 36).map((k) => ({ months: age(k.birth_date) }));
    for (const it of template(days, members.adults.length, babies, kids.length - babies.length)) store.put("preparedness_items", { ...it, mitigation_id: kitMeasure?.id ?? null, shopping_list_id: listId || null, shopping_item_id: null });
    toast("Trousse de départ créée : ajuste les quantités");
  };
  const send = () => {
    const list = lists.find((l) => l.id === listId); if (!list) return;
    const other = sections.find((s) => s.list_id === list.id && norm(s.name) === "autre");
    let added = 0, already = 0;
    for (const i of items.filter((x) => missing(x) > 0)) {
      const note = `${missing(i)}${i.unit ? ` ${i.unit}` : ""} (trousse)`;
      const hit = shopping.find((s) => !s.deleted_at && s.list_id === list.id && norm(s.name) === norm(i.name));
      if (hit?.needed) { already++; store.put("preparedness_items", { ...i, shopping_item_id: hit.id, shopping_list_id: list.id }); continue; }
      const row = hit ? store.put("shopping_items", { ...hit, needed: true, note }) : store.put("shopping_items", { list_id: list.id, section_id: other?.id ?? null, name: i.name, note, needed: true } as never);
      store.put("preparedness_items", { ...i, shopping_item_id: row.id, shopping_list_id: list.id });
      added++;
    }
    toast(added ? `${added} article(s) envoyé(s) à ${list.name}${already ? `, ${already} déjà sur la liste` : ""}` : already ? "Tout est déjà sur la liste" : "Rien ne manque");
  };

  if (!items.length) return (
    <div className="card col" style={{ gap: 10 }}>
      <span className="label">Trousse d'autonomie</span>
      <p className="small" style={{ margin: 0 }}>Une trousse pour tenir sans électricité ni magasins : eau, nourriture sèche, produits pour bébé, piles, radio, premiers soins. La liste de départ se calcule selon le foyer ({members.adults.length} adulte(s), {members.all.filter((x) => x.role === "child").length} enfant(s)).</p>
      <Field label="Nombre de jours"><input className="input" type="number" min={3} max={30} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 10))} /></Field>
      <button className="btn primary" onClick={start}>Créer la trousse de départ</button>
    </div>
  );
  return (
    <>
      <div className="card col" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}><span className="label grow">Complétion</span><b className="num">{done} / {items.length}</b></div>
        <div className="kit-bar" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done}><span style={{ width: `${(100 * done) / items.length}%` }} /></div>
        {done === items.length && kitMeasure && kitMeasure.status !== "en_place" && (
          <div className="row" style={{ gap: 8 }}><span className="grow small">La trousse est complète. Passer la mesure « {kitMeasure.title} » en place ?</span>
            <button className="btn small primary" onClick={() => store.put("risk_mitigations", { ...kitMeasure, status: "en_place" })}>En place</button></div>
        )}
      </div>
      {soon.length > 0 && <div className="card small"><b>Périme d'ici 60 jours</b> : {soon.map((i) => `${i.name} (${fmtDay(i.expires_on!)})`).join(", ")}</div>}
      {bought.map((i) => (
        <div key={i.id} className="card row" style={{ gap: 8 }}><span className="grow small"><b>{i.name}</b> a été acheté. Mettre le stock à jour ?</span>
          <button className="btn small primary" onClick={() => store.put("preparedness_items", { ...i, qty_on_hand: i.qty_target ?? i.qty_on_hand, shopping_item_id: null })}>Oui</button>
          <button className="btn small" onClick={() => store.put("preparedness_items", { ...i, shopping_item_id: null })}>Non</button></div>
      ))}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input compact" value={listId} onChange={(e) => setListId(e.target.value)} aria-label="Liste de courses">{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <button className="btn primary" disabled={!items.some((i) => missing(i) > 0)} onClick={send}>Envoyer ce qui manque aux courses</button>
      </div>
      {KINDS.filter((k) => items.some((i) => i.kind === k.k)).map((k) => (
        <div key={k.k} className="card flush list">
          <div className="head"><span className="label">{k.label}</span></div>
          {items.filter((i) => i.kind === k.k).map((i) => (
            <div key={i.id} className="col" style={{ alignItems: "stretch", gap: 6 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="grow">{i.name}</span>
                {complete(i) ? <span className="tag accent">complet</span> : <span className="tag warn">manque {missing(i)}{i.unit ? ` ${i.unit}` : ""}</span>}
              </div>
              <div className="row small" style={{ gap: 8, flexWrap: "wrap" }}>
                <label className="row" style={{ gap: 6 }}>En stock<input className="input compact num-in" type="number" min={0} value={i.qty_on_hand} onChange={(e) => store.put("preparedness_items", { ...i, qty_on_hand: Math.max(0, Number(e.target.value) || 0) })} /></label>
                <label className="row" style={{ gap: 6 }}>Cible<input className="input compact num-in" type="number" min={0} value={i.qty_target ?? ""} onChange={(e) => store.put("preparedness_items", { ...i, qty_target: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })} /></label>
                {i.unit && <span className="muted">{i.unit}</span>}
                <label className="row" style={{ gap: 6 }}>Péremption<input className="input compact" type="date" value={i.expires_on ?? ""} onChange={(e) => store.put("preparedness_items", { ...i, expires_on: e.target.value || null })} /></label>
              </div>
              {i.note && <span className="tiny muted">{i.note}</span>}
              {OUTDOORS.test(i.name) && <span className="tiny" style={{ color: "var(--danger)" }}>À utiliser à l'extérieur seulement : risque de monoxyde de carbone.</span>}
            </div>
          ))}
        </div>
      ))}
      <p className="tiny muted" style={{ margin: 0 }}>Repères de planification, à ajuster. Gardez un détecteur de monoxyde de carbone à piles ; un réchaud, un combustible ou une génératrice ne s'utilisent qu'à l'extérieur.</p>
    </>
  );
}
