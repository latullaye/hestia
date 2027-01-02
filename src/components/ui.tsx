// Small building blocks shared by every screen.
import { Check, ChevronRight, X } from "lucide-react";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useSyncStatus, type Members } from "../lib/hooks";
import type { Member } from "../lib/types";

// Sheets open one over another (a risk, then its glossary): Escape closes only the one on top
const openSheets: object[] = [];
export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const me = {}; openSheets.push(me);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && openSheets[openSheets.length - 1] === me) close.current(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); openSheets.splice(openSheets.indexOf(me), 1); };
  }, []);
  return (
    <div className="backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="sheet-head"><h2>{title}</h2><button className="icon-btn plain" onClick={onClose} aria-label="Fermer"><X /></button></div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Avatar({ member, size, title }: { member: Member | undefined | null; size?: "sm" | "lg"; title?: string }) {
  if (!member) return <span className={`avatar ghost ${size || ""}`} title={title}>?</span>;
  return <span className={`avatar ${size || ""}`} style={{ ["--c" as any]: member.color }} title={title ?? member.name}>{member.name[0]}</span>;
}
export function Avatars({ ids, members, size }: { ids: string[]; members: Members; size?: "sm" | "lg" }) {
  if (!ids.length) return null;
  return <span className="avatars">{ids.map((id) => <Avatar key={id} member={members.byId.get(id)} size={size} />)}</span>;
}

// Pick one or several people. "none": the label of the empty choice ("Toute la famille", "Qui veut")
export function MemberChips({ value, onChange, options, none, single }: { value: string[]; onChange: (ids: string[]) => void; options: Member[]; none?: string; single?: boolean }) {
  const toggle = (id: string) => onChange(single ? (value.includes(id) ? [] : [id]) : value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="chips">
      {none && <button type="button" className={`chip ${value.length ? "" : "on"}`} onClick={() => onChange([])}>{none}</button>}
      {options.map((m) => (
        <button type="button" key={m.id} className={`chip ${value.includes(m.id) ? "on" : ""}`} onClick={() => toggle(m.id)}>
          <Avatar member={m} size="sm" />{m.name}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  const track = useRef<HTMLDivElement>(null);
  // A row wider than the phone opens on its chosen button, not on its first ones
  useEffect(() => {
    const el = track.current, on = el?.querySelector<HTMLElement>("button.on");
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft += on.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - on.offsetWidth) / 2;
  }, [value]);
  return <div className="seg" ref={track}>{options.map((o) => <button type="button" key={o.value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}

// A field's name is tied to its control: a lone input, select or textarea gets a <label> (read aloud, a tap on the name
// focuses it); anything else (chips, several controls) is a named group, since a <label> would press its first button.
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const id = useId(), hintId = hint ? `${id}-hint` : undefined;
  const control = isValidElement<{ id?: string; "aria-describedby"?: string }>(children) && (["input", "select", "textarea"].includes(children.type as string) || (children.type as { fieldControl?: boolean }).fieldControl) ? children : null;
  if (control) return (
    <div className="field">
      <label className="label" htmlFor={control.props.id ?? id}>{label}</label>
      {cloneElement(control, { id: control.props.id ?? id, "aria-describedby": control.props["aria-describedby"] ?? hintId })}
      {hint && <span id={hintId} className="tiny muted">{hint}</span>}
    </div>
  );
  return <div className="field" role="group" aria-labelledby={id}><span id={id} className="label">{label}</span>{children}{hint && <span className="tiny muted">{hint}</span>}</div>;
}

export function CheckBox({ on, round }: { on: boolean; round?: boolean }) {
  return <span className={`check ${on ? "on" : ""} ${round ? "round" : ""}`}><Check /></span>;
}

export function SyncPill() {
  const s = useSyncStatus();
  if (s.demo) return <span className="sync-pill wait">Démo</span>;
  const cls = !s.online ? "off" : s.pending ? "wait" : s.syncing ? "sync" : "";
  const text = !s.online ? (s.pending ? `Hors ligne · ${s.pending} en attente` : "Hors ligne") : s.pending ? `${s.pending} en attente` : s.error ? "Erreur de synchro" : "À jour";
  return <span className={`sync-pill ${cls} ${s.error && s.online ? "off" : ""}`} title={s.error || ""}>{text}</span>;
}

// ---------- Toasts: toast("Ajouté") from anywhere; with actions (« Annuler »), it stays longer ----------
export type ToastAction = { label: string; run: () => void };
let show: (text: string, actions: ToastAction[]) => void = () => {};
export const toast = (text: string, actions: ToastAction[] = []) => show(text, actions);
export function Toaster() {
  const [now, setNow] = useState<{ text: string; actions: ToastAction[] } | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    show = (text, actions) => { setNow({ text, actions }); clearTimeout(t); t = setTimeout(() => setNow(null), actions.length ? 6000 : 2600); };
    return () => clearTimeout(t);
  }, []);
  if (!now) return null;
  return (
    <div className={`toast ${now.actions.length ? "with-actions" : ""}`} role="status"><span>{now.text}</span>
      {now.actions.map((a) => <button key={a.label} type="button" onClick={() => { setNow(null); a.run(); }}>{a.label}</button>)}</div>
  );
}

// What is done, folded at the end of a list
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight />{title}</button>
    {open && children}
  </>;
}

// ---------- Confirmation: `await confirmDialog({ title, changes })` from anywhere; true once confirmed ----------
// Each change says what it was and what it becomes, so that nothing is saved without being seen. Above any sheet;
// Escape answers « Annuler » without closing the sheet below (caught first, then stopped).
export type Change = { label: string; from?: string; to: string };
type Ask = { title: string; changes: Change[]; note?: string; ok: string; danger?: boolean; done: (ok: boolean) => void };
let ask: ((a: Ask) => void) | null = null;
export const confirmDialog = (a: { title: string; changes: Change[]; note?: string; ok?: string; danger?: boolean }) =>
  new Promise<boolean>((done) => (ask ? ask({ ok: "Enregistrer", ...a, done }) : done(window.confirm(a.title))));
export function Confirmer() {
  const [queue, setQueue] = useState<Ask[]>([]), okRef = useRef<HTMLButtonElement>(null), before = useRef<Element | null>(null);
  useEffect(() => { ask = (a) => setQueue((q) => [...q, a]); return () => { ask = null; }; }, []);
  const cur = queue[0];
  const answer = (ok: boolean) => {
    if (!cur) return;
    cur.done(ok); setQueue((q) => q.slice(1));
    const el = before.current as HTMLElement | null; before.current = null;
    if (el?.isConnected && queue.length === 1) el.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!cur) return;
    before.current ??= document.activeElement; okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); answer(false); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur) return null;
  return (
    <div className="backdrop confirm-backdrop" onClick={(e) => { if (e.target === e.currentTarget) answer(false); }}>
      <div className="confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{cur.title}</h2>
        <ul className="confirm-changes">
          {cur.changes.map((c, k) => (
            <li key={k}><span className="tiny muted">{c.label}</span>
              <span>{c.from != null && <><span className="muted">{c.from}</span><span className="confirm-arrow" aria-label="devient"> → </span></>}<b>{c.to}</b></span></li>
          ))}
        </ul>
        {cur.note && <p className="small muted">{cur.note}</p>}
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn grow" onClick={() => answer(false)}>Annuler</button>
          <button type="button" ref={okRef} className={`btn grow ${cur.danger ? "danger" : "primary"}`} onClick={() => answer(true)}>{cur.ok}</button>
        </div>
      </div>
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
