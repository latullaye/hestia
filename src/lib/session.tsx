// Who is using the app: the signed-in member (an adult on their phone, or the kiosk's own account), or the demo family.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { demoTables } from "./demo";
import { useMembers, useSyncStatus } from "./hooks";
import { store } from "./store";
import { forgetDocuments } from "./documents";
import { supabase } from "./supabase";
import type { Member } from "./types";

type Session = {
  loading: boolean;
  signedIn: boolean;
  demo: boolean;
  me: Member | null;            // the member behind the account (null: account not linked to the family yet)
  isKiosk: boolean;             // the account is a shared device
  isAdult: boolean;
  needsCode: boolean;           // signed in with the password, but the account has a second factor still to give
  acting: Member | null;        // on the kiosk: who is touching the screen, when they said so
  setActing: (m: Member | null) => void;
  email: string | null;
  signOut: () => Promise<void>;
};
const Ctx = createContext<Session>(null as unknown as Session);
export const useSession = () => useContext(Ctx);

// "?demo" (or "?demo=kiosk") in the address: a fictional family, nothing leaves the page.
// "?demo=snapshot": the rows given in window.__HESTIA_SNAPSHOT__, nothing leaves the page either: how the TV poster is
// drawn by the scheduled workflow (scripts/poster.mjs), with the family's rows of the moment, without signing in.
export const demoMode = () => new URLSearchParams(location.search).get("demo");

export function SessionProvider({ children }: { children: ReactNode }) {
  const demo = demoMode();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsCode, setNeedsCode] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const members = useMembers();
  const status = useSyncStatus();

  useEffect(() => {
    if (demo !== null) {
      const snapshot = demo === "snapshot" ? (window as { __HESTIA_SNAPSHOT__?: Parameters<typeof store.initDemo>[0] }).__HESTIA_SNAPSHOT__ : null;
      store.initDemo(snapshot ?? demoTables());
      setUserId(snapshot ? "poster" : demo === "kiosk" ? "demo-kiosk" : "demo-adult");
      setLoading(false);
      return;
    }
    // An account with a second factor opens nothing on the password alone: the database would answer as to a stranger
    const codeMissing = async () => {
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      return !!data && data.nextLevel === "aal2" && data.currentLevel !== "aal2";
    };
    const start = async (id: string | null, mail: string | null) => {
      setUserId(id); setEmail(mail);
      if (!id) { setNeedsCode(false); setLoading(false); return; }
      if (await codeMissing()) { setNeedsCode(true); setLoading(false); return; }
      setNeedsCode(false);
      void store.init(id).finally(() => setLoading(false));
    };
    supabase.auth.getSession().then(({ data }) => start(data.session?.user.id ?? null, data.session?.user.email ?? null));
    // (Supabase must not be called from inside its own callback: hence the timeouts)
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const id = session?.user.id ?? null, mail = session?.user.email ?? null;
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "MFA_CHALLENGE_VERIFIED") setTimeout(() => void start(id, mail));
      // A second factor added from another device: this one asks for the code at its next token (within the hour)
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") setTimeout(() => void codeMissing().then((m) => m && setNeedsCode(true)));
    });
    return () => sub.subscription.unsubscribe();
  }, [demo]);

  const me = useMemo(() => members.all.find((m) => m.auth_user_id === userId) ?? null, [members, userId]);
  const acting = (actingId && members.byId.get(actingId)) || null;
  const isKiosk = me?.role === "device";
  // Every write carries its author: the adult, or on the kiosk the person picked (else the server names the kiosk)
  store.actorId = isKiosk ? acting?.id ?? null : me?.id ?? null;

  // On the kiosk, "who is there" is forgotten after two minutes
  useEffect(() => {
    if (!actingId || !isKiosk) return;
    const t = setTimeout(() => setActingId(null), 2 * 60 * 1000);
    return () => clearTimeout(t);
  }, [actingId, isKiosk]);

  const value: Session = {
    // (an account waiting for its code has no local copy yet: the store is not ready, and must not hold the screen)
    loading: loading || (!!userId && !needsCode && !status.ready),
    signedIn: !!userId, demo: demo !== null, me, isKiosk, isAdult: me?.role === "adult", needsCode, acting,
    setActing: (m) => setActingId(m?.id ?? null), email,
    signOut: async () => { await supabase.auth.signOut(); await store.clear(); await forgetDocuments(); setUserId(null); setNeedsCode(false); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
