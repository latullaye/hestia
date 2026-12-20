// Immeuble › TAL: the cases before the Tribunal administratif du logement, their parties and documents, and what is
// due next (_shared/tal.ts): deadlines that follow from the documents sent to the TAL, the hearing, reminders. The
// documents themselves stay where they are (a link): Hestia keeps no files.
import { CalendarArrowDown, ExternalLink, Paperclip, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { type Deadline, type TalCase, type TalDocument, type TalParty, TAL_CATEGORIES, caseDeadlines, deadlinesIcs, openDeadlines, talCategory } from "@shared/tal.ts";
import { Attachments } from "../components/Attachments";
import { Empty, Field, Sheet, toast } from "../components/ui";
import { Drill, booksPath } from "../lib/books-nav";
import { useHousehold, useTable, useToday } from "../lib/hooks";
import { store } from "../lib/store";

const KINDS = { fixation: "Fixation de loyer", non_paiement: "Non-paiement", reprise: "Reprise de logement", autre: "Autre" } as const;
const STATUS = { en_cours: "En cours", regle: "Réglé", decide: "Décidé", abandonne: "Abandonné" } as const;
const TAL_STATUS = { na: "Pas au TAL", transmis: "Transmis", accepte: "Accepté", rejete: "Rejeté" } as const;
const SIGNED = { na: "Sans objet", signe: "Signé", non: "Pas signé" } as const;
const STATES = { fait: "Fait", a_faire: "À faire", urgent: "Bientôt", en_retard: "En retard" } as const;
const safe = (url: string | null) => (url && /^https:\/\//i.test(url) ? url : null);

function useTal(buildingId: string) {
  const cases = useTable("tal_cases").filter((c) => c.building_id === buildingId).sort((a, b) => b.fixation_year - a.fixation_year);
  const parties = useTable("tal_parties"), documents = useTable("tal_documents"), reminders = useTable("tal_reminders");
  const units = useTable("building_units").filter((u) => u.building_id === buildingId), tenants = useTable("tenants").filter((t) => t.building_id === buildingId);
  return { cases, parties, documents, reminders, units, tenants };
}
type Tal = ReturnType<typeof useTal>;

function StateTag({ d }: { d: Deadline }) {
  const color = d.state === "en_retard" ? "var(--danger)" : d.state === "urgent" ? "var(--warn)" : undefined;
  return <span className="small" style={{ color, fontWeight: color ? 700 : undefined }}>{STATES[d.state]}</span>;
}

export function TalView({ buildingId }: { buildingId: string }) {
  const t = useTal(buildingId), { tz } = useHousehold(), today = useToday(tz);
  const [open, setOpen] = useState<Partial<TalCase> | null>(null);
  const upcoming = useMemo(() => openDeadlines(t.cases, t.parties, t.documents, t.reminders, today), [t.cases, t.parties, t.documents, t.reminders, today]);
  const name = (c: TalCase | undefined) => (c ? `${t.units.find((u) => u.id === c.unit_id)?.code ?? "?"} (${c.fixation_year})` : "?");
  const download = () => {
    const file = deadlinesIcs(upcoming.map((d, i) => ({ uid: `tal-${d.case_id}-${d.rule}-${d.party_id ?? d.reminder_id ?? i}`, due: d.due,
      title: `TAL ${name(t.cases.find((c) => c.id === d.case_id))} : ${d.label}` })));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file], { type: "text/calendar" })); a.download = `tal-echeances-${today}.ics`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <>
      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><b className="grow">À venir</b>
          {upcoming.length > 0 && <button className="btn small" onClick={download}><CalendarArrowDown />Calendrier</button>}</div>
        <div className="list flush">
          {upcoming.map((d, i) => (
            <button key={i} onClick={() => setOpen(t.cases.find((c) => c.id === d.case_id)!)}>
              <span className="small muted num" style={{ minWidth: 86 }}>{d.due}</span>
              <span className="grow">{d.label} <span className="small muted">· {name(t.cases.find((c) => c.id === d.case_id))}</span></span>
              <StateTag d={d} />
            </button>
          ))}
          {!upcoming.length && <Empty>Rien d'attendu dans les dossiers en cours.</Empty>}
        </div>
        <span className="small muted">Les échéances suivent les documents transmis au TAL : formulaire RN dans les 90 jours de la demande, preuve de
          notification à chaque défendeur dans les 45 jours de la demande, du formulaire RN et d'un amendement. « Bientôt » : dans les 21 jours.
          Le calendrier se télécharge sur l'appareil, avec des rappels 21, 14, 10 et 5 jours avant (rien ne va dans l'agenda de la famille).</span>
      </div>
      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><b className="grow">Dossiers</b>
          <button className="btn small" onClick={() => setOpen({ building_id: buildingId, unit_id: t.units.find((u) => !u.owner_occupied)?.id, fixation_year: Number(today.slice(0, 4)), kind: "fixation", status: "en_cours" })}><Plus />Dossier</button></div>
        <div className="list flush">
          {t.cases.map((c) => {
            const late = caseDeadlines(c, t.parties, t.documents, t.reminders, today).filter((d) => d.state === "en_retard" || d.state === "urgent").length;
            return (
              <button key={c.id} onClick={() => setOpen(c)}>
                <span className="col grow" style={{ alignItems: "flex-start", gap: 2 }}>
                  <span>Logement {name(c)}{c.case_number ? ` · ${c.case_number}` : ""}</span>
                  <span className="small muted">{KINDS[c.kind]} · {STATUS[c.status]}{c.hearing_on ? ` · audience le ${c.hearing_on}` : ""}</span>
                </span>
                {c.status === "en_cours" && late > 0 && <span className="small" style={{ color: "var(--warn)" }}>{late} à surveiller</span>}
              </button>
            );
          })}
          {!t.cases.length && <Empty>Aucun dossier.</Empty>}
        </div>
      </div>
      {open && <CaseSheet c={open} t={t} today={today} onClose={() => setOpen(null)} />}
    </>
  );
}

