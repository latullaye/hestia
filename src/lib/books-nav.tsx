// Getting around the building's books. Every detail has its own address (an account over a period, an entry, a bank
// line, a bill), so that every figure can be a link to what makes it up. On a computer, a link opens its detail in a new
// tab at the top of the screen, as in a browser, and the tabs stay open from one session to the next (on this device
// only); Ctrl+click or the middle button opens it in a window of its own. On a phone, a link simply goes there.
import { type MouseEvent, type ReactNode, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { useDesktop } from "./desktop";

// The screens of the books, by subject as in the former app: in the sidebar (computer), and in one list to choose from on a phone
export type BookLink = { to: string; label: string };
export const BOOKS_GROUPS: { title: string | null; items: BookLink[] }[] = [
  { title: null, items: [{ to: "/immeuble", label: "Tableau de bord" }] },
  { title: "Comptabilité", items: [{ to: "/immeuble/journal", label: "Journal" }, { to: "/immeuble/grand-livre", label: "Grand livre" },
    { to: "/immeuble/balance", label: "Balance" }, { to: "/immeuble/banque", label: "Banque" }, { to: "/immeuble/hypotheque", label: "Hypothèque" }] },
  { title: "Fournisseurs", items: [{ to: "/immeuble/factures", label: "Factures et fournisseurs" }] },
  { title: "Gestion locative", items: [{ to: "/immeuble/baux", label: "Logements et baux" }, { to: "/immeuble/travaux", label: "Travaux et DPA" },
    { to: "/immeuble/suivi-travaux", label: "Suivi des travaux" },
    { to: "/immeuble/tal", label: "TAL" }] },
  { title: "Rapports", items: [{ to: "/immeuble/rapports", label: "Rapports" }, { to: "/immeuble/historique", label: "Historique des modifications" }, { to: "/immeuble/configuration", label: "Configuration" }] },
];
export const BOOKS_TABS = BOOKS_GROUPS.flatMap((g) => g.items);

type Params = Record<string, string | number | null | undefined>;
const query = (o: Params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v != null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
// The addresses. An account is named by its code and a unit by its code: the address reads like what it shows.
export const booksPath = {
  ledger: (o: { compte: string; du?: string | null; au?: string | null; logement?: string | null; q?: string | null }) => `/immeuble/grand-livre${query(o)}`,
  year: (y: number) => ({ du: `${y}-01-01`, au: `${y}-12-31` }),
  entry: (id: string) => `/immeuble/ecriture/${id}`,
  unit: (code: string) => `/immeuble/baux${query({ logement: code })}`,
  bankLine: (id: string) => `/immeuble/banque${query({ ligne: id })}`,
  bill: (id: string) => `/immeuble/factures${query({ facture: id })}`,
  works: (o: { projet?: string | null; annee?: number | string | null } = {}) => `/immeuble/suivi-travaux${query(o)}`,
  // Every change to the books, over a period, or of one row (objet: its id)
  history: (o: { objet?: string | null; periode?: string | null } = {}) => `/immeuble/historique${query(o)}`,
  report: (annee: number) => `/immeuble/rapports${query({ annee })}`,
  balance: (o: { annee?: number; au?: string }) => `/immeuble/balance${query(o)}`,
  // The entry editor: a new entry, one changed (de), corrected in a closed period (corrige), copied (copie), or the
  // entry of a bank line, shared between several accounts (ligne). immeuble: whose books, when there are several
  document: (id: string, page?: number | null, full = false) => `/immeuble/piece/${id}${query({ page, plein: full ? 1 : null })}`, // full: the reader over the whole window
  edit: (o: { de?: string; corrige?: string; copie?: string; ligne?: string; immeuble?: string } = {}) => `/immeuble/saisie${query(o)}`,
};

// ---------- The tabs (computer) ----------
export type BookTab = { id: string; path: string };
type State = { tabs: BookTab[]; active: string | null };
const KEY = "hestia.books.tabs";
const listeners = new Set<() => void>();
let state: State = load();
function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "") as State;
    if (Array.isArray(s.tabs) && s.tabs.every((t) => typeof t.path === "string" && t.path.startsWith("/immeuble"))) return s;
  } catch { /* none yet, or unreadable: start afresh */ }
  return { tabs: [], active: null };
}
function set(next: State) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: tabs last the session */ }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const bookTabsState = () => state;
export const useBookTabs = () => useSyncExternalStore(subscribe, bookTabsState);
const newId = () => Math.random().toString(36).slice(2, 10);

export const bookTabs = {
  // The address shown changed (a link in the same tab, the sidebar, back and forward): the active tab follows it
  follow(path: string) {
    const active = state.tabs.find((t) => t.id === state.active);
    if (active?.path === path) return;
    if (!active) { const t = { id: newId(), path }; set({ tabs: [...state.tabs, t], active: t.id }); return; }
    set({ ...state, tabs: state.tabs.map((t) => (t.id === active.id ? { ...t, path } : t)) });
  },
  // A detail opened from a figure: the tab that already shows it, or a new one beside the active one
  open(path: string): string {
    const same = state.tabs.find((t) => t.path === path);
    if (same) { set({ ...state, active: same.id }); return path; }
    const t = { id: newId(), path }, at = state.tabs.findIndex((x) => x.id === state.active);
    const tabs = [...state.tabs];
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, t);
    set({ tabs, active: t.id });
    return path;
  },
  activate(id: string): string | null {
    const t = state.tabs.find((x) => x.id === id);
    if (t) set({ ...state, active: id });
    return t?.path ?? null;
  },
  // Closing the active tab shows its neighbour (the one on the right, else on the left); the last one never closes
  close(id: string): string | null {
    if (state.tabs.length <= 1) return null;
    const at = state.tabs.findIndex((t) => t.id === id), tabs = state.tabs.filter((t) => t.id !== id);
    if (state.active !== id) { set({ ...state, tabs }); return null; }
    const next = tabs[Math.min(at, tabs.length - 1)];
    set({ tabs, active: next.id });
    return next.path;
  },
};

// What a click on a figure does (Drill, and the drawing of the building, whose links are SVG)
export function useDrill() {
  const desk = useDesktop(), navigate = useNavigate();
  return (to: string) => (e: MouseEvent<Element>) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // the browser opens it apart
    e.preventDefault();
    e.stopPropagation();
    navigate(desk ? bookTabs.open(to) : to);
  };
}

// A figure that leads to its detail
export function Drill({ to, children, title, className }: { to: string; children: ReactNode; title?: string; className?: string }) {
  const click = useDrill()(to);
  return <a href={`#${to}`} className={`drill${className ? ` ${className}` : ""}`} title={title} onClick={click}>{children}</a>;
}
