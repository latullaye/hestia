// The wheel of the risks: families inside, their sub-categories around, one sector per risk outside, coloured by the zone
// of its score in the view chosen. « Taille » : each risk the same width, or a width in proportion to its points, its share
// of the CVaR 95 or its expected loss, so that a family takes the room of what it weighs. A risk or an empty sub-category
// keeps a sliver (0.6 % of the wheel) to stay visible and clickable. Drawn in SVG at the size of its box, no library.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Scored, ZONE_LABEL, riskCode } from "@shared/risks.ts";
import { type RiskModel, type WheelMeasure, ZoneBadge, familyLabel, setRiskPrefs, subLabel } from "../lib/risks";
import { money } from "@shared/risk-var.ts";
import { Segmented } from "../components/ui";
import { GlossaryButton, useRiskDollars } from "../components/RiskDollars";
import { useSubsetDollars } from "../lib/risk-dollars";
import type { RiskFamily, RiskSubcategory } from "../lib/types";

type Seg = { kind: "family" | "sub" | "risk"; id: string; a0: number; a1: number; label: string; s?: Scored; family: RiskFamily; sub?: RiskSubcategory };
const TAU = Math.PI * 2;
const polar = (r: number, a: number) => [r * Math.sin(a), -r * Math.cos(a)];
function arc(r0: number, r1: number, a0: number, a1: number) {
  const big = a1 - a0 > Math.PI ? 1 : 0, [x0, y0] = polar(r1, a0), [x1, y1] = polar(r1, a1), [x2, y2] = polar(r0, a1), [x3, y3] = polar(r0, a0);
  return `M${x0},${y0} A${r1},${r1} 0 ${big} 1 ${x1},${y1} L${x2},${y2} A${r0},${r0} 0 ${big} 0 ${x3},${y3} Z`;
}