function CaseSheet({ c, t, today, onClose }: { c: Partial<TalCase>; t: Tal; today: string; onClose: () => void }) {
  const [f, setF] = useState<Partial<TalCase>>(c);
  const [doc, setDoc] = useState<Partial<TalDocument> | null>(null);
  const [party, setParty] = useState<Partial<TalParty> | null>(null);
  const [reminder, setReminder] = useState<{ due_on: string; description: string } | null>(null);
  const files = useTable("documents").filter((x) => !x.deleted_at && x.tal_document_id);
  const parties = t.parties.filter((p) => p.case_id === f.id), docs = t.documents.filter((d) => d.case_id === f.id)
    .sort((a, b) => (a.doc_date ?? a.transmitted_on ?? "").localeCompare(b.doc_date ?? b.transmitted_on ?? ""));
  const deadlines = f.id ? caseDeadlines(f as TalCase, t.parties, t.documents, t.reminders, today) : [];
  const ok = !!f.unit_id && !!f.fixation_year;
  const save = () => {
    store.put("tal_cases", { ...f, case_number: f.case_number?.trim() || null, tal_url: f.tal_url?.trim() || null, hearing_on: f.hearing_on || null, note: f.note?.trim() || null } as TalCase);
    toast(f.id ? "Dossier modifié" : "Dossier ajouté"); onClose();
  };
  return (
    <Sheet title={f.id ? `Dossier ${t.units.find((u) => u.id === f.unit_id)?.code ?? ""} (${f.fixation_year})` : "Nouveau dossier"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("tal_cases", f.id!); toast("Dossier retiré"); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!ok} onClick={save}>Enregistrer</button>
      </>}>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Logement"><select className="input" value={f.unit_id ?? ""} onChange={(e) => setF({ ...f, unit_id: e.target.value })}>
          {t.units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</select></Field>
        <Field label="Année de fixation"><input type="number" className="input" style={{ width: 100 }} value={f.fixation_year ?? ""} onChange={(e) => setF({ ...f, fixation_year: Number(e.target.value) })} /></Field>
        <Field label="Numéro"><input className="input" value={f.case_number ?? ""} onChange={(e) => setF({ ...f, case_number: e.target.value })} /></Field>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Genre"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as TalCase["kind"] })}>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="État"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TalCase["status"] })}>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Audience"><input type="date" className="input" value={f.hearing_on ?? ""} onChange={(e) => setF({ ...f, hearing_on: e.target.value || null })} /></Field>
      </div>
      <Field label="Lien vers le dossier au TAL"><input className="input" inputMode="url" value={f.tal_url ?? ""} onChange={(e) => setF({ ...f, tal_url: e.target.value })} placeholder="https://…" /></Field>
      <Field label="Note"><textarea className="input" rows={2} value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      {f.id && <>
        {deadlines.length > 0 && <div className="col" style={{ gap: 4 }}>
          <b>Échéances</b>
          {deadlines.map((d, i) => (
            <div key={i} className="row" style={{ gap: 8 }}>
              <span className="small num" style={{ minWidth: 86 }}>{d.due}</span><span className="grow small">{d.label}</span>
              {d.reminder_id && d.state !== "fait" && <button className="btn small" onClick={() => store.put("tal_reminders", { id: d.reminder_id, done_on: today })}>Fait</button>}
              <StateTag d={d} />
            </div>
          ))}
        </div>}
        {reminder ? (
          <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
            <Field label="Rappel le"><input type="date" className="input" value={reminder.due_on} onChange={(e) => setReminder({ ...reminder, due_on: e.target.value })} /></Field>
            <div className="grow"><Field label="Quoi"><input className="input" value={reminder.description} onChange={(e) => setReminder({ ...reminder, description: e.target.value })} /></Field></div>
            <button className="btn" disabled={!reminder.due_on || !reminder.description.trim()} onClick={() => {
              store.put("tal_reminders", { case_id: f.id!, due_on: reminder.due_on, description: reminder.description.trim(), done_on: null, note: null }); setReminder(null);
            }}>Ajouter</button>
          </div>
        ) : <button className="btn small" onClick={() => setReminder({ due_on: today, description: "" })}><Plus />Rappel</button>}

        <div className="col" style={{ gap: 4 }}>
          <div className="row"><b className="grow">Parties</b><button className="btn small" onClick={() => setParty({ case_id: f.id, role: "defendeur" })}><Plus />Partie</button></div>
          {parties.map((p) => <button key={p.id} className="tap small" style={{ textAlign: "left" }} onClick={() => setParty(p)}>{p.role === "demandeur" ? "Demandeur" : "Défendeur"} · {p.name}</button>)}
          {!parties.length && <span className="small muted">Aucune partie.</span>}
        </div>
        <div className="col" style={{ gap: 4 }}>
          <div className="row"><b className="grow">Documents</b><button className="btn small" onClick={() => setDoc({ case_id: f.id, category: "autre", direction: "envoye", signed: "na", tal_status: "na" })}><Plus />Document</button></div>
          {docs.map((d) => (
            <div key={d.id} className="row" style={{ gap: 8 }}>
              <button className="tap grow col" style={{ alignItems: "flex-start", gap: 2, textAlign: "left" }} onClick={() => setDoc(d)}>
                <span>{d.title}</span>
                <span className="small muted">{talCategory(d.category)}{d.party_id ? ` · ${parties.find((p) => p.id === d.party_id)?.name ?? ""}` : ""}{d.transmitted_on ? ` · transmis le ${d.transmitted_on}` : d.doc_date ? ` · ${d.doc_date}` : ""} · {TAL_STATUS[d.tal_status]}</span>
              </button>
              {files.filter((x) => x.tal_document_id === d.id).slice(0, 1).map((x) => <Drill key={x.id} to={booksPath.document(x.id)} className="icon-btn" title={`Ouvrir ${x.file_name}`}><Paperclip /></Drill>)}
              {safe(d.document_url) && <a className="icon-btn" href={safe(d.document_url)!} target="_blank" rel="noreferrer" aria-label={`Ouvrir ${d.title}`}><ExternalLink /></a>}
            </div>
          ))}
          {!docs.length && <span className="small muted">Aucun document.</span>}
        </div>
      </>}
      {doc && <DocumentSheet d={doc} parties={parties} buildingId={f.building_id!} onClose={() => setDoc(null)} />}
      {party && <PartySheet p={party} t={t} onClose={() => setParty(null)} />}
    </Sheet>
  );
}

