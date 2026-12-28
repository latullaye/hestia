// Everything that is not a daily screen: birthdays, the activity log, settings, the kiosk view.
import { BOOK_ENTITY_TYPES } from "../lib/books-audit";
import { Bike, Building2, Cake, CalendarDays, ChevronRight, Clapperboard, Gift, History, House, Inbox as InboxIcon, KeyRound, ListChecks, Luggage, MonitorSmartphone, Plane, Settings, ShieldCheck, ShoppingCart, Users, Utensils } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, SyncPill } from "../components/ui";
import { fmtTime, relDay } from "@shared/time.ts";
import { type Line, type LogRow, type Lookup, type ModuleKey, MODULES, dayOf, describe } from "../lib/journal";
import { demoJournal } from "../lib/demo";
import { useHousehold, useMembers, useSyncStatus, useTable } from "../lib/hooks";
import { useSession } from "../lib/session";
import { supabase } from "../lib/supabase";
import { inboxOf } from "./Inbox";

export function More() {
  const { me, isAdult } = useSession();
  const { badge } = inboxOf(useTable("events"), useTable("notifications"), me);
  const links: { to: string; icon: JSX.Element; label: string; count?: number }[] = [
    { to: "/inbox", icon: <InboxIcon />, label: "Boîte de réception", count: badge },
    { to: "/birthdays", icon: <Cake />, label: "Anniversaires de l'année" },
    { to: "/films", icon: <Clapperboard />, label: "Films et séries" },
    { to: "/lieux", icon: <Luggage />, label: "Carnets de séjour" },
    ...(isAdult ? [{ to: "/leaving", icon: <House />, label: "Je rentre" }, { to: "/trajets", icon: <Bike />, label: "Mes trajets" }, { to: "/gifts", icon: <Gift />, label: "Cadeaux" }, { to: "/risques", icon: <ShieldCheck />, label: "Risques" }, { to: "/immeuble", icon: <Building2 />, label: "Immeuble" }] : []), { to: "/journal", icon: <History />, label: "Journal et statistiques" },
    ...(isAdult ? [{ to: "/acces", icon: <KeyRound />, label: "Journal des accès" }] : []),
    { to: "/kiosk", icon: <MonitorSmartphone />, label: "Vue kiosque" }, { to: "/settings", icon: <Settings />, label: "Réglages" },
  ];
  return (
    <div className="page">
      <div className="top"><h1>{me ? me.name : "Plus"}</h1><SyncPill /></div>
      <div className="card flush list more-list">{links.map((l) => <Link key={l.to} to={l.to} style={{ textDecoration: "none", color: "inherit" }}><span className="muted row">{l.icon}</span><span className="grow">{l.label}</span>{!!l.count && <span className="tag warn">{l.count}</span>}<ChevronRight size={18} className="muted" /></Link>)}</div>
    </div>
  );
}

// One icon per part of the app, drawn before each line of the journal
const MODULE_ICON: Record<ModuleKey, JSX.Element> = {
  courses: <ShoppingCart />, taches: <ListChecks />, repas: <Utensils />, agenda: <CalendarDays />, rentre: <House />, absences: <Plane />,
  dates: <Cake />, films: <Clapperboard />, risques: <ShieldCheck />, famille: <Users />,
};
type Top = { item: string; list: string; n: number; last: string };

