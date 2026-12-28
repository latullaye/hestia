import { describe, expect, it } from "vitest";
import { giftHref, splitGiftTitle } from "../supabase/functions/_shared/gift-link.ts";

describe("a gift's link", () => {
  it("takes a pasted address out of the name", () => {
    expect(splitGiftTitle("Lampe https://shop.example.com/lampe/?a=1#x")).toEqual({ title: "Lampe", url: "https://shop.example.com/lampe/?a=1#x" });
    expect(splitGiftTitle("Lampe (https://example.com/l), en bleu")).toEqual({ title: "Lampe, en bleu", url: "https://example.com/l" });
    expect(splitGiftTitle("www.example.com/x - Vase")).toEqual({ title: "Vase", url: "https://www.example.com/x" });
    expect(splitGiftTitle("https://www.example.com/p?id=1")).toEqual({ title: "example.com", url: "https://www.example.com/p?id=1" });
    expect(splitGiftTitle(" Livre, 2 tomes ")).toEqual({ title: "Livre, 2 tomes", url: null });
  });
  it("keeps a closing bracket that belongs to the address", () => {
    expect(splitGiftTitle("Livre https://example.com/Dune_(film)")).toEqual({ title: "Livre", url: "https://example.com/Dune_(film)" });
    expect(splitGiftTitle("Livre (https://example.com/Dune_(film)), relié")).toEqual({ title: "Livre, relié", url: "https://example.com/Dune_(film)" });
    expect(splitGiftTitle("Livre https://example.com/p?ids[].").url).toBe("https://example.com/p?ids[]");
    expect(splitGiftTitle("Lampe [https://example.com/l].").url).toBe("https://example.com/l");
  });
  it("never replaces a link already known", () => {
    expect(splitGiftTitle("Lampe https://example.com/a", "https://example.com/b")).toEqual({ title: "Lampe https://example.com/a", url: "https://example.com/b" });
    expect(splitGiftTitle("Lampe https://example.com/a", "https://example.com/a")).toEqual({ title: "Lampe", url: "https://example.com/a" });
    expect(splitGiftTitle("Lampe", "")).toEqual({ title: "Lampe", url: null });
  });
  it("opens web pages only", () => {
    expect(giftHref("example.com/a")).toBe("https://example.com/a");
    for (const bad of ["javascript:alert(1)", "à voir", "", null]) expect(giftHref(bad)).toBeNull();
  });
});
