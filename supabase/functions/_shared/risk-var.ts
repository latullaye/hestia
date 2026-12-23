// The family's risks in dollars: expected loss, VaR 95 and CVaR 95 over 5 years (docs/RISKS.md, « En dollars »).
// The points (P × I) stay for the matrix and the wheel; this reads the same register as a loss distribution:
//   - each risk happens with the probability of its P rating (or its own, p_override, set at its gross rating), and then
//     costs a lognormal amount whose P5-P95 is the band of its I rating (or its own range, loss_low-loss_high, set at its
//     gross impact): the net cost to the household; stress stays in the points;
//   - a condition (an amplifier, a trend) and a planned cost stay in the points, the links and the draws, but cost nothing
//     here: a condition still aggravates the risks it is linked to;
//   - the levels come from the same engine as the points (risks.ts, baseLevels: measures counted in the view, a shared
//     reserve kept for one risk of a group); an aggravation multiplies the amount instead of adding a notch of impact,
//     and contagion goes into the correlation rather than the probability (it would count twice);
//   - risks that come together are tied by a gaussian copula built from the links;
//   - a fixed seed, the same random numbers for every view and every measure tried: differences are stable.
// Plain TypeScript, no dependency: the web app runs it in a worker, the Edge Functions run it for Claude's tools.
import { type MitigationIn, type MitigationStatus, type RiskData, type RiskIn, type View, baseLevels, countsInDollars } from "./risks.ts";

export type RiskModel = {
  p5: number[];                 // probability over 5 years, by P rating 1 to 5
  bands: [number, number][];    // the loss if it happens, P5 and P95 in $, by I rating 1 to 5
  aggravation: number;          // the amount is multiplied by this when an aggravating risk scores 10 or more
  rho: number;                  // correlation per point of strength of a contagion or aggravation link
  rhoCover: number;             // correlation of a cover link (they tend to offset)
  draws: number;
  seed: number;
  threshold: number;            // "the probability of losing more than…"
};
// At the scale of the household (recalibrated on 16 December 2026): P_HINT and I_HINT in risks.ts say the same in words
export const DEFAULT_MODEL: RiskModel = {
  p5: [0.02, 0.06, 0.15, 0.35, 0.7],
  bands: [[500, 5e3], [5e3, 15e3], [15e3, 5e4], [5e4, 2e5], [2e5, 1e6]],
  aggravation: 1.5, rho: 0.2, rhoCover: -0.2, draws: 100_000, seed: 42, threshold: 100_000,
};
export const DOLLARS_NOTE = "Coût net pour le ménage : frais payés, revenus perdus, montants assumés pour un proche. "
  + "Le stress et la détresse sont suivis dans les points, pas en dollars. Ordres de grandeur, pas des prévisions.";

const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
// The household's model (settings.risk_model), each value checked; whatever is missing or wrong keeps its default
export function modelFrom(v: unknown): RiskModel {
  const o = (v && typeof v === "object" ? v : {}) as Partial<RiskModel>, m = structuredClone(DEFAULT_MODEL);
  if (Array.isArray(o.p5) && o.p5.length === 5 && o.p5.every((x) => num(x, 0.0001, 0.9999))) m.p5 = [...o.p5].sort((a, b) => a - b);
  if (Array.isArray(o.bands) && o.bands.length === 5 && o.bands.every((b) => Array.isArray(b) && num(b[0], 1, 1e9) && num(b[1], 1, 1e9) && b[0] < b[1])) m.bands = o.bands.map((b) => [b[0], b[1]]);
  if (num(o.aggravation, 1, 10)) m.aggravation = o.aggravation!;
  if (num(o.rho, 0, 0.33)) m.rho = o.rho!;
  if (num(o.rhoCover, -0.9, 0)) m.rhoCover = o.rhoCover!;
  if (num(o.draws, 1000, 500_000)) m.draws = Math.round(o.draws!);
  if (num(o.seed, 0, 2 ** 31)) m.seed = Math.round(o.seed!);
  if (num(o.threshold, 1000, 1e9)) m.threshold = o.threshold!;
  return m;
}

const Z95 = 1.645;
const gm = (b: [number, number]) => Math.sqrt(b[0] * b[1]);

