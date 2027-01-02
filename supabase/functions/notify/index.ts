// Notifications (Web Push) and reminders.
//   GET  ?vapid                                   the public key the app subscribes with (made on first call)
//   POST { task: "push", notification_id }        from the database, for each new row of public.notifications
//   POST { task: "reminders" }                    from pg_cron every 15 minutes: morning summary, evening reminder,
//                                                 "in one hour" before an event (times in settings.reminders);
//                                                 the notebooks of places (inventory on leaving, notes before going);
//                                                 also sends the pushes held during someone's quiet hours
//   POST { task: "action", token, action }        from a notification's buttons, without opening the app (see ACTIONS)
//   POST { task: "test" }                         from the app (signed in): a test notification on one's own devices
import { type Db, type Member, householdTz, loadMembers, uuids } from "../_shared/db.ts";
import { isInternal, json, memberFromToken, preflight, rememberFunctionsUrl } from "../_shared/http.ts";
import { type PushPayload, sendPush, vapid } from "../_shared/push.ts";
import { drawPosterNow } from "../_shared/github.ts";
import { RISK_NOTICES, quarterlyReviewDay } from "../_shared/risks.ts";
import { notebookNotices } from "../_shared/notebook-reminders.ts";
import { type Shown, act, buttons } from "../_shared/notify-actions.ts";
import { type NotifyPrefs, decide, eventLead } from "../_shared/notify-prefs.ts";
import { db, env } from "../_shared/runtime.ts";
import { addDays, fmtTime, instant, partsIn } from "../_shared/time.ts";

const subject = () => env("HESTIA_SITE_URL") || env("SUPABASE_URL") || "https://supabase.com";
const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
// true the first time a key is seen: a reminder goes out once, even if the schedule fires twice
const once = async (d: Db, key: string) => (await d.exec(`insert into private.sent (key) values ($1) on conflict do nothing returning key`, [key])).length > 0;
const notify = (d: Db, memberId: string, kind: string, title: string, body: string, url: string, data: unknown = {}) =>
  d.exec(`insert into public.notifications (member_id, kind, title, body, url, data) values ($1::uuid, $2, $3, $4, $5, $6::text::jsonb)`,
    [memberId, kind, title, body, url, JSON.stringify(data)]);

async function push(notificationId: string) {
  // Taken once: a second call for the same row sends nothing. Not before its time (a reminder put off, a trip's news).
  const [n] = await db.exec(`update public.notifications set pushed_at = now()
    where id = $1::uuid and pushed_at is null and (send_after is null or send_after <= now())
    returning id, member_id, kind, title, body, url, data, action_token`, [notificationId]);
  if (!n) return { sent: 0 };
  // The news of a trip home just went out: the TV poster shows it at once (whatever the person's own choices below)
  if (n.kind === "arrival") await drawPosterNow(env);
  // What the person chose (Réglages): a muted topic is not pushed (the row stays in the inbox); during their quiet hours
  // the row is handed back, and the next reminders run tries again
  const prefs = (await db.one(`select notify_prefs from public.members where id = $1::uuid`, [n.member_id]))?.notify_prefs as NotifyPrefs | undefined;
  const choice = decide(prefs, n.kind, n.url, partsIn(Date.now(), await householdTz(db)).time);
  if (choice === "skip") return { sent: 0, skipped: true };
  if (choice === "hold") {
    await db.exec(`update public.notifications set pushed_at = null where id = $1::uuid`, [n.id]);
    return { sent: 0, held: true };
  }
  const payload: PushPayload = { title: n.title, body: n.body || "", url: n.url || "#/", tag: n.id, kind: n.kind, ...(await buttons(db, n as unknown as Shown)) };
  return await sendPush(db, [n.member_id], payload, subject());
}

