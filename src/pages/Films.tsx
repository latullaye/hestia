// Films and series to watch: the family's ideas, where each one can be seen tonight (Netflix, Crave, or downloaded) and
// what is still to download, how far along a series is. Seen together, once; a film seen opens its Letterboxd page on the
// phone (not at the kiosk). What a title is and where it plays comes from TMDB, through the server (functions/watch).
import { Check, Clapperboard, ExternalLink, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fmtDay } from "@shared/time.ts";
import { letterboxdUser } from "@shared/letterboxd.ts";
import { posterUrl } from "@shared/tmdb.ts";
import type { Found } from "@shared/tmdb.ts";
import { KIND_LABEL, STATUS_LABEL, type Where, aired, awaited, coming, letterboxdUrl, nextSeason, runtimeLabel, serviceLabel, seriesStatus, titleOf, titles, whereLabel, whereToWatch } from "@shared/watch.ts";
import { SwipeHint, SwipeRow, type Side } from "../components/SwipeRow";
import { CheckBox, Empty, Field, MemberChips, Segmented, Sheet, SyncPill, confirmDialog, toast } from "../components/ui";
import { demoSearch } from "../lib/demo";
import { useHousehold, useMembers, useTable, useToday } from "../lib/hooks";
import { useSession } from "../lib/session";
import { store } from "../lib/store";
import { changed, toastUndo } from "../lib/undo";
import { ago } from "../lib/trip";
import { callFunction } from "../lib/supabase";
import type { WatchItem, WatchSeason } from "../lib/types";

type Tab = "a_voir" | "vu";
type KindFilter = "all" | "movie" | "tv";