// Who did what, in words, by day, each line saying which part of the app it belongs to and where it was done from.
// Read from the server (it is not kept on the device): needs network. The demo shows a few made-up lines.
export function Journal() {
  const { tz } = useHousehold(), members = useMembers(), status = useSyncStatus(), { isAdult } = useSession();
  const risks = useTable("risks"), mitigations = useTable("risk_mitigations"), lists = useTable("shopping_lists"), dishes = useTable("dishes"), events = useTable("events"), effects = useTable("risk_mitigation_effects"), links = useTable("risk_links");
  const watch = useTable("watch_items"), seasons = useTable("watch_seasons");
  const [domain, setDomain] = useState<"all" | ModuleKey>("all");
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [top, setTop] = useState<Top[]>([]);
  useEffect(() => {
    if (status.demo) { setRows(demoJournal().filter((r) => domain === "all" || MODULES[domain].tables.includes(r.entity_type))); return; }
    let stop = false;
    setRows(null);
    (async () => {
      let q = supabase.from("activity_log").select("id, at, actor_id, via, action, entity_type, entity_id, label, data").order("at", { ascending: false }).limit(200);
      if (domain !== "all") q = q.in("entity_type", MODULES[domain].tables);
      else q = q.not("entity_type", "in", `(${BOOK_ENTITY_TYPES.join(",")})`); // the books have their own history (Immeuble › Historique)
      const { data } = await q;
      if (!stop) setRows((data as LogRow[]) || []);
      if (domain === "courses") {
        const since = new Date(Date.now() - 90 * 864e5).toISOString();
        const { data: p } = await supabase.from("purchases").select("item, list, at").gte("at", since).order("at", { ascending: false }).limit(2000);
        const by = new Map<string, Top>();
        for (const r of (p as { item: string; list: string; at: string }[]) || []) { const k = `${r.list}|${r.item}`; const t = by.get(k) || { item: r.item, list: r.list, n: 0, last: r.at }; t.n++; by.set(k, t); }
        if (!stop) setTop([...by.values()].sort((a, b) => b.n - a.n).slice(0, 12));
      }
    })();
    return () => { stop = true; };
  }, [domain, status.demo, status.lastSync]);
  const lk = useMemo<Lookup>(() => {
    const byId = <T extends { id: string }>(xs: T[]) => new Map<string, T>(xs.map((x) => [x.id, x]));
    const r = byId(risks), m = byId(mitigations), l = byId(lists), dsh = byId(dishes), ev = byId(events), fx = byId(effects), ln = byId(links);
    const w = byId(watch), ss = byId(seasons);
    return { tz, member: (id) => members.byId.get(id)?.name, risk: (id) => r.get(id), mitigation: (id) => m.get(id),
      list: (id) => l.get(id)?.name, dish: (id) => dsh.get(id)?.name, event: (id) => ev.get(id)?.title, effect: (id) => fx.get(id), link: (id) => ln.get(id),
      season: (id) => { const s = ss.get(id); return s ? { number: s.number, item: w.get(s.item_id)?.title ?? "?" } : undefined; } };
  }, [tz, members, risks, mitigations, lists, dishes, events, effects, links, watch, seasons]);
  const days = useMemo(() => {
    const out: { day: string; lines: (Line & { id: number; at: string })[] }[] = [];
    for (const r of rows ?? []) {
      const l = describe(r, lk); if (!l) continue;
      const day = dayOf(r.at, tz);
      if (out.at(-1)?.day !== day) out.push({ day, lines: [] });
      out.at(-1)!.lines.push({ ...l, id: r.id, at: r.at });
    }
    return out;
  }, [rows, lk, tz]);
  const today = dayOf(new Date().toISOString(), tz);
  const filters = (Object.keys(MODULES) as ModuleKey[]).filter((k) => isAdult || (k !== "risques" && k !== "rentre"));
  return (
    <div className="page">
      <div className="top"><h1>Journal</h1><SyncPill /></div>
      <div className="chips journal-filters" role="group" aria-label="Partie de l'app">
        {(["all", ...filters] as const).map((k) => (
          <button key={k} type="button" className={`chip small ${domain === k ? "on" : ""}`} aria-pressed={domain === k} onClick={() => setDomain(k)}>
            {k === "all" ? "Tout" : MODULES[k].short ?? MODULES[k].label}</button>))}
      </div>
      {domain === "courses" && top.length > 0 && (
        <div className="card"><span className="label">Les plus achetés (90 jours)</span>
          <div className="chips">{top.map((t) => <span key={t.list + t.item} className="chip small">{t.item} · {t.n}×</span>)}</div></div>
      )}
      {rows === null && <div className="card muted">Chargement…</div>}
      {days.map((g) => (
        <section key={g.day} className="col" style={{ gap: 6, alignItems: "stretch" }}>
          <span className="label journal-day">{cap(relDay(today, g.day))}</span>
          <div className="card flush list journal">
            {g.lines.map((l) => (
              <div key={l.id} className="journal-line">
                <span className="journal-icon" title={MODULES[l.module].label}>{MODULE_ICON[l.module]}</span>
                <span className="grow col" style={{ gap: 2, alignItems: "stretch" }}>
                  <span><b>{l.who}</b> {l.text}</span>
                  {l.detail && <span className="small muted">{l.detail}</span>}
                  <span className="tiny muted">{MODULES[l.module].label} · {fmtTime(l.at, tz)} · {l.via}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {rows?.length === 0 && <div className="card"><Empty>{status.online || status.demo ? "Rien pour le moment." : "Le journal a besoin du réseau."}</Empty></div>}
    </div>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
