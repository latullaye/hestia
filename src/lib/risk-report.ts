// What the risk worker answers (risk-worker.ts), shared with the screens (risk-dollars.ts). No import of the app here:
// the worker bundle stays the engine alone.
import type { RiskData, View } from "@shared/risks.ts";
import type { Contribution, DollarGain, Level, RiskModel } from "@shared/risk-var.ts";

// The amounts marked on the loss exceedance curve
export const MARKS = [1e5, 2.5e5, 5e5, 1e6];
export type ViewDollars = { el: number; elSim: number; var95: number; cvar95: number; pOver: number; levels: Level[]; curve: [number, number][]; shares: Contribution[];
  marks: number[]; // P(loss > x) at MARKS
  flat: { el: number; var95: number; cvar95: number; pOver: number } };
export type DollarReport = { views: Record<View, ViewDollars>; gains: DollarGain[]; ms: number };
export type Ask = { data: RiskData; model: RiskModel } & ({ kind: "report" } | { kind: "subset"; view: View; ids: string[] } | { kind: "totals" });
export type WorkerAsk = Ask & { id: number };
export type WorkerAnswer = { id: number; report?: DollarReport; subset?: { el: number; cvar95: number }; totals?: Record<string, number>; error?: string };