export function Films() {
  const { tz } = useHousehold(), today = useToday(tz);
  const items = useTable("watch_items"), seasons = useTable("watch_seasons");
  const [tab, setTab] = useState<Tab>("a_voir"), [kind, setKind] = useState<KindFilter>("all");
  const [openId, setOpenId] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const seasonsOf = useMemo(() => {
    const by = new Map<string, WatchSeason[]>();
    for (const s of seasons) if (!s.deleted_at) by.set(s.item_id, [...(by.get(s.item_id) ?? []), s]);
    for (const xs of by.values()) xs.sort((a, b) => a.number - b.number);
    return (id: string) => by.get(id) ?? [];
  }, [seasons]);
  const live = items.filter((i) => !i.deleted_at && (kind === "all" || i.kind === kind));
  const newest = (a: WatchItem, b: WatchItem) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  const where = (i: WatchItem) => whereToWatch(i, seasonsOf(i.id));
  const waits = (i: WatchItem) => i.kind === "tv" && !!awaited(seasonsOf(i.id), today);

  // To watch: under way first, then ready tonight, then to download, then not checked yet, then the seasons to come
  const toWatch = live.filter((i) => (i.status === "a_voir" || i.status === "en_cours") && !waits(i)).sort(newest);
  const groups: { title: string; hint?: string; rows: WatchItem[] }[] = tab === "a_voir" ? [
    { title: "En cours", rows: toWatch.filter((i) => i.status === "en_cours") },
    { title: "Prêt à regarder", hint: "Sur Netflix ou Crave, ou déjà téléchargé", rows: toWatch.filter((i) => i.status === "a_voir" && isReady(where(i))) },
    { title: "À télécharger", hint: "Ni sur Netflix ni sur Crave au Canada", rows: toWatch.filter((i) => i.status === "a_voir" && where(i).kind === "download" && !isReady(where(i))) },
    { title: "Disponibilité à vérifier", rows: toWatch.filter((i) => i.status === "a_voir" && where(i).kind === "unknown") },
    { title: "À venir", hint: "Une saison pas encore sortie, marquée à voir", rows: live.filter((i) => i.status !== "abandonne" && waits(i))
      .sort((a, b) => String(awaited(seasonsOf(a.id), today)?.air_date ?? "9").localeCompare(String(awaited(seasonsOf(b.id), today)?.air_date ?? "9"))) },
  ] : [
    { title: "Vus", rows: live.filter((i) => i.status === "vu").sort((a, b) => String(b.watched_on ?? "").localeCompare(String(a.watched_on ?? ""))) },
    { title: "Abandonnés", rows: live.filter((i) => i.status === "abandonne").sort(newest) },
  ];
  const open = items.find((i) => i.id === openId && !i.deleted_at);

  return (
    <div className="page">
      <div className="top"><h1 className="grow">Films et séries</h1><SyncPill /><button className="btn small primary" onClick={() => setAdding(true)}><Plus />Ajouter</button></div>
      <Segmented value={tab} onChange={setTab} options={[{ value: "a_voir", label: "À voir" }, { value: "vu", label: "Vus" }]} />
      <div className="chips">
        {([["all", "Tout"], ["movie", "Films"], ["tv", "Séries"]] as const).map(([k, label]) => (
          <button key={k} type="button" className={`chip small ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>

      {tab === "a_voir" && groups.some((g) => g.rows.length) && <SwipeHint screen="films">Glisse à droite ce que vous avez vu. Touche la ligne pour l'ouvrir.</SwipeHint>}

      {groups.filter((g) => g.rows.length).map((g) => (
        <section key={g.title} className="col" style={{ gap: 8 }}>
          <div className="section-title"><h2 className="grow">{g.title}</h2><span className="small muted">{g.rows.length}</span></div>
          {g.hint && <p className="tiny muted" style={{ margin: "0 2px" }}>{g.hint}</p>}
          <div className="card flush list">
            {g.rows.map((i) => <ItemRow key={i.id} item={i} seasons={seasonsOf(i.id)} today={today} onOpen={() => setOpenId(i.id)} />)}
          </div>
        </section>
      ))}
      {!groups.some((g) => g.rows.length) && (
        <Empty>{tab === "a_voir" ? "Rien à voir pour l'instant. Ajoute une idée de film ou de série." : "Rien de vu encore."}</Empty>
      )}
      <LetterboxdCard />
      <p className="tiny muted">Fiches et affiches : TMDB (ce produit utilise l'API de TMDB sans être approuvé ni certifié par TMDB).
        Disponibilités au Canada : JustWatch, vérifiées chaque matin.</p>

      {open && <ItemSheet item={open} seasons={seasonsOf(open.id)} today={today} onClose={() => setOpenId(null)} />}
      {adding && <AddSheet items={items} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); setOpenId(id); }} />}
    </div>
  );
}

const isReady = (w: Where) => w.kind === "service" || (w.kind === "download" && w.done);

function Poster({ item, size }: { item: { poster_path: string | null }; size: "small" | "big" }) {
  const url = posterUrl(item.poster_path, size === "big" ? "w185" : "w92");
  return url ? <img className={`cover ${size}`} src={url} alt="" loading="lazy" /> : <span className={`cover ${size} none`} aria-hidden><Clapperboard /></span>;
}

function WhereTag({ w }: { w: Where }) {
  if (w.kind === "service") return <>{w.services.map((s) => <span key={s} className="tag accent">{serviceLabel(s)}</span>)}</>;
  return <span className={`tag ${w.kind === "download" && w.done ? "accent" : ""}`}>{whereLabel(w)}</span>;
}

function meta(item: WatchItem) {
  return [KIND_LABEL[item.kind], item.year, runtimeLabel(item.runtime, item.kind)].filter(Boolean).join(" · ");
}

function ItemRow({ item, seasons, today, onOpen }: { item: WatchItem; seasons: WatchSeason[]; today: string; onOpen: () => void }) {
  const next = item.kind === "tv" ? nextSeason(seasons, today) : undefined, members = useMembers(), { isKiosk } = useSession();
  const wait = item.kind === "tv" ? awaited(seasons, today) : undefined;
  const sub = [meta(item), next && item.status === "en_cours" ? `saison ${next.number} à voir` : "", wait ? `saison ${wait.number} ${comingWhen(wait)}` : "", item.status === "vu" && item.watched_on ? `vu le ${fmtDay(item.watched_on, { weekday: undefined, day: "numeric", month: "long" })}` : "",
    item.proposed_by ? `idée de ${members.name(item.proposed_by)}` : ""].filter(Boolean).join(" · ");
  return (
    <SwipeRow screen="films" name={titleOf(item)} className="watch-row" right={seenSide(item, seasons, today, isKiosk)} done={item.status === "vu"} onTap={onOpen} lead={<Poster item={item} size="small" />}>
      <span className="grow col" style={{ gap: 3 }}>
        <b>{titleOf(item)}</b>
        <span className="small muted">{sub}</span>
        {item.status !== "vu" && item.status !== "abandonne" && !wait && <span className="row wrap" style={{ gap: 5 }}><WhereTag w={whereToWatch(item, seasons)} /></span>}
      </span>
    </SwipeRow>
  );
}

// ---------- Seen: from the list (swiped) or from the sheet, with « Annuler » ----------
const putItem = (item: WatchItem, patch: Partial<WatchItem>) => changed("watch_items", item, store.put("watch_items", { ...item, ...patch }));
const putSeason = (s: WatchSeason, patch: Partial<WatchSeason>) => changed("watch_seasons", s, store.put("watch_seasons", { ...s, ...patch }));

// A season ticked: the series follows (none seen: to watch; all: seen; else under way), unless it was dropped
function markSeason(item: WatchItem, seasons: WatchSeason[], s: WatchSeason, field: "seen_at" | "downloaded_at", on: boolean, today: string) {
  const changes = [putSeason(s, { [field]: on ? new Date().toISOString() : null })];
  if (field !== "seen_at") return;
  if (item.status !== "abandonne") {
    const status = seriesStatus(seasons.map((x) => (x.id === s.id ? { ...x, seen_at: on ? "now" : null } : x)), today);
    if (status !== item.status) changes.push(putItem(item, { status, watched_on: status === "vu" ? today : null }));
  }
  toastUndo(`${titleOf(item)} : saison ${s.number} ${on ? "vue" : "à revoir"}`, changes);
}

// From the sheet, Letterboxd opens in the same tap (a browser lets a page open a tab only then); after a swipe, which
// should not leave the list, it is a button beside « Annuler ». Never on the kitchen's screen.
function seeAll(item: WatchItem, seasons: WatchSeason[], today: string, isKiosk: boolean, open: boolean) {
  const lb = isKiosk ? null : letterboxdUrl(item), note = () => window.open(lb!, "_blank", "noopener");
  if (lb && open) note();
  const changes = item.kind === "tv" ? aired(seasons, today).filter((s) => !s.seen_at).map((s) => putSeason(s, { seen_at: new Date().toISOString() })) : [];
  changes.push(putItem(item, { status: "vu", watched_on: today }));
  toastUndo(lb && open ? "Vu : note-le sur Letterboxd" : `${titleOf(item)} : vu`, changes, lb && !open ? [{ label: "Noter", run: note }] : []);
}

// What a swipe to the right says of a title; nothing for a series with no season to watch yet
function seenSide(item: WatchItem, seasons: WatchSeason[], today: string, isKiosk: boolean): Side | undefined {
  if (item.status === "vu" || item.status === "abandonne") return { label: "À revoir", icon: Undo2, run: () => toastUndo(`${titleOf(item)} : à voir`, [putItem(item, { status: "a_voir", watched_on: null })]) };
  if (item.kind === "movie") return { label: "Vu", icon: Check, run: () => seeAll(item, seasons, today, isKiosk, false) };
  const next = nextSeason(seasons, today);
  return next && { label: `Saison ${next.number} vue`, icon: Check, run: () => markSeason(item, seasons, next, "seen_at", true, today) };
}

function ItemSheet({ item, seasons, today, onClose }: { item: WatchItem; seasons: WatchSeason[]; today: string; onClose: () => void }) {
  const { isKiosk } = useSession(), members = useMembers();
  const [note, setNote] = useState(item.note ?? "");
  const w = whereToWatch(item, seasons), out = aired(seasons, today), later = coming(seasons, today), t = titles(item);
  const lb = letterboxdUrl(item), seen = item.status === "vu";
  const save = (patch: Partial<WatchItem>) => store.put("watch_items", { ...item, ...patch });
  const tickSeason = (s: WatchSeason, field: "seen_at" | "downloaded_at", on: boolean) => markSeason(item, seasons, s, field, on, today);
  const markSeen = () => { seeAll(item, seasons, today, isKiosk, true); onClose(); };
  const askSeason = async (s: WatchSeason) => {
    const label = s.name || `Saison ${s.number}`;
    if (await confirmDialog({ title: s.seen_at ? `Remettre ${label} à voir ?` : `${label} vue ?`, changes: [], ok: s.seen_at ? "Remettre" : "Vue" })) tickSeason(s, "seen_at", !s.seen_at);
  };
  const drop = async () => {
    if (!(await confirmDialog({ title: `Retirer ${t.main} ?`, changes: [{ label: "Liste", to: "retiré (reste au journal)" }], ok: "Retirer", danger: true }))) return;
    save({ deleted_at: new Date().toISOString() }); onClose();
  };
  return (
    <Sheet title={t.main} onClose={onClose} footer={
      seen ? <>
        <button className="btn" onClick={() => save({ status: "a_voir", watched_on: null })}>Remettre à voir</button>
        {lb && !isKiosk && <a className="btn primary" href={lb} target="_blank" rel="noopener"><ExternalLink />Letterboxd</a>}
      </> : <>
        <button className="btn" onClick={onClose}>Fermer</button>
        <button className="btn primary" onClick={markSeen}>{item.kind === "tv" ? "Toute la série vue" : "Vu"}</button>
      </>
    }>
      <div className="row top watch-head">
        <Poster item={item} size="big" />
        <div className="col grow" style={{ gap: 6 }}>
          <span className="small muted">{meta(item)}</span>
          {t.other && <span className="small muted">{t.other}</span>}
          {!!item.genres?.length && <span className="small">{item.genres.join(", ")}</span>}
          {item.credits && <span className="small muted">{item.credits}</span>}
          {item.rating != null && <span className="small muted">Note TMDB {String(item.rating).replace(".", ",")} sur 10</span>}
          <span className="row wrap" style={{ gap: 5 }}>
            <span className="tag">{STATUS_LABEL[item.status]}{seen && item.watched_on ? ` le ${fmtDay(item.watched_on, { weekday: undefined, day: "numeric", month: "long", year: "numeric" })}` : ""}</span>
            {!seen && <WhereTag w={w} />}
          </span>
        </div>
      </div>
      {item.overview && <p className="small" style={{ margin: 0 }}>{item.overview}</p>}

      {item.providers && (item.providers.rent.length > 0 || item.providers.buy.length > 0 || item.providers.link) && (
        <div className="small muted">
          {item.providers.rent.length > 0 && <div>En location : {item.providers.rent.join(", ")}</div>}
          {item.providers.buy.length > 0 && <div>À l'achat : {item.providers.buy.join(", ")}</div>}
          {item.providers.link && <a href={item.providers.link} target="_blank" rel="noopener">Toutes les offres au Canada</a>}
        </div>
      )}
      {!item.tmdb_id && <p className="small muted" style={{ margin: 0 }}>Ajouté sans fiche TMDB : la disponibilité n'est pas vérifiée.</p>}

      {item.kind === "movie" && w.kind !== "service" && !seen && (
        <button type="button" className="card row tap" onClick={() => save({ downloaded_at: item.downloaded_at ? null : new Date().toISOString() })}>
          <CheckBox on={!!item.downloaded_at} /><span className="grow">Téléchargé</span>
        </button>
      )}

      {item.kind === "tv" && seasons.length > 0 && (
        <div className="card flush list">
          <div className="head"><b>Saisons</b></div>
          {out.map((s) => (
            <SwipeRow key={s.id} screen="films" name={s.name || `Saison ${s.number}`} done={!!s.seen_at} stays onTap={() => void askSeason(s)}
              right={{ label: s.seen_at ? "À revoir" : "Vue", icon: s.seen_at ? Undo2 : Check, run: () => tickSeason(s, "seen_at", !s.seen_at) }}
              lead={s.seen_at ? <span className="lead"><Check className="ok" /></span> : undefined}
              after={w.kind === "download" && !s.seen_at && (
                <button type="button" className={`chip small ${s.downloaded_at ? "on" : ""}`} onClick={() => tickSeason(s, "downloaded_at", !s.downloaded_at)}>
                  {s.downloaded_at ? "Téléchargée" : "À télécharger"}
                </button>
              )}>
                <span className="grow col" style={{ gap: 1 }}><span>{s.name || `Saison ${s.number}`}</span>
                  <span className="tiny muted">{[s.episode_count ? `${s.episode_count} épisodes` : "", s.air_date?.slice(0, 4)].filter(Boolean).join(" · ")}</span></span>
            </SwipeRow>
          ))}
          {later.map((s) => (
            <div key={s.id} className="season-row">
              <span className="grow col" style={{ gap: 1 }}><span className="muted">{s.name || `Saison ${s.number}`}</span>
                <span className="tiny muted">{comingWhen(s)}</span></span>
              <button type="button" className={`chip small ${s.wanted_at ? "on" : ""}`} aria-pressed={!!s.wanted_at}
                onClick={() => store.put("watch_seasons", { ...s, wanted_at: s.wanted_at ? null : new Date().toISOString() })}>
                {s.wanted_at ? "À voir" : "Marquer à voir"}
              </button>
            </div>
          ))}
        </div>
      )}

      <Field label="Idée de"><MemberChips single value={item.proposed_by ? [item.proposed_by] : []} options={members.family} onChange={(ids) => save({ proposed_by: ids[0] ?? null })} /></Field>
      <Field label="Note"><textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)}
        onBlur={() => { if ((item.note ?? "") !== note.trim()) save({ note: note.trim() || null }); }} placeholder="Conseillé par…, pour un soir de pluie…" /></Field>

      <div className="row wrap" style={{ gap: 8 }}>
        {item.status !== "abandonne" && !seen && <button className="btn small" onClick={() => { save({ status: "abandonne" }); onClose(); }}>Abandonner</button>}
        {item.status === "abandonne" && <button className="btn small" onClick={() => save({ status: seriesOrToWatch(item, seasons, today) })}>Reprendre</button>}
        <button className="btn small danger" onClick={drop}><Trash2 />Retirer</button>
      </div>
    </Sheet>
  );
}
const comingWhen = (s: WatchSeason) => (s.air_date ? `le ${fmtDay(s.air_date, { weekday: undefined, day: "numeric", month: "long", year: "numeric" })}` : "à venir, date inconnue");
const seriesOrToWatch = (item: WatchItem, seasons: WatchSeason[], today: string) => (item.kind === "tv" ? seriesStatus(seasons, today) : "a_voir");

// Find a title in TMDB (through the server), pick it: it is added at once, the server fills in the rest
function AddSheet({ items, onClose, onOpen }: { items: WatchItem[]; onClose: () => void; onOpen: (id: string) => void }) {
  const { me, demo, isKiosk } = useSession(), members = useMembers();
  const [q, setQ] = useState(""), [kind, setKind] = useState<KindFilter>("all");
  const [found, setFound] = useState<Found[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [by, setBy] = useState<string[]>(me && !isKiosk ? [me.id] : []);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setFound(null); setError(null); return; }
    let stop = false;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const results = demo ? demoSearch(text) : (await callFunction<{ results: Found[] }>("watch", { search: text, kind: kind === "all" ? undefined : kind })).results;
        if (!stop) { setFound(results.filter((f) => kind === "all" || f.kind === kind)); setError(null); }
      } catch (e) {
        if (!stop) { setFound([]); setError((e as { status?: number }).status === 503 ? "La recherche n'est pas encore branchée (clé TMDB manquante)." : "Recherche impossible pour l'instant (réseau ?)."); }
      } finally { if (!stop) setBusy(false); }
    }, 350);
    return () => { stop = true; clearTimeout(t); };
  }, [q, kind, demo]);

  const add = (row: Pick<WatchItem, "kind" | "tmdb_id" | "title" | "year" | "poster_path"> & { original_title?: string | null }) => {
    const dup = row.tmdb_id ? items.find((i) => !i.deleted_at && i.kind === row.kind && i.tmdb_id === row.tmdb_id) : undefined;
    if (dup) { toast("Déjà dans la liste"); onOpen(dup.id); return; }
    // (original_title is the server's: shown at once here, written by the server a moment later)
    const it = store.put("watch_items", { ...row, status: "a_voir", proposed_by: by[0] ?? null, note: null, downloaded_at: null, watched_on: null });
    toast(`Ajouté : ${titleOf(row)}`);
    onOpen(it.id);
  };
  return (
    <Sheet title="Ajouter un film ou une série" onClose={onClose}>
      <div className="search-field"><Search /><input className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titre (en français ou original)" enterKeyHint="search" /></div>
      <Segmented value={kind} onChange={setKind} options={[{ value: "all", label: "Tout" }, { value: "movie", label: "Film" }, { value: "tv", label: "Série" }]} />
      <Field label="Idée de"><MemberChips single value={by} options={members.family} onChange={setBy} /></Field>
      {busy && !found && <p className="small muted">Recherche…</p>}
      {error && <p className="small muted">{error}</p>}
      {found && found.length > 0 && (
        <div className="card flush list">
          {found.map((f) => (
            <button key={`${f.kind}-${f.tmdb_id}`} className="watch-row" onClick={() => add({ kind: f.kind, tmdb_id: f.tmdb_id, title: f.title, year: f.year, poster_path: f.poster_path, original_title: f.original_title })}>
              <Poster item={f} size="small" />
              <span className="grow col" style={{ gap: 3 }}>
                <b>{titleOf(f)}</b>
                <span className="small muted">{[KIND_LABEL[f.kind], f.year, titles(f).other].filter(Boolean).join(" · ")}</span>
              </span>
              <Plus size={18} className="muted" />
            </button>
          ))}
        </div>
      )}
      {found && q.trim().length >= 2 && (
        <div className="col" style={{ gap: 6 }}>
          <span className="tiny muted">{found.length ? "Pas dans la liste ?" : "Rien trouvé."} Ajouter « {q.trim()} » sans fiche :</span>
          <div className="row" style={{ gap: 8 }}>
            {(kind === "all" ? (["movie", "tv"] as const) : [kind]).map((k) => (
              <button key={k} className="btn small" onClick={() => add({ kind: k, tmdb_id: null, title: q.trim(), year: null, poster_path: null })}>Comme {KIND_LABEL[k].toLowerCase()}</button>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}

// Letterboxd, linked by each adult with their user name: the server reads the public profile (diary and watchlist) every
// two hours and when this screen opens (no more than every 15 minutes). Nothing is written there (no API for that).
function LetterboxdCard() {
  const { me, demo, isAdult } = useSession(), members = useMembers();
  const mine = me ? members.byId.get(me.id) ?? me : null, user = mine?.letterboxd_user ?? null;
  const [editing, setEditing] = useState(false), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ at: number; error: string | null } | null>(null);
  const sync = async (quiet = false) => {
    if (demo) { if (!quiet) toast("En démo, rien n'est lu sur Letterboxd"); return; }
    setBusy(true);
    try {
      const r = await callFunction<{ seen: number; added: number; errors: string[] }>("watch", { letterboxd: true });
      setLast({ at: Date.now(), error: r.errors[0] ?? null });
      localStorage.setItem("hestia.letterboxd", String(Date.now()));
      const said = [r.seen ? `${r.seen} vu${r.seen > 1 ? "s" : ""}` : "", r.added ? `${r.added} ajouté${r.added > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ");
      if (!quiet || said) toast(said ? `Letterboxd : ${said}` : r.errors.length ? "Letterboxd n'a pas pu être lu" : "Letterboxd : rien de nouveau");
    } catch (e) {
      setLast({ at: Date.now(), error: (e as Error).message });
      if (!quiet) toast("Letterboxd n'a pas pu être lu");
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!user || demo || Date.now() - Number(localStorage.getItem("hestia.letterboxd") ?? 0) < 15 * 60_000) return;
    void sync(true);
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mine || !isAdult) return null;
  const save = (u: string | null) => { store.put("members", { ...mine, letterboxd_user: u }); setEditing(false); if (u) setTimeout(() => void sync(), 1500); };
  const name = letterboxdUser(text);
  const error = last?.error ?? mine.letterboxd_error ?? null;
  const at = last?.at ?? (mine.letterboxd_synced_at ? Date.parse(mine.letterboxd_synced_at) : null);

  if (editing || !user) return (
    <div className="card col" style={{ gap: 8 }}>
      <b>Letterboxd</b>
      <span className="small muted">Relie ton compte : les films que tu notes sur Letterboxd passent dans les vus, et ta liste à voir de
        Letterboxd arrive ici. Le profil doit être public ; Hestia ne fait que le lire.</span>
      {editing || user ? <>
        <Field label="Ton nom d'utilisateur Letterboxd"><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="ex. alex ou letterboxd.com/alex" autoCapitalize="off" autoCorrect="off" /></Field>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small" onClick={() => setEditing(false)}>Annuler</button>
          <button className="btn small primary" disabled={!name} onClick={() => save(name)}>Relier</button>
        </div>
      </> : <button className="btn small" style={{ alignSelf: "flex-start" }} onClick={() => { setText(""); setEditing(true); }}>Relier mon compte</button>}
    </div>
  );
  return (
    <div className="card col" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <b className="grow">Letterboxd · {user}</b>
        <button className="btn small" disabled={busy} onClick={() => void sync()}>{busy ? "Lecture…" : "Synchroniser"}</button>
      </div>
      <span className="small muted">Les films notés là-bas sont vus ici ; ta liste à voir y arrive.{at ? ` Lu ${ago(new Date(at).toISOString(), Date.now())}.` : ""}</span>
      {error && <span className="small" style={{ color: "var(--danger)" }}>{error}</span>}
      <div className="row wrap" style={{ gap: 8 }}>
        <a className="btn small" href={`https://letterboxd.com/${user}/`} target="_blank" rel="noopener"><ExternalLink />Mon profil</a>
        <button className="btn small" onClick={() => { setText(user); setEditing(true); }}>Changer</button>
        <button className="btn small" onClick={() => save(null)}>Délier</button>
      </div>
    </div>
  );
}
