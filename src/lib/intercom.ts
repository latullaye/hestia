// The intercom on the device: listen (the browser's speech recognition, in French), ask (the "intercom" function, which
// lets Claude act with the tools), speak the answer. Where speech recognition does not exist, the keyboard's microphone
// does the job: the sentence is typed or dictated in the text field.
import { store } from "./store";
import { callFunction } from "./supabase";

const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
export const canListen = () => !!SR;

export type Listening = { stop: () => void };
export function listen(on: { interim: (text: string) => void; final: (text: string) => void; error: (why: "denied" | "network" | "silence" | "other") => void }): Listening | null {
  if (!SR) return null;
  const rec = new SR();
  rec.lang = "fr-CA"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  let heard = "", done = false;
  rec.onresult = (e: any) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) heard += t; else interim += t;
    }
    on.interim((heard + " " + interim).trim());
  };
  rec.onerror = (e: any) => {
    if (done || e.error === "aborted") return;
    if (e.error === "no-speech") return; // onend says "silence"
    done = true;
    on.error(e.error === "not-allowed" || e.error === "service-not-allowed" ? "denied" : e.error === "network" ? "network" : "other");
  };
  rec.onend = () => { if (done) return; done = true; if (heard.trim()) on.final(heard.trim()); else on.error("silence"); };
  try { rec.start(); } catch { return null; }
  return { stop: () => { try { rec.stop(); } catch { /* already stopped */ } } };
}

// A longer dictation (an inventory while walking around the house): goes on through the silences until stopped, or after
// two long silences in a row. Listens sentence by sentence, starting again after each one: the browser's own
// "continuous" mode repeats what it heard on Android.
export function dictate(on: { text: (text: string) => void; end: (why: "denied" | "network" | "silence" | "other" | null) => void }): Listening | null {
  let heard = "", silences = 0, stopped = false, current: Listening | null = null, partial = "";
  const join = (more: string) => [heard, more].filter(Boolean).join(", ");
  const finish = (why: Parameters<typeof on.end>[0]) => { if (stopped) return; stopped = true; on.end(why); };
  const again = () => {
    partial = "";
    current = listen({
      interim: (t) => { if (!stopped) { partial = t; on.text(join(t)); } },
      final: (t) => { if (stopped) return; heard = join(t); partial = ""; silences = 0; on.text(heard); if (!stopped) next(); },
      error: (why) => { if (stopped) return; if (why === "silence" && ++silences < 2) next(); else finish(why === "silence" && heard ? null : why); },
    });
    if (!current) finish("other");
  };
  const next = () => setTimeout(() => { if (!stopped) again(); }, 150); // the recogniser must have let go of the microphone
  again();
  // What was being said when stopped is kept: the interim words are already on the screen
  return current ? { stop: () => { if (stopped) return; if (partial) on.text(join(partial)); finish(null); current?.stop(); } } : null;
}

export type Turn = { role: "user" | "assistant"; text: string };
export type Answer = { reply: string; changed: boolean; error?: string | null };
export async function ask(text: string, history: Turn[], actingMemberId: string | null, inventoryPlaceId?: string): Promise<Answer> {
  if (store.status.demo) {
    await new Promise((r) => setTimeout(r, 700));
    return { reply: "En démonstration, l'interphone n'agit pas. Dans la vraie app, je l'aurais fait : « " + text + " ».", changed: false };
  }
  if (!navigator.onLine) return { reply: "Pas de réseau : l'interphone a besoin d'internet.", changed: false, error: "offline" };
  try {
    const out = await callFunction<Answer>("intercom", { text, history, acting_member_id: actingMemberId, inventory_place_id: inventoryPlaceId });
    if (out.changed) void store.sync();
    return out;
  } catch (e) {
    return { reply: "L'interphone ne répond pas pour le moment.", changed: false, error: (e as Error).message };
  }
}

export function speak(text: string) {
  if (!("speechSynthesis" in window) || !text) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-CA";
    const voices = speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === "fr-CA") || voices.find((v) => v.lang.startsWith("fr")) || null;
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch { /* no voice on this device */ }
}
export const stopSpeaking = () => { try { speechSynthesis.cancel(); } catch { /* nothing to stop */ } };
