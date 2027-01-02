// A list row that is swiped: right, it is settled (done, bought, seen), at once and with « Annuler »; left, "not now",
// which opens a choice and never acts alone. Tapping opens the row's sheet, so that nothing is ticked by brushing it.
// With a mouse a box is precise: it stays (styles.css, « Swiped rows »). Under a finger the same button is hidden from
// the eye but not from a screen reader.
//
// The face follows the finger straight in the DOM, as in lib/swipe.ts: nothing renders while it moves.
import { Check, Hand, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { learn, takeShow, useLearnt, type GestureScreen } from "../lib/gestures";

const EDGE = 24;        // px: the phone's own back gesture starts there (Android, both sides; iOS)
const DECIDE = 10;      // px before choosing between a swipe and a scroll
const SIDEWAYS = 1.5;   // how much more sideways than vertical a swipe must be
const REACH = 0.35;     // of the row's width: from there, letting go counts
const REACH_MAX = 170;  // px, for a wide row
const FLICK = 0.6;      // px/ms: a quick flick counts from half the distance
const REGRET = 0.25;    // px/ms the other way at the end: a change of mind

export type Side = { label: string; icon: LucideIcon; run: () => void };
type Props = { screen: GestureScreen; name: string; right?: Side; left?: Side; done?: boolean; round?: boolean;
  stays?: boolean; // the row keeps its place once swiped (all the items, at home)
  lead?: ReactNode; onTap?: () => void; after?: ReactNode; className?: string; children: ReactNode };

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SPRING = "cubic-bezier(.2,.9,.3,1)";

export function SwipeRow({ screen, name, right, left, done, round, stays, lead, onTap, after, className, children }: Props) {
  const root = useRef<HTMLDivElement>(null), face = useRef<HTMLDivElement>(null);
  const now = useRef({ right, left, stays, screen }); now.current = { right, left, stays, screen };
  const swipedAt = useRef(0), pending = useRef<(() => void) | null>(null);

  // Gone from the list while it was sliding away: what was asked is still done
  useEffect(() => () => { const run = pending.current; pending.current = null; run?.(); }, []);

  useEffect(() => {
    const el = root.current!, f = face.current!;
    let g: { id: number; x: number; y: number; w: number; dx: number; on: boolean; armed: boolean; pts: { x: number; t: number }[] } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clean = () => { el.removeAttribute("data-dir"); el.removeAttribute("data-armed"); f.style.transition = ""; f.style.transform = ""; };
    const settle = () => {
      if (calm()) return clean();
      f.style.transition = `transform .26s ${SPRING}`; f.style.transform = "translateX(0)";
      clearTimeout(timer); timer = setTimeout(clean, 270);
    };

    const leave = async (side: Side) => {
      pending.current = side.run;
      if (!calm()) {
        const slide = f.animate({ transform: [f.style.transform || "none", "translateX(100%)"] }, { duration: 170, easing: "ease-out", fill: "forwards" });
        await slide.finished.catch(() => {});
        el.style.minHeight = "0";
        const fold = el.animate({ height: [`${el.offsetHeight}px`, "0px"] }, { duration: 170, easing: "ease-in-out", fill: "forwards" });
        await fold.finished.catch(() => {});
        // The list is redrawn first; if the row is still in it (done, lower down), it opens again there
        const run = pending.current; pending.current = null; run?.();
        requestAnimationFrame(() => { slide.cancel(); fold.cancel(); el.style.minHeight = ""; clean(); });
      } else { pending.current = null; side.run(); clean(); }
    };

    const down = (e: PointerEvent) => {
      if (g || pending.current || e.button !== 0 || !e.isPrimary || (e.target as Element).closest("[data-act], a")) return;
      if (e.pointerType === "touch" && (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE)) return;
      const { right: r, left: l } = now.current;
      if (!r && !l) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, w: el.clientWidth, dx: 0, on: false, armed: false, pts: [{ x: e.clientX, t: e.timeStamp }] };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
    };
    const stop = () => { g = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); };
    const reach = () => Math.min(g!.w * REACH, REACH_MAX);
    const sideOf = (dx: number) => (dx > 0 ? now.current.right : now.current.left);
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      let dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.on) {
        if (Math.abs(dy) > DECIDE && Math.abs(dx) <= Math.abs(dy) * SIDEWAYS) return stop();
        if (Math.abs(dx) < DECIDE || Math.abs(dx) <= Math.abs(dy) * SIDEWAYS) return;
        g.on = true; g.x += Math.sign(dx) * DECIDE; dx = e.clientX - g.x;
        clearTimeout(timer); f.style.transition = "none";
      }
      const side = sideOf(dx), limit = reach();
      // Nothing on that side: the row resists. To the left it only opens a choice: no need to go further than that
      const shown = !side ? Math.sign(dx) * Math.min(Math.abs(dx) * 0.15, 22) : dx < -limit ? -limit + (dx + limit) * 0.35 : dx;
      g.dx = dx;
      if (side) el.dataset.dir = dx > 0 ? "right" : "left"; else el.removeAttribute("data-dir");
      f.style.transform = `translateX(${shown}px)`;
      const armed = !!side && Math.abs(dx) >= limit;
      if (armed !== g.armed) { g.armed = armed; el.toggleAttribute("data-armed", armed); if (armed) navigator.vibrate?.(12); }
      g.pts.push({ x: e.clientX, t: e.timeStamp });
      while (g.pts.length > 2 && e.timeStamp - g.pts[0].t > 90) g.pts.shift();
    };
    const end = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const k = g, limit = reach(); stop();
      if (!k.on) return;
      swipedAt.current = Date.now();
      const a = k.pts[0], b = k.pts[k.pts.length - 1], way = Math.sign(k.dx), side = sideOf(k.dx);
      const speed = b.t > a.t && e.timeStamp - b.t < 80 ? ((b.x - a.x) / (b.t - a.t)) * way : 0; // positive: the way it went
      const counts = k.armed || (speed > FLICK && Math.abs(k.dx) > limit / 2);
      if (e.type === "pointercancel" || !side || !counts || speed < -REGRET) return settle();
      if (!k.armed) navigator.vibrate?.(12);
      el.setAttribute("data-armed", "");
      if (way < 0) { settle(); return side.run(); }
      learn(now.current.screen);
      if (now.current.stays) { settle(); return side.run(); }
      void leave(side);
    };
    // Without this, Chrome takes a quick swipe for a fling and swallows the next tap (on « Annuler »)
    const touch = (e: TouchEvent) => { if (g?.on && e.cancelable) e.preventDefault(); };
    el.addEventListener("pointerdown", down); el.addEventListener("touchmove", touch, { passive: false });
    return () => { stop(); clearTimeout(timer); el.removeEventListener("pointerdown", down); el.removeEventListener("touchmove", touch); };
  }, []);

  const Right = right?.icon, Left = left?.icon;
  return (
    <div ref={root} className={`swipe ${done ? "done" : ""} ${className ?? ""}`} data-swipe={right && !done ? "" : undefined}
      onClickCapture={(e) => { if (Date.now() - swipedAt.current < 350) { e.preventDefault(); e.stopPropagation(); } }}>
      {right && Right && <div className="under right" aria-hidden><Right />{right.label}</div>}
      {left && Left && <div className="under left" aria-hidden>{left.label}<Left /></div>}
      <div ref={face} className="face">
        {right && <button type="button" data-act className={`box ${round ? "round" : ""}`} onClick={right.run} aria-label={`${right.label} : ${name}`}><span className={`check ${done ? "on" : ""} ${round ? "round" : ""}`}><Check /></span></button>}
        {lead}
        {onTap ? <button type="button" className="main" onClick={onTap}>{children}</button> : <div className="main">{children}</div>}
        {left && Left && <button type="button" data-act className="later" onClick={left.run} aria-label={`${left.label} : ${name}`} title={left.label}><Left /></button>}
        {after}
      </div>
    </div>
  );
}

