// Shopping lists. « À acheter », in the store: what is needed, by aisle in walking order; swiped right, it is in the cart.
// « Tous les articles », at home: going through the cupboards, swiped right, it is to buy. Also: add an item (known ones
// come back with a tap), tidy the aisles.
import { ArrowDown, ArrowUp, Ban, Check, ExternalLink, Plus, Settings2, ShoppingCart, Store, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { norm } from "@shared/time.ts";
import { Glyph, IconPicker } from "../components/icons";
import { SheetAction, SwipeHint, SwipeRow, type Side } from "../components/SwipeRow";
import { Empty, Field, Fold, Segmented, Sheet, SyncPill, toast } from "../components/ui";
import { cartOf } from "../lib/cart";
import { useNow, useTable } from "../lib/hooks";
import { store } from "../lib/store";
import { changed, toastUndo } from "../lib/undo";
import type { ShoppingItem, ShoppingList, ShoppingSection } from "../lib/types";

const stem = (s: string) => norm(s).split(" ").map((w) => (w.length > 3 ? w.replace(/(s|x)$/, "") : w)).join(" ");
const write = (i: ShoppingItem, patch: Partial<ShoppingItem>, text: string) => toastUndo(text, [changed("shopping_items", i, store.put("shopping_items", { ...i, ...patch }))]);
export const buy = (i: ShoppingItem) => { const at = new Date().toISOString(); write(i, { needed: false, purchased_at: at, cart_at: at }, `${i.name} : au panier`); };
export const need = (i: ShoppingItem) => write(i, { needed: true, cart_at: null }, `${i.name} : à acheter`);
export const unneed = (i: ShoppingItem, text = `${i.name} : pas besoin`) => write(i, { needed: false }, text);

export function Shopping() {
  const lists = [...useTable("shopping_lists")].sort((a, b) => a.sort_order - b.sort_order);
  const allSections = useTable("shopping_sections"), allItems = useTable("shopping_items");
  const params = useParams(), navigate = useNavigate();
  const list = lists.find((l) => l.id === params.listId) || lists[0];
  const [text, setText] = useState("");
  const [home, setHome] = useState(false), now = useNow();
  const [editing, setEditing] = useState<string | null>(null), [elsewhere, setElsewhere] = useState<ShoppingItem | null>(null);
  const [manage, setManage] = useState(false);
  useEffect(() => { setText(""); }, [list?.id]);

  const sections = useMemo(() => allSections.filter((s) => s.list_id === list?.id).sort((a, b) => a.sort_order - b.sort_order), [allSections, list?.id]);
  const items = useMemo(() => allItems.filter((i) => i.list_id === list?.id), [allItems, list?.id]);
  if (!list) return <div className="page"><div className="top"><h1>Courses</h1></div><Empty>Aucune liste.</Empty></div>;

  const q = stem(text);
  const matches = q ? items.filter((i) => stem(i.name).includes(q)).sort((a, b) => Number(stem(b.name) === q) - Number(stem(a.name) === q) || a.name.localeCompare(b.name)).slice(0, 8) : [];
  const add = () => {
    const name = text.trim();
    if (!name) return;
    const known = items.find((i) => stem(i.name) === q);
    if (known) { if (known.needed) toast(`${known.name} est déjà sur la liste`); else need(known); }
    else store.put("shopping_items", { list_id: list.id, section_id: sections.find((s) => norm(s.name) === "autre")?.id ?? null, name: name[0].toUpperCase() + name.slice(1), note: null, needed: true, purchased_at: null, sort_order: 0 });
    setText("");
  };
  const cart = cartOf(items, Math.max(now, Date.now())), inCart = new Set(cart.map((i) => i.id));
  const visible = items.filter((i) => home || i.needed);
  const groups: { section: ShoppingSection | null; items: ShoppingItem[] }[] = [...sections.map((s) => ({ section: s as ShoppingSection | null, items: visible.filter((i) => i.section_id === s.id) })),
    { section: null, items: visible.filter((i) => !i.section_id || !sections.some((s) => s.id === i.section_id)) }].filter((g) => g.items.length);
  const sideOf = (i: ShoppingItem): Side => home
    ? (i.needed ? { label: "On en a", icon: Undo2, run: () => unneed(i, `${i.name} : on en a`) } : { label: "À acheter", icon: ShoppingCart, run: () => need(i) })
    : i.needed ? { label: "Au panier", icon: Check, run: () => buy(i) } : { label: "À racheter", icon: Undo2, run: () => need(i) };
  const row = (i: ShoppingItem) => (
    <SwipeRow key={`${home}${i.id}`} screen={home ? "pantry" : "shop"} name={i.name} round right={sideOf(i)} done={home ? false : !i.needed} stays={home} className={home && i.needed ? "need" : ""}
      left={!home && i.needed ? { label: "Pas ici", icon: Store, run: () => setElsewhere(i) } : undefined}
      lead={!home && !i.needed ? <span className="lead"><Check className="ok" /></span> : undefined} onTap={() => setEditing(i.id)}>
      <span className="grow"><span className={home || i.needed ? "" : "strike"}>{i.name}</span>{i.note ? <span className="small muted"> · {i.note}</span> : null}</span>
      {home && (i.needed ? <span className="tag accent">À acheter</span> : inCart.has(i.id) ? <span className="tag">Au panier</span> : null)}
    </SwipeRow>
  );
  const emptyCart = () => toastUndo("Panier vidé", cart.map((i) => changed("shopping_items", i, store.put("shopping_items", { ...i, cart_at: null }))));
  const edited = items.find((i) => i.id === editing);
  const left = items.filter((i) => i.needed).length;

  return (
    <div className="page desk-wide">
      <div className="top"><h1>Courses</h1><SyncPill /><button className="icon-btn" onClick={() => setManage(true)} aria-label="Organiser la liste"><Settings2 /></button></div>
      <div className="chips">{lists.map((l) => {
        const n = allItems.filter((i) => i.list_id === l.id && i.needed).length;
        return <button key={l.id} className={`chip ${l.id === list.id ? "on" : ""}`} onClick={() => navigate(`/shopping/${l.id}`)}><Glyph name={l.emoji} />{l.name}{n ? ` · ${n}` : ""}</button>;
      })}</div>
      {list.url && <a className="btn" href={list.url} target="_blank" rel="noreferrer"><ExternalLink />Ouvrir la liste {list.name} ({host(list.url)})</a>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input grow" placeholder={`Ajouter à ${list.name}…`} value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="done" />
        <button className="btn primary" disabled={!text.trim()}><Plus />Ajouter</button>
      </form>
      {matches.length > 0 && <div className="chips">{matches.map((i) => <button key={i.id} className={`chip small ${i.needed ? "on" : ""}`} onClick={() => { if (!i.needed) need(i); setText(""); }}>{i.needed ? "✓ " : "+ "}{i.name}</button>)}</div>}
      <Segmented value={home ? "home" : "store"} onChange={(v) => setHome(v === "home")} options={[{ value: "store", label: `À acheter (${left})` }, { value: "home", label: "Tous les articles" }]} />
      {groups.length > 0 && <SwipeHint key={String(home)} screen={home ? "pantry" : "shop"}>{home ? "Fais le tour des armoires : glisse à droite ce qui manque." : "Glisse à droite : au panier. À gauche : pas ici. Touche la ligne pour l'ouvrir."}</SwipeHint>}

      <div className="shop-sections">
      {groups.map((g) => (
        <div key={g.section?.id ?? "none"} className="card flush list">
          <div className="head label">{g.section ? <><Glyph name={g.section.emoji} />{g.section.name}</> : "Sans rayon"}</div>
          {g.items.sort((a, b) => a.name.localeCompare(b.name)).map(row)}
        </div>
      ))}
      </div>
      {!groups.length && <Empty>{home ? "Cette liste est vide." : "Rien à acheter. Ajoute un article, ou ouvre « Tous les articles » pour en remettre."}</Empty>}
      {!home && cart.length > 0 && <div><Fold title={`Dans le panier (${cart.length})`}>
        <div className="card flush list">{cart.map(row)}</div>
        <p className="small muted" style={{ margin: "10px 4px 6px" }}>Le panier se vide tout seul 3 heures après le dernier article.</p>
        <button className="btn" onClick={emptyCart}><Check />J'ai fini, vider le panier</button>
      </Fold></div>}

      {edited && <ItemSheet key={edited.id} item={edited} lists={lists} sections={allSections} action={<SheetAction screen={home ? "pantry" : "shop"} side={sideOf(edited)} onDone={() => setEditing(null)} />} onClose={() => setEditing(null)} />}
      {elsewhere && <ElsewhereSheet item={elsewhere} lists={lists} onClose={() => setElsewhere(null)} />}
      {manage && <ListSheet list={list} sections={sections} count={lists.length} onClose={() => setManage(false)} />}
    </div>
  );
}

// « Pas ici »: not found, or not needed after all
function ElsewhereSheet({ item, lists, onClose }: { item: ShoppingItem; lists: ShoppingList[]; onClose: () => void }) {
  const go = (run: () => void) => { onClose(); run(); };
  return (
    <Sheet title="Pas ici" onClose={onClose}>
      <p className="muted">{item.name}</p>
      <div className="card flush list options">
        {lists.filter((l) => l.id !== item.list_id).map((l) => <button key={l.id} type="button" onClick={() => go(() => write(item, { list_id: l.id, section_id: null }, `${item.name} : sur ${l.name}`))}><Store /><span className="grow">Mettre sur {l.name}</span></button>)}
        <button type="button" onClick={() => go(() => unneed(item))}><Ban /><span className="grow">Pas besoin cette fois</span></button>
      </div>
    </Sheet>
  );
}

function ItemSheet({ item, lists, sections, action, onClose }: { item: ShoppingItem; lists: ShoppingList[]; sections: ShoppingSection[]; action: ReactNode; onClose: () => void }) {
  const [f, setF] = useState({ name: item.name, note: item.note ?? "", list: item.list_id, section: item.section_id ?? "" });
  const mine = sections.filter((s) => s.list_id === f.list).sort((a, b) => a.sort_order - b.sort_order);
  const save = () => {
    if (!f.name.trim()) return;
    store.put("shopping_items", { ...item, name: f.name.trim(), note: f.note.trim() || null, list_id: f.list, section_id: mine.some((s) => s.id === f.section) ? f.section : null });
    onClose();
  };
  return (
    <Sheet title={item.name} onClose={onClose} footer={<>
      <button className="btn danger" onClick={() => { store.remove("shopping_items", item.id); onClose(); }}><Trash2 />Supprimer</button>
      {item.needed && <button className="btn" onClick={() => { unneed(item); onClose(); }}>Pas besoin</button>}
      <button className="btn primary" onClick={save}>Enregistrer</button></>}>
      {action}
      <Field label="Article"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Précision (quantité, marque…)"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="x12, sans lactose…" /></Field>
      <Field label="Liste"><select className="input" value={f.list} onChange={(e) => setF({ ...f, list: e.target.value, section: "" })}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      <Field label="Rayon"><select className="input" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })}><option value="">Sans rayon</option>{mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      {item.purchased_at && <p className="small muted">Dernier achat : {new Date(item.purchased_at).toLocaleDateString("fr-CA", { dateStyle: "long" })}{item.purchase_count ? ` · acheté ${item.purchase_count} fois` : ""}</p>}
    </Sheet>
  );
}

