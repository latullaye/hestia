// Rows used by several screens: an event, a chore to tick.
import { CalendarClock, Check, ChevronRight, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { fmtDay, isLate, startTime, timeRange, uncared } from "../lib/domain";
import { type Members, useTable } from "../lib/hooks";
import type { CalEvent, Occurrence } from "../lib/types";
import { ChoreActions, toggleOccurrence } from "./ChoreSheets";
import { Glyph } from "./icons";
import { SwipeRow } from "./SwipeRow";
import { Avatars } from "./ui";

export function EventRow({ event: e, tz, members, onOpen }: { event: CalEvent; tz: string; members: Members; onOpen: (id: string) => void }) {
  const alone = uncared(e, members.all);
  return (
    <button className={`event ${e.status} ${e.kind}`} onClick={() => onOpen(e.id)}>
      <span className="time">{e.all_day ? "Journée" : <>{startTime(e, tz)}{e.ends_at && <small>{timeRange(e, tz).split(" – ")[1]}</small>}</>}</span>
      <span className="bar" />
      <span className="grow col" style={{ gap: 3 }}>
        <span className="title">{e.status === "pending" && <Glyph name="hourglass" />}{e.title}</span>
        <span className="row wrap" style={{ gap: 6 }}>
          <Avatars ids={e.participant_ids} members={members} size="sm" />
          {e.caregiver_ids.length > 0 && <span className="care">avec <Avatars ids={e.caregiver_ids} members={members} size="sm" /></span>}
          {alone.length > 0 && <span className="tag warn">Qui accompagne {alone.map((m) => m.name).join(", ")} ?</span>}
          {e.status === "pending" && <span className="tag warn">Accord de {members.names(e.approver_ids, "?")}</span>}
          {e.status === "declined" && <span className="tag danger">Refusé</span>}
          {e.location && <span className="small muted ellipsis" style={{ maxWidth: 220 }}>{e.location.split("\n")[0].split(",")[0]}</span>}
        </span>
      </span>
    </button>
  );
}

const MOMENT: Record<string, string> = { morning: "Matin", afternoon: "Après-midi", evening: "Soir", anytime: "" };
// Right: done (or to do again). Left: later. A tap opens the sheet, with the same choices.
export function ChoreRow({ occurrence: o, today, members, actorId, onEdit }: { occurrence: Occurrence; today: string; members: Members; actorId: string | null; onEdit?: (o: Occurrence) => void }) {
  const navigate = useNavigate(), stays = useTable("stays");
  const [sheet, setSheet] = useState<"all" | "later" | null>(null);
  const done = o.status === "done";
  // The inventory of a stay is ticked by making it: the row leads there
  const place = o.inventory_stay_id && !done ? stays.find((s) => s.id === o.inventory_stay_id)?.place_id : null;
  const late = useMemo(() => isLate(o, today), [o, today]);
  const right = place ? undefined : { label: done ? "À refaire" : "Fait", icon: done ? Undo2 : Check, run: () => toggleOccurrence(o, actorId) };
  const left = place || done || o.inventory_stay_id ? undefined : { label: "Plus tard", icon: CalendarClock, run: () => setSheet("later") };
  return <>
    <SwipeRow screen="chores" name={o.title} right={right} left={left} done={done} onTap={() => (place ? navigate(`/lieux/${place}`) : setSheet("all"))}
      lead={<span className="lead">{done ? <Check className="ok" /> : <Glyph name={o.emoji || "list-checks"} />}</span>}>
      <span className="grow">
        <span className={done ? "strike" : ""}>{o.title}</span>
        <span className="row wrap small muted" style={{ gap: 6 }}>
          {MOMENT[o.time_of_day] && <span>{MOMENT[o.time_of_day]}</span>}
          {late && <span className="tag warn">En retard</span>}
          {!done && o.postponed_to && <span>Reportée du {fmtDay(o.due_date)}</span>}
          {!o.chore_id && !o.inventory_stay_id && <span className="tag accent">Ponctuelle</span>}
          {done && o.done_by && <span>Fait par {members.name(o.done_by)}</span>}
          {o.note && <span>{o.note}</span>}
        </span>
      </span>
      <Avatars ids={o.assignee_ids} members={members} />
      {place && <ChevronRight size={18} className="muted" />}
    </SwipeRow>
    {sheet && createPortal(<ChoreActions occurrence={o} today={today} only={sheet} side={right} onClose={() => setSheet(null)} onEdit={onEdit} />, document.body)}
  </>;
}
export { startTime };
