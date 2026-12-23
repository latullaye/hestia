// Where the pages of a document go in the reader (components/DocumentReader.tsx): one under the other, as wide as the
// frame, enlarged around a point. Only arithmetic here (tests/pdf-layout.test.ts); a page's size is in points (1/72 in).
export type Size = { width: number; height: number };
export type Placed = { top: number; left: number; width: number; height: number };
export type Layout = { scale: number; width: number; height: number; pages: Placed[] };
export type Anchor = { page: number; x: number; y: number; fx: number; fy: number }; // the point of a page (points) under a point of the frame (px)

export const MARGIN = 12, GAP = 12;
export const MIN_ZOOM = 0.5, MAX_ZOOM = 5;
const WIDEST = 1.7; // px per point at zoom 1: on a big screen a page does not grow past a comfortable width
const MAX_PIXELS = 12e6; // a phone refuses a larger drawing (iPhone: 16.7 million)

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];
export const zoomStep = (z: number, dir: 1 | -1) =>
  (dir > 0 ? STEPS.find((s) => s > z + 0.01) : [...STEPS].reverse().find((s) => s < z - 0.01)) ?? clampZoom(z);

export function layoutPages(sizes: Size[], frameWidth: number, zoom: number): Layout {
  const widest = Math.max(1, ...sizes.map((s) => s.width));
  const scale = Math.min(Math.max(1, frameWidth - 2 * MARGIN) / widest, WIDEST) * zoom;
  const width = Math.max(frameWidth, widest * scale + 2 * MARGIN);
  let top = MARGIN;
  const pages = sizes.map((s) => {
    const p = { top, left: (width - s.width * scale) / 2, width: s.width * scale, height: s.height * scale };
    top += p.height + GAP;
    return p;
  });
  return { scale, width, height: top - GAP + MARGIN, pages };
}

// The page at a height (its index); between two pages, the one above
export function pageAt(l: Layout, y: number): number {
  let at = 0;
  for (let i = 1; i < l.pages.length && l.pages[i].top <= y; i++) at = i;
  return at;
}
// The pages to draw: those in sight, and one frame above and below
export function pagesNear(l: Layout, scrollTop: number, frameHeight: number): [number, number] {
  return [pageAt(l, scrollTop - frameHeight), pageAt(l, scrollTop + 2 * frameHeight)];
}
// Enlarging, or a frame that changes size, keeps the same point of the same page at the same place
export function anchorAt(l: Layout, scrollLeft: number, scrollTop: number, fx: number, fy: number): Anchor {
  const page = pageAt(l, scrollTop + fy), p = l.pages[page];
  return { page, x: (scrollLeft + fx - p.left) / l.scale, y: (scrollTop + fy - p.top) / l.scale, fx, fy };
}
export function scrollFor(l: Layout, a: Anchor): { left: number; top: number } {
  const p = l.pages[Math.min(a.page, l.pages.length - 1)];
  return { left: Math.max(0, p.left + a.x * l.scale - a.fx), top: Math.max(0, p.top + a.y * l.scale - a.fy) };
}
// Pixels per point of a page's drawing: as sharp as the screen, within what a phone can hold
export const drawingScale = (s: Size, scale: number, density: number) => Math.min(scale * density, Math.sqrt(MAX_PIXELS / (s.width * s.height)));

// What the reader can show, from the file's type, else from its name (a file may arrive without a type)
export function readable(mime: string, name: string): "pdf" | "image" | null {
  if (mime === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (mime.startsWith("image/") || /\.(jpe?g|png|webp|gif|avif|heic)$/i.test(name)) return "image";
  return null;
}
