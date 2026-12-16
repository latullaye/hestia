// The risks in dollars on the screens: the household's assumptions (settings.risk_model), and the numbers, computed in a
// worker (risk-worker.ts) and kept until the register or the assumptions change. docs/RISKS.md, « En dollars ».
import { useEffect, useMemo, useState } from "react";
import type { RiskData, View } from "@shared/risks.ts";
import { type RiskModel, DEFAULT_MODEL, modelFrom } from "@shared/risk-var.ts";
import { useTable } from "./hooks";
import type { Ask, DollarReport, WorkerAnswer } from "./risk-report";
export { MARKS, type DollarReport, type ViewDollars } from "./risk-report";

export function useRiskAssumptions(): RiskModel {
  const settings = useTable("settings");
  const raw = settings.find((s) => s.id === "risk_model" && !s.deleted_at)?.value;
  return useMemo(() => (raw ? modelFrom(raw) : DEFAULT_MODEL), [raw]);
}

let worker: Worker | null = null, seq = 0;
const waiting = new Map<number, (a: WorkerAnswer) => void>();
function ask(q: Ask): Promise<WorkerAnswer> {
  if (!worker) {
    worker = new Worker(new URL("./risk-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<WorkerAnswer>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
  }
  const id = ++seq;
  return new Promise((resolve) => { waiting.set(id, resolve); worker!.postMessage({ ...q, id }); });
}
// What the numbers depend on, and nothing else (titles and notes change nothing)
function keyOf(d: RiskData, model: RiskModel): string {
  return JSON.stringify([model, d.risks.map((r) => [r.id, r.p_gross, r.i_gross, r.archived, r.loss_low, r.loss_high]), d.mitigations.map((m) => [m.id, m.status, m.is_reserve]),
    d.effects.map((e) => [e.mitigation_id, e.risk_id, e.delta_p, e.delta_i]), d.links.map((l) => [l.risk_a_id, l.risk_b_id, l.kind, l.strength])]);
}
let last: { key: string; report: DollarReport } | null = null, wanted: string | null = null, timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
// One computation at a time for the whole app, after a short pause: several changes in a row (an import) make one
function schedule(key: string, data: RiskData, model: RiskModel) {
  if (last?.key === key || wanted === key) return;
  wanted = key;
  clearTimeout(timer);
  timer = setTimeout(() => {
    void ask({ kind: "report", data, model }).then((a) => {
      if (a.report) { last = { key, report: a.report }; listeners.forEach((f) => f()); }
      if (wanted === key) wanted = null;
    });
  }, 150);
}

// The report for the register as it is; the previous one while the next is being computed (null only the first time)
export function useDollars(data: RiskData, model: RiskModel): { report: DollarReport | null; busy: boolean } {
  const key = useMemo(() => keyOf(data, model), [data, model]);
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  useEffect(() => schedule(key, data, model), [key, data, model]);
  return { report: last?.report ?? null, busy: last?.key !== key };
}

// The CVaR and the expected loss of a few risks taken alone (the wheel's selection)
export function useSubsetDollars(data: RiskData, model: RiskModel, view: View, ids: string[]): { el: number; cvar95: number } | null {
  const [out, setOut] = useState<{ key: string; v: { el: number; cvar95: number } } | null>(null);
  const key = useMemo(() => `${keyOf(data, model)}|${view}|${[...ids].sort().join(",")}`, [data, model, view, ids]);
  useEffect(() => {
    if (!ids.length) return;
    let live = true;
    const t = setTimeout(() => { void ask({ kind: "subset", data, model, view, ids }).then((a) => { if (live && a.subset) setOut({ key, v: a.subset }); }); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return ids.length && out?.key === key ? out.v : null;
}
