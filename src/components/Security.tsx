// Réglages › Sécurité: an authenticator app as a second factor (TOTP, Supabase Auth). Once it is on, the password alone
// opens nothing, here or through the database (private.mfa_ok); the building's books ask for it (private.is_adult_2fa).
import { Archive, Copy, ExternalLink, KeyRound, ShieldCheck } from "lucide-react";
import { MIN_PASSPHRASE } from "@shared/backup.ts";
import { download, lastBackup, makeBackup } from "../lib/backup";
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { Field, Sheet, toast } from "./ui";

type Factor = { id: string; friendly_name?: string; created_at: string };
type Enrolling = { id: string; qr: string; secret: string; uri: string };

export function TwoFactorCard() {
  const [factor, setFactor] = useState<Factor | null | undefined>(undefined); // undefined: not known yet
  const [enrolling, setEnrolling] = useState<Enrolling | null>(null);
  const load = async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    setFactor(error ? undefined : ((data?.totp[0] as Factor | undefined) ?? null));
  };
  useEffect(() => { void load(); }, []);

  const start = async () => {
    // A setup left halfway would block a new one with the same name
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Hestia" });
    if (error || !data) return toast(`Impossible : ${error?.message ?? "réponse vide"}`);
    setEnrolling({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri });
  };
  const stop = async () => {
    if (!factor || !confirm("Désactiver la double authentification ? Le mot de passe seul suffira de nouveau, et la comptabilité de l'immeuble se fermera.")) return;
    const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (error) return toast(`Impossible : ${error.message}`);
    await supabase.auth.refreshSession();
    toast("Double authentification désactivée");
    void load();
  };

  return (
    <div className="card col">
      <div className="row"><ShieldCheck /><span className="grow"><b>Double authentification</b><div className="small muted">
        {factor === undefined ? "État inconnu (hors ligne ?)."
          : factor ? `Activée le ${new Date(factor.created_at).toLocaleDateString("fr-CA", { dateStyle: "long" })} : un code de ton application est demandé à chaque connexion.`
          : "Désactivée : le mot de passe seul ouvre ton compte."}</div></span>
        {factor === null && <button className="btn small primary" onClick={start}>Activer</button>}
        {factor && <button className="btn small" onClick={stop}>Désactiver</button>}
      </div>
      <Link className="btn small" to="/acces"><KeyRound />Journal des accès</Link>
      {factor === null && <span className="small muted">Avec une application d'authentification (Google Authenticator, 1Password, Authy…). Elle sera exigée pour la comptabilité de l'immeuble.</span>}
      {enrolling && <EnrollSheet enrolling={enrolling} onClose={(done) => { setEnrolling(null); if (!done) void supabase.auth.mfa.unenroll({ factorId: enrolling.id }); void load(); }} />}
    </div>
  );
}

function EnrollSheet({ enrolling, onClose }: { enrolling: Enrolling; onClose: (done: boolean) => void }) {
  const [code, setCode] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const verify = async () => {
    setBusy(true); setError("");
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrolling.id, code: code.replace(/\s/g, "") });
    setBusy(false);
    if (error) return setError("Code incorrect ou expiré. Prends le code affiché maintenant.");
    toast("Double authentification activée");
    onClose(true);
  };
  return (
    <Sheet title="Activer la double authentification" onClose={() => onClose(false)}
      footer={<button className="btn primary" disabled={busy || code.replace(/\s/g, "").length !== 6} onClick={verify}>{busy ? "Vérification…" : "Activer"}</button>}>
      <p>1. Dans ton application d'authentification, ajoute un compte en lisant ce code.</p>
      <img src={enrolling.qr} alt="Code QR à lire avec l'application d'authentification" width={200} height={200} className="qr" />
      <p className="small muted">Sur ce téléphone même, ou sans appareil photo : ouvre directement l'application, ou copie la clé pour la coller dans l'application (compte « avec une clé », type « basé sur le temps »).</p>
      <div className="row wrap">
        <a className="btn" href={enrolling.uri}><ExternalLink />Ouvrir dans l'application</a>
        <button className="btn" onClick={() => void copyText(enrolling.secret).then((ok) => toast(ok ? "Clé copiée" : "Copie impossible : touche la clé pour la sélectionner"))}><Copy />Copier la clé</button>
      </div>
      <code className="totp-key" aria-label="Clé de configuration">{groups(enrolling.secret)}</code>
      <Field label="2. Le code à six chiffres affiché par l'application">
        <input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
      {error && <p style={{ color: "var(--danger)" }}>{error}</p>}
      <p className="small muted">Tes autres appareils demanderont le code dans l'heure. Garde l'application sur un deuxième appareil, ou note la clé en lieu sûr : sans elle, il faudra désactiver la double authentification depuis Supabase.</p>
    </Sheet>
  );
}