// Explains the gesture at the top of a list, until it has been made there once. The first times, the first row of the
// page slides a little and comes back, right then left. Nothing with a mouse: the box speaks for itself.
export function SwipeHint({ screen, children }: { screen: GestureScreen; children: ReactNode }) {
  const learnt = useLearnt(screen), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = ref.current?.closest<HTMLElement>(".page");
    if (learnt || !page || calm() || matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let row: HTMLElement | null = null, move: Animation | null = null, off = false;
    const stop = () => { off = true; clearTimeout(timer); move?.cancel(); if (row && !row.hasAttribute("data-armed")) row.removeAttribute("data-dir"); row = null; };
    const timer = setTimeout(async () => {
      row = page.querySelector<HTMLElement>("[data-swipe]");
      const box = row?.getBoundingClientRect();
      if (!row || !box || box.bottom > window.innerHeight || document.querySelector(".backdrop") || !takeShow(screen)) return;
      const face = row.querySelector<HTMLElement>(".face")!;
      for (const way of row.querySelector(".under.left") ? [1, -1] : [1]) {
        if (off) return;
        row.dataset.dir = way > 0 ? "right" : "left";
        const to = `translateX(${way * 84}px)`;
        move = face.animate([{ transform: "none", easing: "cubic-bezier(.3,.7,.3,1)" }, { transform: to, offset: 0.35 }, { transform: to, offset: 0.6, easing: "cubic-bezier(.4,0,.2,1)" }, { transform: "none" }], { duration: 1300 });
        try { await move.finished; } catch { return; }
      }
      stop();
    }, 800);
    page.addEventListener("pointerdown", stop, true);
    return () => { page.removeEventListener("pointerdown", stop, true); stop(); };
  }, [screen, learnt]);
  if (learnt) return null;
  return <div ref={ref} className="swipe-hint"><Hand /><span>{children}</span></div>;
}

// The same action in the row's sheet, for who taps rather than swipes, with the tip while the gesture is not known
export function SheetAction({ screen, side, onDone }: { screen: GestureScreen; side: Side; onDone: () => void }) {
  const learnt = useLearnt(screen), Icon = side.icon;
  return <>
    <button type="button" className="btn primary sheet-action" onClick={() => { onDone(); side.run(); }}><Icon />{side.label}</button>
    {!learnt && <div className="swipe-hint"><Hand /><span>Plus rapide : glisse la ligne vers la droite.</span></div>}
  </>;
}