function DocumentSheet({ d, parties, buildingId, onClose }: { d: Partial<TalDocument>; parties: TalParty[]; buildingId: string; onClose: () => void }) {
  const [f, setF] = useState<Partial<TalDocument>>({ ...d, title: d.title ?? "" });
  const set = (k: keyof TalDocument) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value || null });
  const save = () => {
    store.put("tal_documents", { ...f, title: f.title!.trim(), signatory: f.signatory?.trim() || null, tal_url: f.tal_url?.trim() || null,
      document_url: f.document_url?.trim() || null, note: f.note?.trim() || null } as TalDocument);
    toast(f.id ? "Document modifié" : "Document ajouté"); onClose();
  };
  return (
    <Sheet title={f.id ? f.title! : "Nouveau document"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("tal_documents", f.id!); onClose(); }}><Trash2 />Retirer</button>}
        <button className="btn primary grow" disabled={!f.title?.trim()} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Titre"><input className="input" value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Genre"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          {Object.entries(TAL_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Sens"><select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as TalDocument["direction"] })}>
          <option value="envoye">Envoyé</option><option value="recu">Reçu</option></select></Field>
      </div>
      {f.category?.startsWith("preuve_notif") && <Field label="Notifié à"><select className="input" value={f.party_id ?? ""} onChange={set("party_id")}>
        <option value="">Choisir</option>{parties.filter((p) => p.role === "defendeur").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Date du document"><input type="date" className="input" value={f.doc_date ?? ""} onChange={set("doc_date")} /></Field>
        <Field label="Signature"><select className="input" value={f.signed} onChange={(e) => setF({ ...f, signed: e.target.value as TalDocument["signed"] })}>
          {Object.entries(SIGNED).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {f.signed === "signe" && <Field label="Signé le"><input type="date" className="input" value={f.signed_on ?? ""} onChange={set("signed_on")} /></Field>}
      </div>
      {f.signed === "signe" && <Field label="Signé par"><input className="input" value={f.signatory ?? ""} onChange={set("signatory")} /></Field>}
      <div className="row wrap" style={{ gap: 8 }}>
        <Field label="Au TAL"><select className="input" value={f.tal_status} onChange={(e) => setF({ ...f, tal_status: e.target.value as TalDocument["tal_status"] })}>
          {Object.entries(TAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Transmis le" hint="C'est cette date qui fait courir ou respecte une échéance."><input type="date" className="input" value={f.transmitted_on ?? ""} onChange={set("transmitted_on")} /></Field>
      </div>
      {f.id ? <Attachments buildingId={buildingId} kind="tal" link={{ tal_document_id: f.id }} title={f.title || "Document du TAL"} date={f.doc_date} />
        : <span className="small muted">Enregistre le document pour y joindre son fichier.</span>}
      <Field label="Lien vers le fichier (ailleurs)"><input className="input" inputMode="url" value={f.document_url ?? ""} onChange={set("document_url")} placeholder="https://…" /></Field>
      <Field label="Lien au TAL"><input className="input" inputMode="url" value={f.tal_url ?? ""} onChange={set("tal_url")} placeholder="https://…" /></Field>
      <Field label="Note"><input className="input" value={f.note ?? ""} onChange={set("note")} /></Field>
    </Sheet>
  );
}

function PartySheet({ p, t, onClose }: { p: Partial<TalParty>; t: Tal; onClose: () => void }) {
  const [f, setF] = useState<Partial<TalParty>>({ ...p, name: p.name ?? "" });
  const save = () => { store.put("tal_parties", { ...f, name: f.name!.trim(), contact: f.contact?.trim() || null, tenant_id: f.tenant_id || null } as TalParty); onClose(); };
  return (
    <Sheet title={f.id ? f.name! : "Nouvelle partie"} onClose={onClose}
      footer={<>
        {f.id && <button className="btn danger" onClick={() => { store.remove("tal_parties", f.id!); onClose(); }}>Retirer</button>}
        <button className="btn primary grow" disabled={!f.name?.trim()} onClick={save}>Enregistrer</button>
      </>}>
      <Field label="Rôle"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as TalParty["role"] })}>
        <option value="demandeur">Demandeur</option><option value="defendeur">Défendeur</option></select></Field>
      <Field label="Locataire"><select className="input" value={f.tenant_id ?? ""} onChange={(e) => {
        const tn = t.tenants.find((x) => x.id === e.target.value); setF({ ...f, tenant_id: e.target.value || null, name: tn ? tn.name : f.name });
      }}><option value="">Aucun</option>{t.tenants.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Nom"><input className="input" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Coordonnées"><input className="input" value={f.contact ?? ""} onChange={(e) => setF({ ...f, contact: e.target.value })} /></Field>
    </Sheet>
  );
}
