// Says to the server that a sensitive screen was opened (the access log, Réglages › Sécurité). The server stamps who,
// when and from which device; the app only names the screen. Offline or in the demo, nothing is said: a witness, not a gate.
import { useEffect } from "react";
import { useSession } from "./session";
import { supabase } from "./supabase";

export type Area = "risques" | "cadeaux" | "trajets" | "immeuble" | "acces" | "journal" | "sauvegarde";

export function useLogAccess(area: Area, what?: string | null) {
  const { demo, me } = useSession();
  useEffect(() => {
    if (demo || !me || !navigator.onLine) return;
    void supabase.rpc("log_access", { p_area: area, p_what: what ?? null }).then(() => {}, () => {});
  }, [demo, me?.id, area, what]);
}
