// A gift's link, shared by the screen and Claude's tools. People paste "Name https://shop…" on the line that adds an idea:
// the address goes to the link, not into the name, or it could not be opened and would follow the gift everywhere.
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"]+/i;

// The address to open: http(s) only (never "javascript:"), "www.shop.ca" completed. Null when it is not one.
export function giftHref(url: string | null | undefined): string | null {
  const s = url?.trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.href : null;
  } catch { return null; }
}

// What follows an address in a sentence is not part of it, except a bracket it opened itself ("…/Dune_(film)")
function trimEnd(address: string): string {
  let s = address;
  for (;;) {
    const last = s.at(-1) ?? "", opening = last === ")" ? "(" : last === "]" ? "[" : null;
    if (opening ? s.split(last).length <= s.split(opening).length : !/[,.;:!?]/.test(last)) return s;
    s = s.slice(0, -1);
  }
}

// Takes the address out of a name. A link already known is never replaced: a different address then stays in the name.
export function splitGiftTitle(title: string, url: string | null = null): { title: string; url: string | null } {
  const text = title.trim(), known = url?.trim() || null;
  const found = trimEnd(text.match(ADDRESS)?.[0] ?? ""), href = giftHref(found);
  if (!found || !href || (known && giftHref(known) !== href)) return { title: text, url: known };
  const rest = text.replace(found, " ").replace(/\(\s*\)|\[\s*\]/g, " ").replace(/\s+/g, " ").replace(/ (?=[,.;])/g, "").replace(/^[\s:,;|–-]+|[\s:,;|–-]+$/g, "");
  // An address alone: the shop's name stands in until someone names the gift
  return { title: rest || new URL(href).hostname.replace(/^www\./, ""), url: known ?? href };
}
