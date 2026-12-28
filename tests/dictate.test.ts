// The long dictation of the inventory, with a made-up speech recogniser: it goes on sentence after sentence.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const recs: any[] = [];
class FakeRecognition { onresult: any; onerror: any; onend: any; constructor() { recs.push(this); } start() {} stop() { this.onend?.(); } }
const says = (text: string, isFinal = true) => recs.at(-1).onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
let dictate: typeof import("../src/lib/intercom").dictate;

beforeAll(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { SpeechRecognition: FakeRecognition });
  vi.doMock("../src/lib/store", () => ({ store: {} }));
  vi.doMock("../src/lib/supabase", () => ({ callFunction: async () => ({}) }));
  ({ dictate } = await import("../src/lib/intercom"));
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("a long dictation", () => {
  it("joins the sentences, and keeps the one under way when stopped", () => {
    const texts: string[] = [], ends: unknown[] = [];
    const d = dictate({ text: (t) => texts.push(t), end: (w) => ends.push(w) })!;
    says("trois paquets de lingettes"); recs.at(-1).onend(); vi.advanceTimersByTime(200);
    recs.at(-1).onend(); vi.advanceTimersByTime(200); // one silence: it still listens
    says("plus de crème", false); d.stop();
    expect(texts.at(-1)).toBe("trois paquets de lingettes, plus de crème");
    expect(ends).toEqual([null]);
    const n = recs.length; vi.advanceTimersByTime(1000);
    expect(recs.length).toBe(n); // the microphone is let go
  });
  it("ends after two silences, and says when nothing was heard", () => {
    const ends: unknown[] = [];
    dictate({ text: () => {}, end: (w) => ends.push(w) });
    recs.at(-1).onend(); vi.advanceTimersByTime(200); recs.at(-1).onend();
    expect(ends).toEqual(["silence"]);
  });
});
