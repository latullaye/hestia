// On a computer, the navigation is a column on the left, as in a desktop app: the daily screens, then everything
// "Plus" holds on a phone, open at once; the risk screens show under "Risques" when one is in them. The tab bar at the
// bottom is the phone's.
import { Bike, Building2, Cake, CalendarDays, Clapperboard, CookingPot, Gift, History, House, Inbox as InboxIcon, KeyRound, ListChecks, Luggage, MonitorSmartphone, Settings, ShieldCheck, ShoppingCart } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { RISK_TABS } from "../lib/risks";
import { BOOKS_GROUPS } from "../lib/books-nav";
import { useSession } from "../lib/session";
import { Wordmark } from "./icons";
import { Avatar, SyncPill } from "./ui";

type Item = { to: string; icon: ReactNode; label: string; count?: number; end?: boolean };

export function Sidebar({ badge }: { badge: number }) {
  const { me, isAdult, isKiosk } = useSession(), { pathname } = useLocation();
  const main: Item[] = [
    isKiosk ? { to: "/kiosk", icon: <MonitorSmartphone />, label: "Kiosque" } : { to: "/", icon: <House />, label: "Aujourd'hui", end: true },
    { to: "/calendar", icon: <CalendarDays />, label: "Agenda" }, { to: "/meals", icon: <CookingPot />, label: "Repas" },
    { to: "/shopping", icon: <ShoppingCart />, label: "Courses" }, { to: "/chores", icon: <ListChecks />, label: "Tâches" },
  ];
  const more: Item[] = [
    { to: "/inbox", icon: <InboxIcon />, label: "Boîte de réception", count: badge },
    { to: "/birthdays", icon: <Cake />, label: "Anniversaires" },
    { to: "/films", icon: <Clapperboard />, label: "Films et séries" },
    { to: "/lieux", icon: <Luggage />, label: "Carnets de séjour" },
    ...(isAdult ? [{ to: "/leaving", icon: <House />, label: "Je rentre" }, { to: "/trajets", icon: <Bike />, label: "Mes trajets" }, { to: "/gifts", icon: <Gift />, label: "Cadeaux" }] : []),
  ];
  const tools: Item[] = [
    { to: "/journal", icon: <History />, label: "Journal" },
    ...(isAdult ? [{ to: "/acces", icon: <KeyRound />, label: "Journal des accès" }] : []),
    ...(isKiosk ? [] : [{ to: "/kiosk", icon: <MonitorSmartphone />, label: "Vue kiosque" }]),
    { to: "/settings", icon: <Settings />, label: "Réglages" },
  ];
  const link = (i: Item) => (
    <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? "active" : "")}>
      {i.icon}<span className="grow">{i.label}</span>{!!i.count && <span className="count">{i.count}</span>}
    </NavLink>
  );
  const inRisks = pathname.startsWith("/risques"), inBooks = pathname.startsWith("/immeuble");
  return (
    <aside className="sidebar" aria-label="Navigation">
      <div className="sidebar-logo"><Wordmark /></div>
      <nav>
        {main.map(link)}
        <span className="sidebar-label">Plus</span>
        {more.map(link)}
        {isAdult && (
          <>
            <NavLink to="/risques" className={inRisks ? "active" : ""}><ShieldCheck /><span className="grow">Risques</span></NavLink>
            {inRisks && <div className="sidebar-sub">{RISK_TABS.map((t) => <NavLink key={t.to} to={t.to} end className={({ isActive }) => (isActive ? "active" : "")}>{t.label}</NavLink>)}</div>}
            <NavLink to="/immeuble" className={inBooks ? "active" : ""}><Building2 /><span className="grow">Immeuble</span></NavLink>
            {inBooks && <div className="sidebar-sub">{BOOKS_GROUPS.map((g, i) => (
              <Fragment key={i}>
                {g.title && <span className="sidebar-sub-title">{g.title}</span>}
                {g.items.map((t) => <NavLink key={t.to} to={t.to} end className={() => (booksSection(pathname) === t.to ? "active" : "")}>{t.label}</NavLink>)}
              </Fragment>
            ))}</div>}
          </>
        )}
        <span className="sidebar-label">Outils</span>
        {tools.map(link)}
      </nav>
      <div className="sidebar-foot">{me && <Avatar member={me} size="sm" />}<span className="grow small">{me?.name}</span><SyncPill /></div>
    </aside>
  );
}

// The screen of the books an address belongs to (an entry belongs to the journal)
const booksSection = (pathname: string) => {
  const s = pathname.split("/")[2];
  return !s ? "/immeuble" : s === "ecriture" || s === "saisie" ? "/immeuble/journal" : s === "piece" ? "/immeuble/banque" : `/immeuble/${s}`;
};