async function reminders() {
  const tz = await householdTz(db), now = Date.now(), local = partsIn(now, tz), today = local.day;
  const cfg = (await db.one(`select value from public.settings where id = 'reminders'`))?.value || {};
  const members = (await loadMembers(db)).filter((m) => m.role === "adult");
  const prefs = new Map((await db.all(`select id, notify_prefs from public.members`)).map((r) => [r.id, r.notify_prefs as NotifyPrefs]));
  const mine = (m: Member, ids: string[]) => !ids.length || ids.includes(m.id);
  const at = (hm: string | undefined, fallback: string) => { const d = minutes(local.time) - minutes(/^\d\d:\d\d$/.test(hm || "") ? hm! : fallback); return d >= 0 && d < 15; };
  const report = { digest: 0, evening: 0, events: 0, held: 0, risks: 0, trips: 0, notebooks: 0 };

  // Pushes held during quiet hours (or lost on the way): sent now if their time has come. Not older than 12 hours, not
  // already read in the app.
  const held = await db.all(`select id from public.notifications where pushed_at is null and read_at is null
    and created_at > now() - interval '12 hours' and created_at < now() - interval '1 minute'
    and (send_after is null or send_after <= now()) order by created_at`);
  for (const h of held) if ((await push(h.id)).sent) report.held++;

  const chores = await db.all(`select id, title, assignee_ids, time_of_day, inventory_stay_id from public.chore_occurrences
    where deleted_at is null and status = 'todo' and coalesce(postponed_to, due_date) <= $1::date and (due_until is null or due_until >= $1::date)`, [today]);

  if (at(cfg.morning, "07:30")) {
    const events = await db.all(`select id, title, all_day, starts_at, participant_ids, caregiver_ids, approver_ids, status from public.events
      where deleted_at is null and status in ('confirmed', 'pending') and kind <> 'birthday' and starts_at >= $1::timestamptz and starts_at < $2::timestamptz order by starts_at`,
      [instant(today, "00:00", tz).toISOString(), instant(addDays(today, 1), "00:00", tz).toISOString()]);
    const [, mm, dd] = today.split("-").map(Number);
    const bdays = await db.all(`select name from public.birthdays where deleted_at is null and kind <> 'memorial' and month = $1 and day = $2`, [mm, dd]);
    const pending = await db.all(`select id, title, approver_ids from public.events where deleted_at is null and status = 'pending' and starts_at >= now()`);
    for (const m of members) {
      const lines: string[] = [];
      const ev = events.filter((e) => mine(m, [...e.participant_ids, ...e.caregiver_ids]));
      if (ev.length) lines.push(`Agenda : ${ev.map((e) => `${e.all_day ? "" : fmtTime(Date.parse(e.starts_at), tz) + " "}${e.title}`).join(", ")}`);
      const ch = chores.filter((c) => mine(m, c.assignee_ids) && !c.inventory_stay_id); // (the inventory has its own reminder, below)
      if (ch.length) lines.push(`Tâches : ${ch.map((c) => c.title).join(", ")}`);
      if (bdays.length) lines.push(`Anniversaire : ${bdays.map((b) => b.name).join(", ")}`);
      const waiting = pending.filter((e) => e.approver_ids.includes(m.id));
      if (waiting.length) lines.push(`À approuver : ${waiting.map((e) => e.title).join(", ")}`);
      if (lines.length && await once(db, `digest:${today}:${m.id}`)) { await notify(db, m.id, "digest", "Aujourd'hui", lines.join("\n"), "#/"); report.digest++; }
    }
  }
  // The notebooks of the places we go back to: the inventory on the day we leave; notes and inventory before the next time
  if (at(cfg.morning, "07:30")) {
    for (const n of await notebookNotices(db, today, tz, members)) {
      if (await once(db, n.key)) { await notify(db, n.member_id, "notebook", n.title, n.body, n.url, n.data); report.notebooks++; }
    }
  }
  // A trip home still open 20 minutes after its time: ask the one coming home (once), so that the trip has its arrival
  // (without OwnTracks, nothing else tells it). The buttons answer without opening the app (notify-actions.ts).
  const open = await db.all(`select id, member_id, eta from public.arrivals where deleted_at is null and arrived_at is null
    and eta between now() - interval '60 minutes' and now() - interval '20 minutes'`);
  for (const t of open) {
    if (await once(db, `trip-check:${t.id}`)) {
      const at = fmtTime(Date.parse(t.eta), tz);
      await notify(db, t.member_id, "trip_check", "Bien arrivé ?", `Ton trajet « Je rentre » est encore ouvert (arrivée prévue vers ${at}).`, "#/leaving",
        { arrival_id: t.id, eta: new Date(t.eta).toISOString() });
      report.trips++;
    }
  }
  // The plan of the family's risks: a measure due in 7 days, then on the day; the quarterly review. Words that say
  // nothing (a push shows on a locked screen): the detail is in the app.
  if (at(cfg.morning, "07:30")) {
    const due = await db.all(`select id, owner_ids, due_date::text as due from public.risk_mitigations
      where deleted_at is null and status in ('a_faire', 'en_cours') and due_date in ($1::date, $2::date)`, [today, addDays(today, 7)]);
    for (const d of due) {
      for (const m of members.filter((x) => mine(x, d.owner_ids))) {
        if (await once(db, `risk-due:${d.id}:${d.due}:${m.id}`)) {
          await notify(db, m.id, "reminder", RISK_NOTICES.title, d.due === today ? RISK_NOTICES.dueToday : RISK_NOTICES.dueSoon, "#/risques/plan");
          report.risks++;
        }
      }
    }
    if (quarterlyReviewDay(today) && cfg.risk_review !== false) {
      for (const m of members) if (await once(db, `risk-review:${today}:${m.id}`)) { await notify(db, m.id, "reminder", RISK_NOTICES.reviewTitle, RISK_NOTICES.review, "#/risques/registre"); report.risks++; }
    }
  }
  if (at(cfg.evening, "20:00")) {
    for (const m of members) {
      const ch = chores.filter((c) => c.assignee_ids.includes(m.id));
      if (ch.length && await once(db, `evening:${today}:${m.id}`)) { await notify(db, m.id, "reminder", "Encore à faire", ch.map((c) => c.title).join(", "), "#/chores", { occurrence_ids: ch.map((c) => c.id) }); report.evening++; }
    }
  }
  // Each person may choose their own lead (Réglages); the household's is the default
  const before = Number(cfg.event_minutes_before ?? 60), lead = (m: Member) => eventLead(prefs.get(m.id), before);
  const longest = Math.max(0, ...members.map(lead));
  if (longest > 0) {
    const soon = await db.all(`select id, title, location, starts_at, participant_ids, caregiver_ids from public.events
      where deleted_at is null and status = 'confirmed' and not all_day and kind <> 'birthday'
        and starts_at > now() and starts_at <= now() + make_interval(mins => $1::int)`, [longest]);
    for (const e of soon) {
      const left = (Date.parse(e.starts_at) - now) / 60000;
      for (const m of members.filter((x) => mine(x, [...e.participant_ids, ...e.caregiver_ids]) && left <= lead(x))) {
        if (await once(db, `event:${e.id}:${e.starts_at}:${m.id}`)) {
          await notify(db, m.id, "reminder", `${fmtTime(Date.parse(e.starts_at), tz)} · ${e.title}`, e.location ? e.location.split("\n")[0] : "Bientôt", `#/event/${e.id}`, { event_id: e.id });
          report.events++;
        }
      }
    }
  }
  return report;
}

Deno.serve(async (req: Request) => {
  const pre = preflight(req);
  if (pre) return pre;
  await rememberFunctionsUrl(db, env);
  if (req.method === "GET") return json({ key: (await vapid(db)).publicKey });
  const body = await req.json().catch(() => ({}));
  if (body.task === "action") {
    const { status, ...answer } = await act(db, String(body.token || ""), String(body.action || ""));
    return json(answer, status);
  }
  if (body.task === "test") {
    const who = await memberFromToken(req, db, env);
    if (!who) return json({ error: "auth" }, 401);
    return json(await sendPush(db, [who.member.id], { title: "Hestia", body: "Les notifications fonctionnent.", url: "#/settings", tag: "test" }, subject()));
  }
  if (!(await isInternal(req, db))) return json({ error: "auth" }, 401);
  if (body.task === "push" && typeof body.notification_id === "string") return json(await push(body.notification_id));
  if (body.task === "reminders") return json(await reminders());
  return json({ error: "task" }, 400);
});
export { uuids };