// Read in fours, like the apps show it; the apps ignore the spaces when the key is typed, and the copy has none
const groups = (key: string) => key.replace(/(.{4})(?=.)/g, "$1 ");

// The clipboard API is refused outside a secure context and in some in-app browsers: fall back to a hidden selection
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

// Réglages › Sécurité › Sauvegarde chiffrée: the family's data in one file only the passphrase opens (src/lib/backup.ts).
// The free Supabase plan keeps no backup: a monthly one, on a trusted computer and a second copy elsewhere.
export function BackupCard() {
  const [open, setOpen] = useState(false), [pass, setPass] = useState(""), [again, setAgain] = useState("");
  const [step, setStep] = useState<string | null>(null), [aal2, setAal2] = useState<boolean | null>(null);
  const last = lastBackup(), days = last ? Math.floor((Date.now() - Date.parse(last)) / 864e5) : null;
  useEffect(() => { void supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => setAal2(data?.currentLevel === "aal2"), () => setAal2(false)); }, []);
  const short = pass.length < MIN_PASSPHRASE, differ = pass !== again;
  const go = async () => {
    try {
      const { data } = await supabase.auth.getUser();
      download(await makeBackup(pass, data.user?.email ?? null, setStep));
      toast("Sauvegarde téléchargée"); setOpen(false); setPass(""); setAgain("");
    } catch (e) {
      toast(`Sauvegarde impossible : ${(e as Error).message}`);
    } finally { setStep(null); }
  };
  return (
    <div className="card col">
      <div className="row"><Archive /><span className="grow"><b>Sauvegarde chiffrée</b><div className="small muted">
        {last ? `Dernière sauvegarde depuis cet appareil : ${days === 0 ? "aujourd'hui" : `il y a ${days} jour${days! > 1 ? "s" : ""}`}.` : "Aucune sauvegarde depuis cet appareil."}
      </div></span>{!open && <button className={`btn small ${!last || days! > 30 ? "primary" : ""}`} onClick={() => setOpen(true)}>Sauvegarder</button>}</div>
      {last && days! > 30 && !open && <span className="tag warn" style={{ alignSelf: "flex-start" }}>Plus d'un mois : à refaire</span>}
      {open && <>
        <p className="small muted">Toutes les données que tu peux lire, dans un fichier chiffré à garder sur un ordinateur de confiance, avec une
          copie ailleurs (clé USB, autre disque). Sans la phrase de passe, personne ne peut l'ouvrir, nous non plus : note-la ailleurs que le fichier.
          Pour l'ouvrir : <code>node scripts/backup-open.mjs</code>.</p>
        {aal2 === false && <p className="small" style={{ color: "var(--warn)" }}>Sans la double authentification, la comptabilité de l'immeuble ne sera pas dans la sauvegarde.</p>}
        <Field label="Phrase de passe" hint={`${MIN_PASSPHRASE} caractères au moins ; une phrase de quelques mots est plus sûre et plus facile à retenir.`}>
          <input className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
        <Field label="La même, encore une fois"><input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn grow" disabled={!!step} onClick={() => setOpen(false)}>Annuler</button>
          <button className="btn primary grow" disabled={short || differ || !!step || !navigator.onLine} onClick={() => void go()}>
            {step ?? (!navigator.onLine ? "Hors ligne" : short ? "Phrase trop courte" : differ ? "Les deux diffèrent" : "Télécharger")}</button>
        </div>
      </>}
    </div>
  );
}
