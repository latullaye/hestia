// The notebook of a place the family goes back to: notes for the next time, and the inventory made before leaving.
// Rules and words: supabase/functions/_shared/notebook.ts. Reached from the stay's banner and sheet, from the task of the
// last day ("Inventaire avant de partir"), from the reminders, and from Plus.
import { Check, ChevronRight, Loader, Mic, Minus, Plus, Square, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import {
  type ItemState, STATE_LABEL, checkedFor, currentStay, forThisTime, inventoryFrom, inventoryStay, lastCheck, nextStay, stateText, toBring,
} from "@shared/notebook.ts";
import { norm, relDay } from "@shared/time.ts";
import { SheetAction, SwipeHint, SwipeRow, type Side } from "../components/SwipeRow";
import { changed, toastUndo } from "../lib/undo";
import { Empty, Field, Sheet, SyncPill, confirmDialog, toast } from "../components/ui";
import { cap, daysBetween, fmtDay, partsIn, plural } from "../lib/domain";
import { useHousehold, useMembers, useSyncStatus, useTable, useToday } from "../lib/hooks";
import { type Listening, ask, canListen, dictate, listen } from "../lib/intercom";
import { useSession } from "../lib/session";
import { store } from "../lib/store";
import type { Place, PlaceItem, PlaceNote } from "../lib/types";

const WHY: Record<string, string> = {
  denied: "Le micro n'est pas autorisé pour Hestia : dicte avec le micro du clavier, ou écris.",
  network: "La reconnaissance vocale a besoin du réseau : écris, ou coche à la main.",
  silence: "Je n'ai rien entendu.",
  other: "Le micro n'a pas fonctionné : dicte avec le micro du clavier, ou écris.",
};
const STATES: ItemState[] = ["ok", "low", "none"];

export function Places() {
  const { id } = useParams(), places = useTable("places"), { ready } = useSyncStatus();
  const place = places.find((p) => p.id === id);
  if (id && place) return <Notebook key={place.id} place={place} />;
  if (id && ready && places.length) return <Navigate to="/lieux" replace />;
  if (!id && places.length === 1) return <Navigate to={`/lieux/${places[0].id}`} replace />;
  return (
    <div className="page">
      <div className="top"><h1 className="grow">Carnets de séjour</h1><SyncPill /></div>
      {places.length > 0 ? <div className="card flush list">
        {[...places].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
          <Link key={p.id} to={`/lieux/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}><span className="grow">{p.name}</span><ChevronRight size={18} className="muted" /></Link>
        ))}
      </div> : <Empty>Aucun carnet encore. Ouvre la fiche d'un séjour dans l'agenda, puis « Ouvrir un carnet pour ce lieu ».</Empty>}
    </div>
  );
}

function Notebook({ place }: { place: Place }) {
  const { tz } = useHousehold(), today = useToday(tz), members = useMembers(), { me, acting, isKiosk } = useSession();
  const actor = (isKiosk ? acting : me)?.id ?? null;
  const stays = useTable("stays"), allNotes = useTable("place_notes"), allItems = useTable("place_items"), tasks = useTable("chore_occurrences");
  const notes = useMemo(() => allNotes.filter((n) => n.place_id === place.id).sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "")), [allNotes, place.id]);
  const items = useMemo(() => allItems.filter((i) => i.place_id === place.id).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)), [allItems, place.id]);
  const here = currentStay(stays, place.id, today), next = nextStay(stays, place.id, today), leaving = inventoryStay(stays, place.id, today);
  const task = leaving && tasks.find((o) => o.inventory_stay_id === leaving.id);
  const due = !!leaving && task?.status !== "done";
  const inDays = next ? daysBetween(today, next.start_date) : null;

  const top = here ? `Sur place jusqu'au ${fmtDay(here.end_date, { weekday: "long", month: "long" })}` : null;
  const coming = next ? `Prochain départ : ${fmtDay(next.start_date, { weekday: "long", month: "long" })}${inDays! > 1 ? ` (dans ${inDays} jours)` : ""}${next.status === "planned" ? ", à confirmer" : ""}` : "Pas de prochain départ prévu pour l'instant";
  const notesBlock = <Notes place={place} notes={notes} stay={here} tz={tz} actor={actor} />;
  const inventory = <Inventory place={place} items={items} due={due} stay={leaving} actor={actor} tz={tz}
    task={task ? { done: task.status === "done", text: task.status === "done" ? `Fait ${task.done_at ? relDay(today, partsIn(Date.parse(task.done_at), tz).day) : ""}${task.done_by ? ` par ${members.name(task.done_by)}` : ""}` : "" } : null}
    onFinish={task ? () => { store.put("chore_occurrences", { ...task, status: "done", done_by: actor, done_at: new Date().toISOString() }); toast("Inventaire terminé"); } : undefined}
    from={here && !leaving ? inventoryFrom(here) : null} />;

  const close = async () => {
    if (await confirmDialog({ title: `Fermer le carnet de ${place.name} ?`, changes: [], note: "Ses notes et son inventaire ne s'affichent plus, et il n'y a plus de rappels pour ce lieu.", ok: "Fermer le carnet", danger: true })) {
      store.remove("places", place.id); toast("Carnet fermé");
    }
  };
  return (
    <div className="page">
      <div className="top"><div className="grow"><h1>{place.name}</h1><div className="muted small">{top && <div>{top}</div>}<div>{coming}</div></div></div><SyncPill /></div>
      {due ? <>{inventory}{notesBlock}</> : <>{notesBlock}{inventory}</>}
      <p className="tiny muted">Les notes et l'inventaire sont rappelés une semaine avant le prochain départ, la veille et le jour même. L'inventaire se fait
        le jour du retour, ou dès l'avant-veille.</p>
      <button className="link small" style={{ alignSelf: "flex-start" }} onClick={() => void close()}>Ne plus suivre ce lieu</button>
    </div>
  );
}

// ---------- Notes ----------
function Notes({ place, notes, stay, tz, actor }: { place: Place; notes: PlaceNote[]; stay: ReturnType<typeof currentStay>; tz: string; actor: string | null }) {
  const members = useMembers();
  const [text, setText] = useState(""), [hearing, setHearing] = useState(false), [edit, setEdit] = useState<PlaceNote | null>(null), [old, setOld] = useState(false);
  const rec = useRef<Listening | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  const open = notes.filter((n) => !n.done_at), done = notes.filter((n) => n.done_at).sort((a, b) => b.done_at!.localeCompare(a.done_at!));
  const now = stay ? open.filter((n) => forThisTime(n.created_at, stay, tz)) : [], later = open.filter((n) => !now.includes(n));
  const add = () => { const body = text.trim(); if (!body) return; store.put("place_notes", { place_id: place.id, body, done_at: null, done_by: null }); setText(""); };
  const tick = (n: PlaceNote) => toastUndo(n.done_at ? "Note remise" : "Note réglée",
    [changed("place_notes", n, store.put("place_notes", { ...n, done_at: n.done_at ? null : new Date().toISOString(), done_by: n.done_at ? null : actor }))]);
  const side = (n: PlaceNote): Side => ({ label: n.done_at ? "Remettre" : "Réglé", icon: n.done_at ? Undo2 : Check, run: () => tick(n) });
  const mic = () => {
    if (hearing) { rec.current?.stop(); return; }
    const before = text.trim(), put = (t: string) => setText([before, cap(t)].filter(Boolean).join(" "));
    rec.current = listen({ interim: put, final: (t) => { put(t); setHearing(false); }, error: (why) => { setHearing(false); toast(WHY[why]); } });
    setHearing(!!rec.current);
  };
  const row = (n: PlaceNote) => (
    <SwipeRow key={n.id} screen="notes" name={n.body} right={side(n)} done={!!n.done_at} onTap={() => setEdit(n)} lead={n.done_at ? <span className="lead"><Check className="ok" /></span> : undefined}>
      <span className="grow words"><span className={n.done_at ? "strike" : ""}>{n.body}</span>
        {n.created_by && <span className="small muted">{members.name(n.created_by)}{n.created_at ? `, ${fmtDay(partsIn(Date.parse(n.created_at), tz).day, { weekday: undefined })}` : ""}</span>}</span>
    </SwipeRow>
  );
  return <>
    {open.length > 0 && <SwipeHint screen="notes">Glisse une note à droite quand c'est réglé. Touche-la pour l'ouvrir.</SwipeHint>}
    {now.length > 0 && <>
      <div className="section-title"><h2>Pour ce séjour</h2></div>
      <div className="card flush list">{now.map(row)}</div>
    </>}
    <div className="section-title"><h2>{stay ? "Pour la prochaine fois" : "Pour le prochain départ"}</h2></div>
    <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <input className="input grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="Apporter une veilleuse" enterKeyHint="done" aria-label="Nouvelle note" />
      {canListen() && <button type="button" className="icon-btn" onClick={mic} aria-label={hearing ? "Arrêter la dictée" : "Dicter une note"}>{hearing ? <Square /> : <Mic />}</button>}
      <button className="btn primary" disabled={!text.trim()}>Noter</button>
    </form>
    <div className="card flush list">{later.map(row)}{!later.length && <div className="muted">Rien de noté.</div>}
      {old && done.slice(0, 20).map(row)}</div>
    {done.length > 0 && <button className="link small" style={{ alignSelf: "flex-start" }} onClick={() => setOld(!old)}>{old ? "Masquer les notes réglées" : `Voir ${done.length > 1 ? `les ${done.length} notes réglées` : "la note réglée"}`}</button>}
    {edit && <NoteSheet note={edit} side={side(edit)} onClose={() => setEdit(null)} />}
  </>;
}

function NoteSheet({ note, side, onClose }: { note: PlaceNote; side: Side; onClose: () => void }) {
  const [body, setBody] = useState(note.body);
  return (
    <Sheet title="Note" onClose={onClose} footer={<>
      <button className="btn danger" onClick={() => { store.remove("place_notes", note.id); onClose(); }}><Trash2 />Retirer</button>
      <button className="btn primary" disabled={!body.trim()} onClick={() => { store.put("place_notes", { ...note, body: body.trim() }); onClose(); }}>Enregistrer</button></>}>
      <SheetAction screen="notes" side={side} onDone={onClose} />
      <Field label="Note"><textarea className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
    </Sheet>
  );
}

// ---------- Inventory ----------
type Counting = { place: Place; items: PlaceItem[]; due: boolean; stay: ReturnType<typeof inventoryStay>; actor: string | null; tz: string;
  task: { done: boolean; text: string } | null; onFinish?: () => void; from: string | null };
function Inventory({ place, items, due, stay, actor, tz, task, onFinish, from }: Counting) {
  const [counting, setCounting] = useState(due), [sheet, setSheet] = useState<PlaceItem | null>(null), [name, setName] = useState("");
  useEffect(() => { setCounting(due); }, [due]); // the task ticked elsewhere, or the last days begin while the screen is open
  const at = lastCheck(items), seen = (i: PlaceItem) => (stay ? checkedFor(i, stay, tz) : false);
  const on = (i: PlaceItem, s: ItemState) => i.state === s && (!stay || seen(i)); // for this inventory, not an earlier one
  const left = items.filter((i) => !seen(i)).length;
  const count = (i: PlaceItem, patch: Partial<PlaceItem>) => store.put("place_items", { ...i, ...patch, checked_at: new Date().toISOString(), checked_by: actor });
  const add = () => {
    const n = name.trim(); if (!n) return;
    if (items.some((i) => norm(i.name) === norm(n))) return toast("Déjà dans l'inventaire.");
    store.put("place_items", { place_id: place.id, name: cap(n), state: "ok", quantity: null, note: null, checked_at: new Date().toISOString(), checked_by: actor, sort_order: 0 });
    setName("");
  };
  const bring = items.filter(toBring);
  return <>
    <div className="section-title"><h2 className="grow">Inventaire</h2>
      {!due && <button className="btn small" onClick={() => setCounting(!counting)}>{counting ? "Fermer" : "Mettre à jour"}</button>}</div>
    {due && <p className="muted small" style={{ margin: 0 }}>Avant de partir, dis ce qui reste ici : ce sera rappelé avant le prochain départ.</p>}
    {!due && (task?.done || at || from) && <p className="muted small" style={{ margin: 0 }}>
      {task?.done ? task.text : at ? `Dernier passage : ${fmtDay(partsIn(Date.parse(at), tz).day, { weekday: "long", month: "long" })}` : ""}
      {from && `${at ? ". " : ""}À faire à partir du ${fmtDay(from, { weekday: "long", month: "long" })}.`}</p>}
    {counting && <Dictation place={place} />}
    {!counting && bring.length > 0 && <div className="card warn">À apporter : <b>{bring.map((i) => i.name).join(", ")}</b></div>}
    <div className="card flush list">
      {items.map((i) => counting ? (
        <div key={i.id} className="count-row">
          <div className="row"><button className="grow words" onClick={() => setSheet(i)}><b>{i.name}</b>{(i.note || (stay && !seen(i))) && <span className="small muted">{[i.note, stay && !seen(i) ? `pas encore vérifié${i.state ? ` (avant : ${stateText(i)})` : ""}` : ""].filter(Boolean).join(" · ")}</span>}</button>
            <span className="row count-qty">
              <button className="icon-btn" disabled={!i.quantity} onClick={() => count(i, { quantity: i.quantity! - 1, state: i.quantity === 1 ? "none" : i.state })} aria-label={`Un de moins : ${i.name}`}><Minus /></button>
              <span className="num">{i.quantity ?? (i.state === "none" ? 0 : "–")}</span>
              <button className="icon-btn" onClick={() => count(i, { quantity: (i.quantity ?? 0) + 1, state: i.state === "low" ? "low" : "ok" })} aria-label={`Un de plus : ${i.name}`}><Plus /></button>
            </span></div>
          <div className="chips">{STATES.map((s) => (
            <button key={s} className={`chip small ${on(i, s) ? "on" : ""}`} aria-pressed={on(i, s)} onClick={() => count(i, { state: s, quantity: s === "none" ? null : i.quantity })}>{STATE_LABEL[s]}</button>
          ))}</div>
        </div>
      ) : (
        <button key={i.id} onClick={() => setSheet(i)}><span className="grow words"><span>{i.name}</span>{i.note && <span className="small muted">{i.note}</span>}</span>
          <span className={`tag ${toBring(i) ? "warn" : ""}`}>{cap(stateText(i))}</span></button>
      ))}
      {!items.length && <div className="muted">{counting ? "Dicte ou ajoute ce qui est gardé ici : lingettes, crème, pyjamas…" : "Rien de noté encore."}</div>}
    </div>
    {counting && <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ajouter un article" enterKeyHint="done" aria-label="Nouvel article" />
      <button className="btn" disabled={!name.trim()}><Plus />Ajouter</button>
    </form>}
    {due && onFinish && <button className="btn primary big" onClick={() => { onFinish(); setCounting(false); }}>Inventaire terminé</button>}
    {due && items.length > 0 && left > 0 && <p className="tiny muted" style={{ margin: 0 }}>{plural(left, "article")} pas encore {left > 1 ? "vérifiés" : "vérifié"} : {left > 1 ? "ils garderont leur" : "il gardera sa"} dernière valeur.</p>}
    {sheet && <ItemSheet item={sheet} items={items} onClose={() => setSheet(null)} />}
  </>;
}

// Said while walking around the house: the words are written here (one can correct them), then Claude files them
function Dictation({ place }: { place: Place }) {
  const { acting } = useSession(), { online } = useSyncStatus();
  const [text, setText] = useState(""), [phase, setPhase] = useState<"idle" | "listening" | "thinking">("idle"), [reply, setReply] = useState("");
  const rec = useRef<Listening | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  const mic = () => {
    if (phase === "listening") { rec.current?.stop(); return; }
    const before = text.trim(); setReply("");
    rec.current = dictate({ text: (t) => setText([before, t].filter(Boolean).join(", ")), end: (why) => { setPhase("idle"); if (why) setReply(WHY[why]); } });
    setPhase(rec.current ? "listening" : "idle");
  };
  const send = async () => {
    rec.current?.stop();
    const said = text.trim(); if (!said) return;
    setPhase("thinking"); setReply("");
    const a = await ask(said, [], acting?.id ?? null, place.id);
    if (!a.error) setText(""); // refused or no network: the words stay, to send them again
    setReply(a.reply); setPhase("idle");
  };
  return (
    <div className="card col">
      <Field label="Dicter l'inventaire">
        <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} readOnly={phase === "thinking"}
          placeholder={phase === "listening" ? "Je t'écoute…" : "Trois paquets de lingettes, plus de crème hydratante, les pyjamas sont là"} />
      </Field>
      <div className="row">
        {canListen() && <button className={`btn grow ${text.trim() ? "" : "primary"}`} disabled={phase === "thinking"} onClick={mic}>{phase === "listening" ? <><Square />Arrêter</> : <><Mic />{text.trim() ? "Continuer" : "Dicter"}</>}</button>}
        {(!!text.trim() || !canListen()) && <button className="btn primary grow" disabled={!text.trim() || phase === "thinking" || !online} onClick={() => void send()}>{phase === "thinking" ? <><Loader className="spin" />Un instant…</> : "Enregistrer"}</button>}
      </div>
      {!online && <span className="small muted">Sans réseau, la dictée attend : coche à la main ci-dessous, ce sera envoyé plus tard.</span>}
      {!canListen() && online && <span className="small muted">Ici, dicte avec le micro du clavier.</span>}
      {reply && <span className="small" role="status">{reply}</span>}
    </div>
  );
}

function ItemSheet({ item, items, onClose }: { item: PlaceItem; items: PlaceItem[]; onClose: () => void }) {
  const [name, setName] = useState(item.name), [note, setNote] = useState(item.note ?? "");
  const save = () => {
    if (!name.trim()) return toast("Donne un nom.");
    if (items.some((i) => i.id !== item.id && norm(i.name) === norm(name))) return toast("Un autre article porte déjà ce nom.");
    store.put("place_items", { ...(store.byId("place_items", item.id) ?? item), name: name.trim(), note: note.trim() || null });
    onClose();
  };
  return (
    <Sheet title="Article" onClose={onClose} footer={<>
      <button className="btn danger" onClick={() => { store.remove("place_items", item.id); onClose(); }}><Trash2 />Retirer</button>
      <button className="btn primary" onClick={save}>Enregistrer</button></>}>
      <Field label="Nom"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Précision"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Paquets, taille 2, dans le tiroir…" /></Field>
    </Sheet>
  );
}
