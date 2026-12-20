// Immeuble › Configuration › the named allocation keys: a way of sharing kept under a name (by floor area, by radiators…), from
// weights typed unit by unit. Offered wherever a cost is shared (AllocationPicker). An entry keeps a copy of the
// percents, so that changing a key never rewrites the past; a bank rule or a bill reads the key when it drafts.
import { Plus } from "lucide-react";
import { useState } from "react";
import { type AllocationKey, type BuildingUnit, checkKey, sharesFromWeights } from "@shared/ledger.ts";
import { fmtAmount, parseAmount } from "../lib/entry-form";
import { useTable } from "../lib/hooks";
import { plural } from "../lib/domain";
import { store } from "../lib/store";
import { Field, Sheet, confirmDialog, toast } from "./ui";

const pct = (x: number) => `${x.toLocaleString("fr-CA", { maximumFractionDigits: 2 })} %`;

export function AllocationKeys({ buildingId }: { buildingId: string }) {
  const keys = useTable("allocation_keys").filter((k) => k.building_id === buildingId).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const units = useTable("building_units").filter((u) => u.building_id === buildingId && u.active).sort((a, b) => a.sort_order - b.sort_order);
  const rules = useTable("bank_rules"), bills = useTable("bills"), entries = useTable("journal_entries");
  const [open, setOpen] = useState<Partial<AllocationKey> | null>(null);
  const code = (id: string) => units.find((u) => u.id === id)?.code ?? "?";
  const uses = (id: string) => {
    const inRules = rules.filter((r) => !r.deleted_at && JSON.stringify(r.template).includes(`"key":"${id}"`)).length;
    const inBills = bills.filter((b) => !b.deleted_at && b.lines.some((l) => l.allocation && typeof l.allocation === "object" && !Array.isArray(l.allocation) && l.allocation.key === id)).length;
    const inEntries = entries.filter((e) => !e.deleted_at && e.lines.some((l) => l.key_id === id)).length;
    return { inRules, inBills, inEntries };
  };
  return (
    <>
      <div className="section-title"><h2 className="grow">Clés de répartition</h2>
        <button className="btn small" onClick={() => setOpen({ building_id: buildingId, name: "", basis: null, shares: [], sort_order: keys.length })}><Plus />Nouvelle clé</button></div>
      <div className="card flush list">
        <div className="col" style={{ alignItems: "stretch", gap: 2 }}>
          <span>Entre tous les logements · entre les logements loués · un seul logement</span>
          <span className="small muted">Toujours offertes, parts égales. Une clé nomme une autre façon de partager, à réutiliser.</span>
        </div>
        {keys.map((k) => {
          const u = uses(k.id);
          return (
            <button key={k.id} className="row" style={{ gap: 10, textAlign: "left" }} onClick={() => setOpen(k)}>
              <span className="col grow" style={{ alignItems: "stretch", gap: 2 }}>
                <span>{k.name}{k.basis ? <span className="muted"> · selon {k.basis}</span> : null}</span>
                <span className="small muted">{k.shares.map((s) => `${code(s.unit_id)} ${pct(s.percent)}`).join(" · ")}</span>
              </span>
              <span className="small muted">{[u.inEntries && plural(u.inEntries, "écriture"), u.inRules && plural(u.inRules, "règle"), u.inBills && plural(u.inBills, "facture")].filter(Boolean).join(" · ")}</span>
            </button>
          );
        })}
      </div>
      <p className="tiny muted">Une écriture garde ses pourcentages : modifier une clé ne change pas les écritures passées, seulement celles à venir (règles de banque, factures).</p>
      {open && <KeySheet k={open} keys={keys} units={units} uses={open.id ? uses(open.id) : null} onClose={() => setOpen(null)} />}
    </>
  );
}

function KeySheet({ k, keys, units, uses, onClose }: { k: Partial<AllocationKey>; keys: AllocationKey[]; units: BuildingUnit[];
  uses: { inRules: number; inBills: number; inEntries: number } | null; onClose: () => void }) {
  const [name, setName] = useState(k.name ?? ""), [basis, setBasis] = useState(k.basis ?? "");
  // the weights as typed: those the key was made from, or its percents
  const [w, setW] = useState<Record<string, string>>(() => Object.fromEntries((k.shares ?? []).map((s) => [s.unit_id, fmtAmount(s.weight ?? s.percent).replace(/,00$/, "")])));
  const shares = sharesFromWeights(units.map((u) => ({ unit_id: u.id, weight: parseAmount(w[u.id] ?? "") || 0 })));
  const bad = units.some((u) => Number.isNaN(parseAmount(w[u.id] ?? "")));
  const row = { id: k.id, building_id: k.building_id!, name, shares, basis: basis.trim() || null, sort_order: k.sort_order ?? 0 };
  const why = bad ? "Une part est illisible (un nombre, deux décimales au plus)." : checkKey(row, units, keys);
  const save = () => {
    if (why) return;
    store.put("allocation_keys", { ...row, name: name.trim(), note: null });
    toast(k.id ? "Clé modifiée" : "Clé ajoutée"); onClose();
  };
  const remove = async () => {
    if (!k.id) return;
    const ok = await confirmDialog({ title: `Retirer la clé « ${k.name} » ?`, ok: "Retirer", danger: true, changes: [],
      note: uses && (uses.inRules || uses.inBills) ? `${plural(uses.inRules + uses.inBills, "règle ou facture", "règles ou factures")} s'en servent : elles ne pourront plus s'écrire tant qu'on ne leur donne pas une autre répartition. Les écritures passées gardent la leur.` : "Les écritures passées gardent leur répartition." });
    if (!ok) return;
    store.remove("allocation_keys", k.id); toast("Clé retirée"); onClose();
  };
  return (
    <Sheet title={k.id ? k.name ?? "Clé" : "Nouvelle clé de répartition"} onClose={onClose} footer={<>
      {k.id && <button className="btn danger" onClick={() => void remove()}>Retirer</button>}
      <button className="btn primary grow" disabled={!!why} onClick={save}>Enregistrer</button></>}>
      <Field label="Nom"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Superficie, Chauffage" /></Field>
      <Field label="Selon (facultatif)" hint="Ce que mesurent les parts : pi², radiateurs, occupants. Des pourcentages conviennent aussi."><input className="input" value={basis} onChange={(e) => setBasis(e.target.value)} /></Field>
      <span className="label">Part de chaque logement</span>
      <div className="by-hand">
        {units.map((u) => {
          const s = shares.find((x) => x.unit_id === u.id);
          return (
            <label key={u.id} className="filter"><span>{u.code}{u.owner_occupied ? " (famille)" : ""}</span>
              <input className="input num" inputMode="decimal" value={w[u.id] ?? ""} onChange={(e) => setW({ ...w, [u.id]: e.target.value })} />
              <span className="tiny muted">{s ? pct(s.percent) : "Aucune part"}</span></label>
          );
        })}
      </div>
      {why && <span className="small" style={{ color: "var(--danger)" }}>{why}</span>}
      {uses && uses.inEntries > 0 && <p className="small muted">{plural(uses.inEntries, "écriture")} {uses.inEntries > 1 ? "ont" : "a"} été réparties avec cette clé : elles gardent leurs pourcentages.</p>}
    </Sheet>
  );
}