// ---------- One risk in one view: its probability and its loss if it happens ----------
// counted: false for a condition or a planned cost (no loss, ever: zp = -∞, el = 0)
export type Level = { id: string; code: number; p: number; i: number; k: number; prob: number; zp: number; lo: number; hi: number; mu: number; sigma: number; el: number; counted: boolean };
export function dollarLevels(d: RiskData, view: View, model: RiskModel, adjusted = true, statusOf?: (m: MitigationIn) => MitigationStatus): Level[] {
  const { risks, links, base } = baseLevels(d, view, adjusted, statusOf);
  return risks.map((r) => {
    const { p, i } = base.get(r.id)!;
    const hard = adjusted && links.some((l) => l.kind === "aggravation" && l.risk_b_id === r.id && (() => { const a = base.get(l.risk_a_id)!; return a.p * a.i >= 10; })());
    const k = hard ? model.aggravation : 1;
    const [lo, hi] = range(r, i, model).map((x) => x * k);
    const mu = (Math.log(lo) + Math.log(hi)) / 2, sigma = (Math.log(hi) - Math.log(lo)) / (2 * Z95), prob = probability(r, p, model), counted = countsInDollars(r);
    return { id: r.id, code: r.code, p, i, k, prob, zp: counted ? probit(prob) : -Infinity, lo, hi, mu, sigma, el: counted ? prob * Math.exp(mu + (sigma * sigma) / 2) : 0, counted };
  });
}
// The risk's own range is set at its gross impact: a measure that lowers the impact scales it like the bands do
function range(r: RiskIn, i: number, model: RiskModel): [number, number] {
  const lo = Number(r.loss_low), hi = Number(r.loss_high);
  if (lo > 0 && hi > lo) { const f = gm(model.bands[i - 1]) / gm(model.bands[r.i_gross - 1]); return [lo * f, hi * f]; }
  return model.bands[i - 1];
}
// The risk's own probability is set at its gross rating: a prevention measure scales it like the scale does
function probability(r: RiskIn, p: number, model: RiskModel): number {
  const own = Number(r.p_override);
  if (r.p_override != null && own > 0 && own < 1) return Math.min(0.999, own * (model.p5[p - 1] / model.p5[r.p_gross - 1]));
  return model.p5[p - 1];
}
// The expected loss, exact (the simulation's mean is only checked against it)
// Everything the dollars read from a register and its assumptions, in one string: the app recomputes only when it
// changes. A new field read by this engine goes here too (a test changes each one and expects a new key).
export function dollarsKey(d: RiskData, model: RiskModel): string {
  return JSON.stringify([model, d.risks.map((r) => [r.id, r.p_gross, r.i_gross, r.archived, r.deleted_at, r.loss_low, r.loss_high, r.nature, r.p_override]),
    d.mitigations.map((m) => [m.id, m.status, m.is_reserve, m.deleted_at]), d.effects.map((e) => [e.mitigation_id, e.risk_id, e.delta_p, e.delta_i, e.deleted_at]),
    d.links.map((l) => [l.risk_a_id, l.risk_b_id, l.kind, l.strength, l.deleted_at])]);
}

export const expectedLoss = (levels: Level[]) => levels.reduce((s, l) => s + l.el, 0);

// ---------- Random numbers: seeded, shared ----------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A stream of standard normals (Box-Muller, both values used)
function normalStream(seed: number): () => number {
  const rnd = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) { const x = spare; spare = null; return x; }
    const u = rnd() || 1e-12, v = rnd(), r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}
