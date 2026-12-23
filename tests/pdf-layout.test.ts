// The document reader's arithmetic: pages placed one under the other, the page in sight, a point kept while enlarging.
import { describe, expect, it } from "vitest";
import { GAP, MARGIN, anchorAt, clampZoom, drawingScale, layoutPages, pageAt, pagesNear, readable, scrollFor, zoomStep } from "../src/lib/pdf-layout";

const letter = { width: 612, height: 792 }, wide = { width: 792, height: 612 };

describe("the pages of a document", () => {
  it("fit the frame's width, one under the other, centred, without growing past a comfortable width", () => {
    const l = layoutPages([letter, wide], 390, 1);
    expect(l.scale).toBeCloseTo((390 - 2 * MARGIN) / 792); // the widest page fits
    expect(l.width).toBe(390);
    expect(l.pages[1].left).toBeCloseTo(MARGIN);
    expect(l.pages[0].left).toBeCloseTo((390 - 612 * l.scale) / 2);
    expect(l.pages[1].top).toBeCloseTo(MARGIN + 792 * l.scale + GAP);
    expect(l.height).toBeCloseTo(l.pages[1].top + l.pages[1].height + MARGIN);
    expect(layoutPages([letter], 2000, 1).scale).toBe(1.7);
    expect(layoutPages([letter], 390, 3).width).toBeCloseTo(3 * (390 - 2 * MARGIN) + 2 * MARGIN); // enlarged: it scrolls sideways
  });
  it("say which one is in sight and which ones to draw", () => {
    const l = layoutPages(Array(10).fill(letter), 636, 1); // scale 1: a page every 804 px
    expect(pageAt(l, 0)).toBe(0);
    expect(pageAt(l, l.pages[3].top)).toBe(3);
    expect(pageAt(l, l.pages[3].top - 1)).toBe(2);
    expect(pageAt(l, 1e9)).toBe(9);
    expect(pagesNear(l, l.pages[4].top, 600)).toEqual([3, 5]);
  });
  it("keep the point under the fingers in place while enlarging", () => {
    const sizes = [letter, letter, wide], a = layoutPages(sizes, 390, 1), b = layoutPages(sizes, 390, 2.5);
    const anchor = anchorAt(a, 0, 500, 120, 200), to = scrollFor(b, anchor), back = anchorAt(b, to.left, to.top, 120, 200);
    expect(back.page).toBe(anchor.page);
    expect(back.x).toBeCloseTo(anchor.x);
    expect(back.y).toBeCloseTo(anchor.y);
  });
  it("enlarge by steps, within bounds, and draw no more than a phone can hold", () => {
    expect([zoomStep(1, 1), zoomStep(1, -1), zoomStep(1.1, 1), zoomStep(1.1, -1), zoomStep(5, 1), zoomStep(0.5, -1)]).toEqual([1.25, 0.75, 1.25, 1, 5, 0.5]);
    expect([clampZoom(0.1), clampZoom(9)]).toEqual([0.5, 5]);
    expect(drawingScale(letter, 0.6, 3)).toBeCloseTo(1.8);
    const s = drawingScale(letter, 5, 3);
    expect(612 * s * 792 * s).toBeLessThanOrEqual(12e6 + 1);
  });
  it("are those of a PDF or a picture; another file is downloaded", () => {
    expect(readable("application/pdf", "x")).toBe("pdf");
    expect(readable("application/octet-stream", "Relevé.PDF")).toBe("pdf");
    expect(readable("image/jpeg", "photo")).toBe("image");
    expect(readable("", "avis.docx")).toBeNull();
  });
});
