// The app's own reader: the pages of a document and nothing else, one under the other, the same on every device (never
// the browser's PDF viewer). It opens at a page, enlarges (buttons, Ctrl+wheel, two fingers) and fills the window. Only
// the pages near what is shown are drawn, so that a long document stays light on a phone.
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, X } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type PDFDocumentProxy, loadPdfjs, openPdf } from "../lib/pdf";
import { type Anchor, type Layout, type Size, anchorAt, clampZoom, drawingScale, layoutPages, pageAt, pagesNear, readable, scrollFor, zoomStep } from "../lib/pdf-layout";
import { Empty } from "./ui";

type Source = { sizes: Size[]; doc?: PDFDocumentProxy; image?: string };
export type ReaderHandle = { goTo: (page: number) => void };
type Props = {
  blob: Blob; name: string; title: string; page: number | null; full: boolean; onFull: (on: boolean) => void;
  onPage?: (page: number) => void; handle?: Ref<ReaderHandle>;
};

function useSource(blob: Blob, name: string): { source: Source | null; error: string | null } {
  const [state, setState] = useState<{ source: Source | null; error: string | null }>({ source: null, error: null });
  useEffect(() => {
    let live = true, close = () => {};
    const done = (source: Source | null, error: string | null) => { if (live) setState({ source, error }); else close(); };
    setState({ source: null, error: null });
    const kind = readable(blob.type, name);
    if (kind === "pdf") {
      openPdf(blob).then((p) => { close = p.close; done({ sizes: p.sizes, doc: p.doc }, null); }, (e: Error) => done(null, e.message));
    } else if (kind === "image") {
      const url = URL.createObjectURL(blob), img = new Image();
      close = () => URL.revokeObjectURL(url);
      // A picture is one page, as wide as a sheet of paper
      img.onload = () => done({ sizes: [{ width: 612, height: (612 * img.naturalHeight) / Math.max(1, img.naturalWidth) }], image: url }, null);
      img.onerror = () => done(null, "Cette image ne s'affiche pas sur cet appareil. Elle se télécharge quand même.");
      img.src = url;
    } else done(null, "Ce type de fichier ne s'affiche pas dans Hestia. Télécharge-le pour l'ouvrir.");
    return () => { live = false; close(); };
  }, [blob, name]);
  return state;
}