// The inverse of the standard normal CDF (Acklam, relative error below 1.2e-9). A risk happens in a draw when its normal
// falls below probit(p): the same as Φ(z) < p, without a Φ per draw (5 thresholds instead of millions of evaluations).
export function probit(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const e = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const tail = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((e[0] * q + e[1]) * q + e[2]) * q + e[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------- Correlations: a gaussian copula from the links ----------
export function correlation(ids: string[], d: RiskData, model: RiskModel): number[][] {
  const at = new Map(ids.map((id, n) => [id, n])), C: number[][] = ids.map((_, a) => ids.map((_, b) => (a === b ? 1 : 0)));
  for (const l of d.links) {
    if (l.deleted_at) continue;
    const a = at.get(l.risk_a_id), b = at.get(l.risk_b_id);
    if (a === undefined || b === undefined || a === b) continue;
    const rho = l.kind === "couverture" ? model.rhoCover : model.rho * l.strength;
    // two links on one pair (a contagion and an aggravation): the strongest one ties them
    if (Math.abs(rho) > Math.abs(C[a][b])) C[a][b] = C[b][a] = rho;
  }
  return nearestCorrelation(C);
}
// Not every set of links makes a valid correlation matrix: eigenvalues floored at 1e-6, then the diagonal put back to 1
function nearestCorrelation(C: number[][]): number[][] {
  const n = C.length, { values, vectors } = jacobi(C);
  const w = values.map((x) => Math.max(x, 1e-6));
  const R = C.map((_, a) => C.map((_, b) => { let s = 0; for (let k = 0; k < n; k++) s += vectors[a][k] * w[k] * vectors[b][k]; return s; }));
  const dg = R.map((row, a) => Math.sqrt(row[a]));
  return R.map((row, a) => row.map((x, b) => (a === b ? 1 : x / (dg[a] * dg[b]))));
}
// Eigenvalues and eigenvectors of a small symmetric matrix (cyclic Jacobi): a few dozen risks at most
function jacobi(S: number[][]): { values: number[]; vectors: number[][] } {
  const n = S.length, A = S.map((r) => [...r]), V: number[][] = S.map((_, a) => S.map((_, b) => (a === b ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-300) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  return { values: A.map((r, k) => r[k]), vectors: V };
}
function cholesky(C: number[][]): number[][] {
  const n = C.length, L = C.map(() => new Array(n).fill(0));
  for (let a = 0; a < n; a++) for (let b = 0; b <= a; b++) {
    let s = C[a][b];
    for (let k = 0; k < b; k++) s -= L[a][k] * L[b][k];
    L[a][b] = a === b ? Math.sqrt(Math.max(s, 1e-12)) : s / L[b][b];
  }
  return L;
}

// ---------- The draws: one correlated normal per risk and draw for "does it happen", one normal for "how much" ----------
// Kept column by column (all the draws of one risk together). Made once per register shape and model, then shared by
// every view and every measure tried.
export type Draws = { key: string; ids: string[]; n: number; Z: Float32Array; S: Float32Array; ZI?: Float32Array; seed: number };
const drawsKey = (ids: string[], C: number[][], model: RiskModel) => `${model.draws}:${model.seed}:${ids.join(",")}:${C.map((r) => r.map((x) => x.toFixed(4)).join(" ")).join("|")}`;
let cached: Draws | null = null; // one per process: the worker and the Edge isolate keep it between calls
export function makeDraws(d: RiskData, model: RiskModel): Draws {
  const ids = dollarLevels(d, "brut", model, false).map((l) => l.id), C = correlation(ids, d, model), key = drawsKey(ids, C, model);
  if (cached?.key === key) return cached;
  const m = ids.length, N = model.draws, L = cholesky(C);
  const nz = normalStream(model.seed), ns = normalStream(model.seed + 1), z = new Float64Array(m);
  const Z = new Float32Array(N * m), S = new Float32Array(N * m);
  for (let t = 0; t < N; t++) {
    for (let a = 0; a < m; a++) z[a] = nz();
    for (let a = 0; a < m; a++) {
      let x = 0;
      for (let b = 0; b <= a; b++) x += L[a][b] * z[b];
      Z[a * N + t] = x;
      S[a * N + t] = ns();
    }
  }
  cached = { key, ids, n: N, Z, S, seed: model.seed };
  return cached;
}
// Without the correlations: independent normals (made only when asked)
function independent(dr: Draws): Float32Array {
  if (!dr.ZI) {
    const nz = normalStream(dr.seed + 2), Z = new Float32Array(dr.n * dr.ids.length);
    for (let k = 0; k < Z.length; k++) Z[k] = nz();
    dr.ZI = Z;
  }
  return dr.ZI;
}

// ---------- One view: the distribution of the total loss over 5 years ----------
export type Stats = {
  el: number;          // expected loss (exact)
  elSim: number;       // the mean of the draws (a check of the simulation)
  var95: number; cvar95: number;
  pOver: number;       // probability of losing more than model.threshold
  levels: Level[];
};
export type Contribution = { id: string; code: number; value: number };
export type Options = { corr?: boolean; only?: Set<string>; statusOf?: (m: MitigationIn) => MitigationStatus };

// Adds (sign 1) or takes away (sign -1) one risk's losses, draw by draw
function addRisk(t: Float64Array, l: Level, dr: Draws, Z: Float32Array, sign: number) {
  const a = dr.ids.indexOf(l.id);
  if (a < 0) return;
  const N = dr.n, off = a * N, zp = l.zp, mu = l.mu, sg = l.sigma, S = dr.S;
  for (let k = 0; k < N; k++) if (Z[off + k] < zp) t[k] += sign * Math.exp(mu + sg * S[off + k]);
}
// numpy's quantile (linear between the two closest ranks), by selection rather than a full sort
function quantile(t: Float64Array, q: number): number {
  const x = Float64Array.from(t), pos = q * (x.length - 1), lo = Math.floor(pos);
  const v = select(x, lo);
  if (lo + 1 >= x.length) return v;
  let next = Infinity;
  for (let k = lo + 1; k < x.length; k++) if (x[k] < next) next = x[k];
  return v + (next - v) * (pos - lo);
}
// Hoare's selection: x[k] ends as the k-th smallest, everything after it is larger or equal
function select(x: Float64Array, k: number): number {
  let lo = 0, hi = x.length - 1;
  while (hi > lo) {
    const pivot = x[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (x[i] < pivot) i++;
      while (x[j] > pivot) j--;
      if (i <= j) { const s = x[i]; x[i] = x[j]; x[j] = s; i++; j--; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return x[k];
}
// The worst 5 % of the draws (to the whole draw above when 5 % of them is not a whole number): those beyond the VaR, and, when draws are tied at the VaR (rare risks: most draws
// lose nothing), only the part of the tied ones that completes the 5 %. Taking all of them would spread the bad cases over
// the good ones, down to the expected loss.
function tailWeights(t: Float64Array, var95: number): { beyond: number; tied: number; size: number } {
  let beyond = 0, ties = 0;
  for (let k = 0; k < t.length; k++) if (t[k] > var95) beyond++; else if (t[k] === var95) ties++;
  const missing = Math.max(0, t.length * 0.05 - beyond);
  return { beyond, tied: ties ? Math.min(1, missing / ties) : 0, size: beyond + (ties ? Math.min(ties, missing) : 0) };
}
function summarize(t: Float64Array, levels: Level[], model: RiskModel): Stats {
  const var95 = quantile(t, 0.95);
  const w = tailWeights(t, var95);
  let tail = 0, sum = 0, over = 0;
  for (let k = 0; k < t.length; k++) { sum += t[k]; if (t[k] > var95) tail += t[k]; else if (t[k] === var95) tail += w.tied * t[k]; if (t[k] > model.threshold) over++; }
  return { el: expectedLoss(levels), elSim: sum / t.length, var95, cvar95: w.size ? tail / w.size : var95, pOver: over / t.length, levels };
}
export function simulate(d: RiskData, view: View, model: RiskModel, dr: Draws, o: Options = {}) {
  const corr = o.corr ?? true;
  // "Without correlation" also drops the adjustments that come from the links (reserve shared, aggravation)
  const levels = dollarLevels(d, view, model, corr, o.statusOf).filter((l) => !o.only || o.only.has(l.id));
  const Z = corr ? dr.Z : independent(dr), t = new Float64Array(dr.n);
  for (const l of levels) addRisk(t, l, dr, Z, 1);
  return { stats: summarize(t, levels, model), t, Z };
}
export const dollars = (d: RiskData, view: View, model: RiskModel, dr: Draws, o: Options = {}): Stats => simulate(d, view, model, dr, o).stats;

// Who weighs in the hard times: each risk's mean loss in the draws beyond the VaR. They add up to the CVaR.
export function contributions(d: RiskData, view: View, model: RiskModel, dr: Draws, o: Options = {}): Contribution[] {
  return tailShares(simulate(d, view, model, dr, o), dr);
}
export function tailShares(sim: ReturnType<typeof simulate>, dr: Draws): Contribution[] {
  const { stats, t, Z } = sim, N = dr.n, w = tailWeights(t, stats.var95), tail: number[] = [], ties: number[] = [];
  for (let k = 0; k < N; k++) if (t[k] > stats.var95) tail.push(k); else if (w.tied && t[k] === stats.var95) ties.push(k);
  return stats.levels.map((l) => {
    const off = dr.ids.indexOf(l.id) * N;
    const sum = (ks: number[]) => { let s = 0; for (const k of ks) if (Z[off + k] < l.zp) s += Math.exp(l.mu + l.sigma * dr.S[off + k]); return s; };
    const s = sum(tail) + (ties.length ? w.tied * sum(ties) : 0);
    return { id: l.id, code: l.code, value: w.size ? s / w.size : 0 };
  }).sort((a, b) => b.value - a.value || a.code - b.code);
}

// What a measure would bring in $: today's CVaR (and expected loss) minus the same if it were in place, on the same draws.
// Only the risks whose level moves are drawn again.
export type DollarGain = { id: string; code: number; cvar: number; el: number };
export function dollarGains(d: RiskData, model: RiskModel, dr: Draws): DollarGain[] {
  const now = simulate(d, "actuel", model, dr), before = new Map(now.stats.levels.map((l) => [l.id, l]));
  const same = (a: Level, b: Level) => a.zp === b.zp && a.mu === b.mu && a.sigma === b.sigma;
  return d.mitigations.filter((m) => !m.deleted_at && m.status !== "en_place" && m.status !== "abandonnee" && d.effects.some((e) => !e.deleted_at && e.mitigation_id === m.id))
    .map((m) => {
      const levels = dollarLevels(d, "actuel", model, true, (x) => (x.id === m.id ? "en_place" : x.status)), t = Float64Array.from(now.t);
      for (const l of levels) {
        const old = before.get(l.id)!;
        if (same(l, old)) continue;
        addRisk(t, old, dr, dr.Z, -1);
        addRisk(t, l, dr, dr.Z, 1);
      }
      const s = summarize(t, levels, model);
      return { id: m.id, code: m.code, cvar: now.stats.cvar95 - s.cvar95, el: now.stats.el - s.el };
    }).sort((a, b) => b.cvar - a.cvar || b.el - a.el || a.code - b.code);
}

// What a review keeps, next to the points: the $ indicators of the three views, flat (el_actuel, cvar_actuel…)
export function dollarTotals(d: RiskData, model: RiskModel, dr: Draws): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of ["brut", "actuel", "cible"] as const) {
    const s = dollars(d, v, model, dr);
    Object.assign(out, { [`el_${v}`]: Math.round(s.el), [`var_${v}`]: Math.round(s.var95), [`cvar_${v}`]: Math.round(s.cvar95), [`pover_${v}`]: Math.round(s.pOver * 1000) / 1000 });
  }
  return out;
}

// The loss exceedance curve: P(loss > x) at points spread evenly on a log scale
export function exceedance(t: Float64Array, from = 1e4, to = 5e6, points = 60): [number, number][] {
  const sorted = Float64Array.from(t).sort(), out: [number, number][] = [], N = sorted.length;
  for (let k = 0; k < points; k++) {
    const x = from * Math.pow(to / from, k / (points - 1));
    let lo = 0, hi = N; // first index with sorted[i] > x
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] > x) hi = mid; else lo = mid + 1; }
    out.push([x, (N - lo) / N]);
  }
  return out;
}

// "362 k$", "1,9 M$", "850 $": rounded the way people say them
export function money(x: number): string {
  const a = Math.abs(x), sign = x < 0 ? "−" : "";
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, "").replace(".", ",")} M$`;
  if (a >= 1e3) return `${sign}${Math.round(a / 1e3)} k$`;
  return `${sign}${Math.round(a)} $`;
}
export const pct = (x: number) => `${Math.round(x * 100)} %`;
