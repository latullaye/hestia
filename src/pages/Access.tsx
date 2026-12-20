// Réglages › Sécurité › Journal des accès: who signed in, opened a sensitive screen or asked Claude, when and from
// which device, so that an odd habit shows. Adults only; read from the server (needs network), 90 days at most.
import { Bot, Eye, KeyRound, LogIn } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Empty, SyncPill } from "../components/ui";
import { fmtTime, relDay } from "@shared/time.ts";
import { type AccessKind, type AccessLine, type AccessRow, GROUPS, describeAccess } from "../lib/access";
import { demoAccess } from "../lib/demo";
import { dayOf } from "../lib/journal";
import { useHousehold, useMembers, useSyncStatus } from "../lib/hooks";
import { useLogAccess } from "../lib/log-access";
import { useSession } from "../lib/session";
import { supabase } from "../lib/supabase";

const ICON: Record<AccessKind, JSX.Element> = { signin: <LogIn />, view: <Eye />, claude: <Bot />, security: <KeyRound /> };

export function Access() {
  const { tz } = useHousehold(), members = useMembers(), status = useSyncStatus(), { isAdult } = useSession();
  const [rows, setRows] = useState<AccessRow[] | null>(null);
  const [group, setGroup] = useState<"all" | "odd" | AccessKind>("all");
  const [days, setDays] = useState(30);
  useLogAccess("acces");
  useEffect(() => {
    if (status.demo) { setRows(demoAccess()); return; }
    let stop = false;
    setRows(null);
    void supabase.rpc("access_log", { p_days: days }).then(({ data }) => { if (!stop) setRows((data as AccessRow[]) || []); });
    return () => { stop = true; };
  }, [days, status.demo]);
  const lines = useMemo(() => describeAccess(rows ?? [], (id) => members.byId.get(id)?.name, tz), [rows, members, tz]);
  const shown = lines.filter((l) => group === "all" || (group === "odd" ? l.flags.length > 0 : l.group === group));
  const byDay = useMemo(() => {
    const out: { day: string; lines: AccessLine[] }[] = [];
    for (const l of shown) {
      const day = dayOf(l.at, tz);
      if (out.at(-1)?.day !== day) out.push({ day, lines: [] });
      out.at(-1)!.lines.push(l);
    }
    return out;
  }, [shown, tz]);
  const odd = lines.filter((l) => l.flags.length).length;
  const today = dayOf(new Date().toISOString(), tz);
  if (!isAdult) return <div className="page"><div className="card"><Empty>Réservé aux adultes.</Empty></div></div>;

  return (
    <div className="page">
      <div className="top"><h1 className="grow">Journal des accès</h1><SyncPill /></div>
      <p className="small muted">Qui s'est connecté, a ouvert un écran sensible ou a fait travailler Claude, quand et depuis quel appareil. Ce qui mérite un coup d'œil est marqué.</p>
      <div className="chips journal-filters" role="group" aria-label="Type d'accès">
        {(["all", "odd", ...(Object.keys(GROUPS) as AccessKind[])] as const).map((k) => (
          <button key={k} type="button" className={`chip small ${group === k ? "on" : ""}`} aria-pressed={group === k} onClick={() => setGroup(k)}>
            {k === "all" ? "Tout" : k === "odd" ? `À vérifier${odd ? ` (${odd})` : ""}` : GROUPS[k]}</button>))}
      </div>
      {rows === null && <div className="card muted">Chargement…</div>}
      {byDay.map((g) => (
        <section key={g.day} className="col" style={{ gap: 6, alignItems: "stretch" }}>
          <span className="label journal-day">{cap(relDay(today, g.day))}</span>
          <div className="card flush list journal">
            {g.lines.map((l) => (
              <div key={l.id} className="journal-line">
                <span className="journal-icon" title={GROUPS[l.group]}>{ICON[l.group]}</span>
                <span className="grow col" style={{ gap: 2, alignItems: "stretch" }}>
                  <span><b>{l.who}</b> {l.text}</span>
                  <span className="tiny muted">{fmtTime(l.at, tz)}{l.detail ? ` · ${l.detail}` : ""}</span>
                  {l.flags.length > 0 && <span className="row wrap" style={{ gap: 4 }}>
                    {l.flags.map((f) => <span key={f} className={`tag ${f === "refusé" || f === "sécurité" ? "danger" : "warn"}`}>{cap(f)}</span>)}</span>}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {rows !== null && shown.length === 0 && <div className="card"><Empty>{status.online || status.demo ? "Rien sur cette période." : "Le journal des accès a besoin du réseau."}</Empty></div>}
      {rows !== null && !status.demo && days < 90 && <button className="btn" onClick={() => setDays(90)}>Voir les 90 derniers jours</button>}
      <p className="tiny muted">Les mots de passe erronés ne sont pas notés : seules les connexions réussies le sont.</p>
    </div>
  );
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