export function DocumentReader({ blob, name, title, page, full, onFull, onPage, handle }: Props) {
  const { source, error } = useSource(blob, name);
  const frame = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(0), [zoom, setZoom] = useState(1);
  const [near, setNear] = useState<[number, number]>([0, 0]), [current, setCurrent] = useState(page ?? 1);
  const layout = useMemo(() => (source && frameWidth ? layoutPages(source.sizes, frameWidth, zoom) : null), [source, frameWidth, zoom]);
  // What the listeners read: the layout on screen, the zoom asked for, the point to keep in place, the page asked for
  const shown = useRef<Layout | null>(null), wanted = useRef(1), anchor = useRef<Anchor | null>(null);
  const asked = useRef<{ page: number; top: number } | null>(null), first = useRef(page ?? 1), laidFor = useRef(0);

  const look = () => {
    const f = frame.current, l = shown.current;
    // The frame has just changed size (full screen) and the browser moved it: the pages are not laid out again yet, and the
    // place to keep is the one from before
    if (!f || !l || laidFor.current !== f.clientWidth) return;
    anchor.current = anchorAt(l, f.scrollLeft, f.scrollTop, f.clientWidth / 2, 0);
    const [from, to] = pagesNear(l, f.scrollTop, f.clientHeight);
    setNear((n) => (n[0] === from && n[1] === to ? n : [from, to]));
    // Several short pages can share the frame: the one asked for stays the current one until the document moves
    if (asked.current && Math.abs(asked.current.top - f.scrollTop) > 2) asked.current = null;
    setCurrent(asked.current?.page ?? pageAt(l, f.scrollTop + Math.min(120, f.clientHeight / 3)) + 1);
  };
  const goTo = (n: number) => {
    const f = frame.current, l = shown.current;
    if (!f || !l) { first.current = n; return; }
    const at = Math.min(Math.max(1, n), l.pages.length);
    f.scrollTop = at === 1 ? 0 : l.pages[at - 1].top - 6;
    asked.current = { page: at, top: f.scrollTop };
    look();
  };
  // Enlarge around a point of the frame (the pointer, the middle of two fingers), else around its middle
  const zoomTo = (z: number, fx?: number, fy?: number) => {
    const f = frame.current, l = shown.current, next = clampZoom(z);
    if (!f || !l || next === wanted.current) return;
    anchor.current = anchorAt(l, f.scrollLeft, f.scrollTop, fx ?? f.clientWidth / 2, fy ?? f.clientHeight / 2);
    asked.current = null;
    wanted.current = next;
    setZoom(next);
  };
  useImperativeHandle(handle, () => ({ goTo }));

  // Another document in the same place: afresh, at its page
  useLayoutEffect(() => { shown.current = null; anchor.current = null; asked.current = null; first.current = page ?? 1; wanted.current = 1; setZoom(1); }, [blob]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const f = frame.current;
    if (!layout || !f) return;
    const opening = !shown.current, refocus = laidFor.current !== frameWidth;
    shown.current = layout;
    laidFor.current = frameWidth;
    if (opening) { goTo(first.current); return; }
    if (refocus && asked.current) { goTo(asked.current.page); return; } // the page asked for, whatever the frame's size
    if (anchor.current) {
      const s = scrollFor(layout, { ...anchor.current, fx: refocus ? f.clientWidth / 2 : anchor.current.fx }); f.scrollLeft = s.left; f.scrollTop = s.top;
    }
    look();
  }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (page) goTo(page); }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onPage?.(current); }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const f = frame.current;
    if (!f) return;
    const size = new ResizeObserver(() => { setFrameWidth(f.clientWidth); look(); });
    size.observe(f);
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = f.getBoundingClientRect(), dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomTo(wanted.current * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.004), e.clientX - r.left, e.clientY - r.top);
    };
    // Two fingers: the app stops the browser's own zoom (main.tsx), so the reader does it itself, on its pages only
    let pinch: { distance: number; zoom: number } | null = null;
    const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => { pinch = e.touches.length === 2 ? { distance: Math.max(1, distance(e.touches)), zoom: wanted.current } : null; };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const r = f.getBoundingClientRect(), [a, b] = [e.touches[0], e.touches[1]];
      zoomTo((pinch.zoom * distance(e.touches)) / pinch.distance, (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top);
    };
    const end = () => { pinch = null; };
    f.addEventListener("wheel", wheel, { passive: false });
    f.addEventListener("touchstart", start, { passive: true });
    f.addEventListener("touchmove", move, { passive: false });
    f.addEventListener("touchend", end);
    f.addEventListener("touchcancel", end);
    return () => {
      size.disconnect();
      f.removeEventListener("wheel", wheel); f.removeEventListener("touchstart", start); f.removeEventListener("touchmove", move);
      f.removeEventListener("touchend", end); f.removeEventListener("touchcancel", end);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!full) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onFull(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [full]); // eslint-disable-line react-hooks/exhaustive-deps

  // A page is drawn again once the zoom has settled; meanwhile its drawing is stretched
  const scale = layout?.scale ?? 1, [drawn, setDrawn] = useState(scale);
  useEffect(() => { const t = setTimeout(() => setDrawn(scale), 160); return () => clearTimeout(t); }, [scale]);

  const count = source?.sizes.length ?? 0;
  return (
    <section className={`reader${full ? " full" : ""}`} aria-label={`Pièce : ${title}`}>
      <div className="reader-bar">
        {full && <b className="reader-title ellipsis">{title}</b>}
        {count > 1 && (
          <div className="row" style={{ gap: 2 }}>
            <button className="icon-btn plain" disabled={current <= 1} onClick={() => goTo(current - 1)} aria-label="Page précédente"><ChevronLeft /></button>
            <span className="small num reader-count" aria-label={`Page ${current} de ${count}`}>{current} / {count}</span>
            <button className="icon-btn plain" disabled={current >= count} onClick={() => goTo(current + 1)} aria-label="Page suivante"><ChevronRight /></button>
          </div>
        )}
        <div className="row right" style={{ gap: 2 }}>
          <button className="icon-btn plain" disabled={!layout || zoom <= 0.5} onClick={() => zoomTo(zoomStep(wanted.current, -1))} aria-label="Réduire"><Minus /></button>
          <button className="small num reader-zoom" disabled={!layout} onClick={() => zoomTo(1)} title="Ajuster à la largeur" aria-label={`Agrandissement ${Math.round(zoom * 100)} %, ajuster à la largeur`}>{Math.round(zoom * 100)} %</button>
          <button className="icon-btn plain" disabled={!layout || zoom >= 5} onClick={() => zoomTo(zoomStep(wanted.current, 1))} aria-label="Agrandir"><Plus /></button>
          <button className="icon-btn plain" onClick={() => onFull(!full)} aria-label={full ? "Fermer le plein écran" : "Plein écran"} title={full ? "Fermer le plein écran" : "Plein écran"}>{full ? <X /> : <Maximize2 />}</button>
        </div>
      </div>
      <div className="reader-frame" ref={frame} onScroll={look} tabIndex={0} role="region" aria-label="Pages">
        {error ? <Empty>{error}</Empty> : !layout || !source ? <p className="small muted reader-wait" role="status">Ouverture de la pièce…</p> : (
          <div style={{ position: "relative", width: layout.width, height: layout.height }}>
            {layout.pages.map((p, i) => i >= near[0] && i <= near[1] && (
              <div key={i} className="reader-page" style={{ top: p.top, left: p.left, width: p.width, height: p.height, ["--total-scale-factor" as string]: layout.scale }}>
                {source.image ? <img src={source.image} alt={title} draggable={false} /> : source.doc && <PdfPage doc={source.doc} n={i + 1} size={source.sizes[i]} scale={drawn} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// One page: its drawing, and over it its text, invisible, so that an amount can be selected and copied
function PdfPage({ doc, n, size, scale }: { doc: PDFDocumentProxy; n: number; size: Size; scale: number }) {
  const drawing = useRef<HTMLDivElement>(null), text = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, cancel = () => {};
    void (async () => {
      try {
        const page = await doc.getPage(n);
        if (!live) return;
        const viewport = page.getViewport({ scale: drawingScale(size, scale, window.devicePixelRatio || 1) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
        const task = page.render({ canvas, viewport });
        cancel = () => task.cancel();
        await task.promise;
        if (!live) return;
        drop(drawing.current);
        drawing.current?.replaceChildren(canvas); // the former drawing stays until the new one is ready: no flash
        setFailed(false);
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; cancel(); };
  }, [doc, n, scale, size]);
  useEffect(() => {
    const el = drawing.current;
    return () => drop(el);
  }, []);
  useEffect(() => {
    let live = true, cancel = () => {};
    const el = text.current!;
    void (async () => {
      try {
        const [lib, page] = await Promise.all([loadPdfjs(), doc.getPage(n)]);
        if (!live) return;
        const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: el, viewport: page.getViewport({ scale: 1 }) });
        cancel = () => layer.cancel();
        await layer.render();
      } catch { /* a scan has no text; the page still shows */ }
    })();
    return () => { live = false; cancel(); el.replaceChildren(); };
  }, [doc, n]);
  return (
    <>
      <div ref={drawing} className="reader-drawing" />
      <div ref={text} className="reader-text selectable" />
      {failed && <p className="small reader-wait">Cette page n'a pas pu être dessinée.</p>}
    </>
  );
}
// A drawing taken off the screen gives its memory back at once (iPhone counts it until then)
function drop(el: HTMLElement | null) {
  for (const c of el?.querySelectorAll("canvas") ?? []) { c.width = 0; c.height = 0; }
}