export function RiskWheel({ m, onOpen }: { m: RiskModel; onOpen: (code: number) => void }) {
  const box = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  const [w, setW] = useState(0), [sel, setSel] = useState<{ kind: "family" | "sub"; id: string } | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const size = Math.min(w, 640), R = size / 2 - 2;
  const r = { c: R * 0.26, f: R * 0.55, s: R * 0.77, o: R };

  const { report, model } = useRiskDollars(m), view = m.prefs.view, sizing = m.prefs.size;
  // What one risk weighs, in the measure chosen for the size and for the panel
  const valueOf = useMemo(() => {
    const shares = new Map((report?.views[view].shares ?? []).map((x) => [x.id, x.value])), els = new Map((report?.views[view].levels ?? []).map((l) => [l.id, l.el]));
    return (by: "egal" | WheelMeasure, id: string) => (by === "egal" ? 1 : by === "points" ? m.byId.get(id)?.score ?? 0 : by === "cvar" ? shares.get(id) ?? 0 : els.get(id) ?? 0);
  }, [report, view, m.byId]);
  const segs = useMemo(() => {
    const per = m.families.map((f) => ({ f, subs: m.subcategories.filter((s) => s.family_id === f.id).map((s) => ({ s, risks: m.active.filter((x) => x.subcategory_id === s.id).sort((a, b) => a.code - b.code) })) }));
    // Before the first computation of the dollars, the same width for everyone
    const by = sizing !== "egal" && sizing !== "points" && !report ? "egal" : sizing;
    const raw = new Map(m.active.map((x) => [x.id, valueOf(by, x.id)]));
    const floor = Math.max(1e-9, [...raw.values()].reduce((t, v) => t + v, 0) * (by === "egal" ? 0.6 / Math.max(1, raw.size) : 0.006));
    const wr = (id: string) => Math.max(raw.get(id) ?? 0, floor);
    const ws = (risks: { id: string }[]) => (risks.length ? risks.reduce((t, x) => t + wr(x.id), 0) : floor);
    const sum = per.reduce((t, x) => t + x.subs.reduce((u, y) => u + ws(y.risks), 0), 0) || 1;
    const out: Seg[] = [];
    let a = 0;
    for (const { f, subs } of per) {
      const fa = a;
      for (const { s, risks } of subs) {
        const sa = a;
        let b = a;
        for (const x of risks) { const step = (wr(x.id) / sum) * TAU; out.push({ kind: "risk", id: x.id, a0: b, a1: b + step, label: String(x.code), s: m.byId.get(x.id), family: f, sub: s }); b += step; }
        a = sa + (ws(risks) / sum) * TAU;
        out.push({ kind: "sub", id: s.id, a0: sa, a1: a, label: subLabel(s), family: f, sub: s });
      }
      if (a > fa) out.push({ kind: "family", id: f.id, a0: fa, a1: a, label: familyLabel(f), family: f });
    }
    return out;
  }, [m, sizing, report, valueOf]);
  // A family or sub-category in the measure of the size (the panel says what the room means)
  const by: WheelMeasure = sizing === "egal" ? "points" : sizing;
  const totalAll = m.active.reduce((t, x) => t + valueOf(by, x.id), 0) || 1;
  const sumOf = (ids: string[]) => ids.reduce((t, id) => t + valueOf(by, id), 0);
  const fmt = (v: number) => (by === "points" ? `${Math.round(v)} pts` : money(v));
  const weigh = (ids: string[]) => { const v = sumOf(ids); return `${fmt(v)} · ${Math.round((v / totalAll) * 100)} %`; };

  const famIds = (fid: string) => m.active.filter((x) => m.familyOf(x)?.id === fid).map((x) => x.id);

  const inSel = (g: Seg) => !sel || (sel.kind === "family" ? g.family.id === sel.id : g.sub?.id === sel.id || (g.kind === "family" && g.family.id === m.subById.get(sel.id)?.family_id));
  const selRisks = m.scored.filter((s) => { const x = m.riskById.get(s.id)!; if (!sel) return true; return sel.kind === "family" ? m.familyOf(x)?.id === sel.id : x.subcategory_id === sel.id; });
  const exposure = selRisks.reduce((t, s) => t + s.score, 0);
  // The centre: the points of the selection, or its dollars (CVaR 95 of these risks taken alone, or their expected loss)
  const center = m.prefs.center;
  const selIds = useMemo(() => (sel && center === "cvar" ? selRisks.map((x) => x.id) : []), [sel, center, selRisks.map((x) => x.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const subset = useSubsetDollars(m.data, model, view, selIds);
  const centerValue = center === "points" ? String(exposure) : !report ? "…"
    : center === "el" ? money(report.views[view].levels.filter((l) => !sel || selRisks.some((x) => x.id === l.id)).reduce((t, l) => t + l.el, 0))
    : !sel ? money(report.views[view].cvar95) : subset ? money(subset.cvar95) : "…";
  const centerWord = center === "points" ? (sel ? "sélection" : "exposition") : center === "el" ? "perte attendue" : "CVaR 95";
  const famIndex = new Map(m.families.map((f, i) => [f.id, i]));
  const fill = (g: Seg) => {
    if (g.kind === "risk") return undefined; // the zone's class colours it
    const own = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) ? g.family.color_dark : g.family.color_light;
    return own || undefined;
  };
  const label = (g: Seg, r0: number, r1: number, px: number) => {
    // Along the radius, turned over on the left half; only if it fits in its ring and its sector
    const mid = (g.a0 + g.a1) / 2, len = g.label.length * px * 0.55, room = r1 - r0 - 6, width = (g.a1 - g.a0) * ((r0 + r1) / 2);
    if (len > room || width < px + 2) return null;
    const deg = (mid * 180) / Math.PI - 90, left = mid > Math.PI, [x, y] = polar((r0 + r1) / 2, mid);
    return <text x={x} y={y} transform={`rotate(${left ? deg + 180 : deg} ${x} ${y})`} textAnchor="middle" dominantBaseline="central" fontSize={px} className="wheel-label">{g.label}</text>;
  };
  const exportPng = () => {
    const node = svg.current; if (!node) return;
    const clone = node.cloneNode(true) as SVGSVGElement, all = node.querySelectorAll("*"), copies = clone.querySelectorAll("*");
    all.forEach((el, k) => { const cs = getComputedStyle(el); (copies[k] as SVGElement).setAttribute("style", `fill:${cs.fill};stroke:${cs.stroke};opacity:${cs.opacity};font-family:${cs.fontFamily};font-weight:${cs.fontWeight}`); });
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" })), img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = size * 2; c.height = size * 2;
      const ctx = c.getContext("2d")!; ctx.fillStyle = getComputedStyle(document.body).backgroundColor; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      const a = document.createElement("a"); a.download = "roue-des-risques.png"; a.href = c.toDataURL("image/png"); a.click(); URL.revokeObjectURL(url);
    };
    img.src = url;
  };
  const key = (fn: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } };

  const panel = sel ? (() => {
    const fam = sel.kind === "family" ? m.famById.get(sel.id) : m.famById.get(m.subById.get(sel.id)?.family_id ?? "");
    const subs = sel.kind === "family" ? m.subcategories.filter((s) => s.family_id === sel.id) : [m.subById.get(sel.id)!];
    return (
      <div className="card flush list">
        <div className="head row" style={{ gap: 8 }}><span className="label grow">{fam?.title}{sel.kind === "sub" ? ` › ${m.subById.get(sel.id)?.title}` : ""}</span><button className="btn small" onClick={() => setSel(null)}>Tout</button></div>
        {subs.map((s) => { const ids = m.active.filter((x) => x.subcategory_id === s.id).map((x) => x.id); return <div key={s.id} className="small muted">{s.title} · {ids.length} risque(s) · {weigh(ids)}</div>; })}
        {[...selRisks].sort((a, b) => valueOf(by, b.id) - valueOf(by, a.id) || b.score - a.score).map((s) => { const x = m.riskById.get(s.id)!; return (
          <button key={s.id} type="button" onClick={() => onOpen(s.code)}><b>{riskCode(s.code)}</b><span className="grow">{x.title}</span>{by !== "points" && <span className="small muted">{fmt(valueOf(by, s.id))}</span>}<ZoneBadge s={s} /></button>); })}
      </div>
    );
  })() : (
    <div className="card flush list">
      <div className="head"><span className="label">Familles</span><span className="tiny muted">{by === "cvar" ? "part de la CVaR 95" : by === "el" ? "perte attendue" : "exposition en points"}</span></div>
      {[...m.families].sort((a, b) => (sizing === "egal" ? 0 : sumOf(famIds(b.id)) - sumOf(famIds(a.id)))).map((f) => {
        const mine = m.scored.filter((s) => m.familyOf(m.riskById.get(s.id)!)?.id === f.id);
        return (
          <button key={f.id} type="button" onClick={() => setSel({ kind: "family", id: f.id })}>
            <span className="grow col" style={{ gap: 1 }}><span>{f.title}</span><span className="tiny muted">{m.subcategories.filter((s) => s.family_id === f.id).map((s) => s.title).join(" · ")}</span></span>
            <span className="small muted" style={{ whiteSpace: "nowrap" }}>{mine.length} · {weigh(mine.map((s) => s.id))}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="wheel-layout">
      <div className="wheel-box" ref={box}>
        {size > 0 && (
          <svg ref={svg} width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} className="risk-wheel" role="img" aria-label="Roue des risques">
            {segs.map((g) => {
              const [r0, r1] = g.kind === "family" ? [r.c, r.f] : g.kind === "sub" ? [r.f, r.s] : [r.s, r.o];
              const go = () => (g.kind === "risk" ? onOpen(g.s!.code) : setSel({ kind: g.kind as "family" | "sub", id: g.id }));
              const cls = g.kind === "risk" ? `wheel-risk z-${g.s?.zone}` : `wheel-${g.kind} tone-${(famIndex.get(g.family.id) ?? 0) % 2}`;
              return (
                <g key={`${g.kind}${g.id}`} className={inSel(g) ? "" : "dim"}>
                  <path d={arc(r0, r1, g.a0, g.a1)} className={cls} style={fill(g) ? { fill: fill(g) } : undefined} tabIndex={0} role="button"
                    aria-label={g.kind === "risk" ? `${riskCode(g.s!.code)}, ${m.riskById.get(g.id)?.title}, score ${g.s!.score}, ${ZONE_LABEL[g.s!.zone]}${m.riskById.get(g.id)?.nature === "condition" ? ", condition" : ""}` : g.label}
                    onClick={go} onKeyDown={key(go)} />
                  {g.kind === "family" && label(g, r0, r1, size < 420 ? 9 : 12)}
                  {g.kind === "sub" && size >= 360 && label(g, r0, r1, size < 420 ? 8 : 10.5)}
                  {g.kind === "risk" && (() => { const mid = (g.a0 + g.a1) / 2, [x, y] = polar((r0 + r1) / 2, mid), wd = (g.a1 - g.a0) * ((r0 + r1) / 2);
                    return wd >= 13 ? <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={size < 420 ? 9 : 11} className="wheel-code" pointerEvents="none">{g.label}</text> : null; })()}
                  {g.kind === "risk" && m.riskById.get(g.id)?.nature === "condition" && (() => { const [x, y] = polar(r1 - 6, (g.a0 + g.a1) / 2);
                    return <rect x={x - 3} y={y - 3} width={6} height={6} transform={`rotate(45 ${x} ${y})`} className="wheel-cond" pointerEvents="none" />; })()}
                </g>
              );
            })}
            <g className="wheel-center" role="button" tabIndex={0} aria-label="Toute la roue" onClick={() => setSel(null)} onKeyDown={key(() => setSel(null))}>
              <circle r={r.c - 3} />
              <text y={-6} textAnchor="middle" className={`wheel-total ${center !== "points" ? "money" : ""}`}>{centerValue}</text>
              <text y={14} textAnchor="middle" className="wheel-sub">{centerWord}</text>
            </g>
          </svg>
        )}
        <div className="wheel-controls">
          <span className="tiny muted">Taille</span>
          <Segmented value={sizing} onChange={(v) => setRiskPrefs({ size: v })} options={[{ value: "egal", label: "Égale" }, { value: "points", label: "Points" }, { value: "cvar", label: "CVaR 95" }, { value: "el", label: "Perte att." }]} />
          <span className="tiny muted">Centre</span>
          <Segmented value={center} onChange={(v) => setRiskPrefs({ center: v })} options={[{ value: "points", label: "Points" }, { value: "cvar", label: "CVaR 95" }, { value: "el", label: "Perte att." }]} />
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
          <GlossaryButton m={m} />
          <button className="btn small wide-only" onClick={exportPng}>Exporter en PNG</button>
        </div>
      </div>
      <div className="wheel-panel">{panel}</div>
    </div>
  );
}