// The list itself: its name, its aisles in the order of the store, a new list
function ListSheet({ list, sections, count, onClose }: { list: ShoppingList; sections: ShoppingSection[]; count: number; onClose: () => void }) {
  const [name, setName] = useState(list.name), [emoji, setEmoji] = useState(list.emoji ?? "");
  const [link, setLink] = useState(list.url ?? ""), [withLink, setWithLink] = useState(!!list.url);
  const url = withLink && /^https?:\/\/\S+$/i.test(link.trim()) ? link.trim() : null;
  const close = () => {
    if (withLink && link.trim() && !url) return toast("Le lien doit commencer par https://");
    if (name.trim() && (name !== list.name || emoji !== (list.emoji ?? "") || url !== (list.url ?? null))) store.put("shopping_lists", { ...list, name: name.trim(), emoji: emoji.trim() || null, url });
    onClose();
  };
  const [section, setSection] = useState(""), [newList, setNewList] = useState("");
  const move = (i: number, by: number) => {
    const order = [...sections];
    const [s] = order.splice(i, 1);
    order.splice(i + by, 0, s);
    order.forEach((x, k) => { if (x.sort_order !== k + 1) store.put("shopping_sections", { ...x, sort_order: k + 1 }); });
  };
  return (
    <Sheet title="Organiser la liste" onClose={close}>
      <Field label="Nom de la liste"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Icône"><IconPicker value={emoji} onChange={(k) => setEmoji(k ?? "")} /></Field>
      <label className="switch"><input type="checkbox" checked={withLink} onChange={(e) => setWithLink(e.target.checked)} />Lien vers la liste du magasin (Amazon…)</label>
      {withLink && <input className="input" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" placeholder="https://…" autoFocus={!list.url} />}
      <span className="label">Rayons, dans l'ordre du magasin</span>
      <div className="card flush list">
        {sections.map((s, i) => (
          <div key={s.id}><span className="grow"><Glyph name={s.emoji} />{s.name}</span>
            <button className="icon-btn plain" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Monter"><ArrowUp /></button>
            <button className="icon-btn plain" disabled={i === sections.length - 1} onClick={() => move(i, 1)} aria-label="Descendre"><ArrowDown /></button>
            <button className="icon-btn plain" onClick={() => { if (confirm(`Retirer le rayon « ${s.name} » ? Ses articles passent « Sans rayon ».`)) store.remove("shopping_sections", s.id); }} aria-label="Retirer"><Trash2 /></button></div>
        ))}
        {!sections.length && <div className="muted">Pas de rayon : les articles sont en une seule liste.</div>}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (section.trim()) { store.put("shopping_sections", { list_id: list.id, name: section.trim(), emoji: null, sort_order: sections.length + 1 }); setSection(""); } }}>
        <input className="input grow" placeholder="Nouveau rayon" value={section} onChange={(e) => setSection(e.target.value)} /><button className="btn" disabled={!section.trim()}>Ajouter</button></form>
      <span className="label">Autre liste</span>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (newList.trim()) { store.put("shopping_lists", { name: newList.trim(), emoji: "receipt", sort_order: count + 1, show_on_kiosk: true }); setNewList(""); toast("Liste créée"); } }}>
        <input className="input grow" placeholder="Nouvelle liste (Marché, Animalerie…)" value={newList} onChange={(e) => setNewList(e.target.value)} /><button className="btn" disabled={!newList.trim()}>Créer</button></form>
      <button className="btn danger" onClick={() => { if (confirm(`Supprimer la liste « ${list.name} » et ses articles ?`)) { store.remove("shopping_lists", list.id); onClose(); } }}><Trash2 />Supprimer cette liste</button>
    </Sheet>
  );
}

// "amazon.ca" from "https://www.amazon.ca/hz/wishlist/…"
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
