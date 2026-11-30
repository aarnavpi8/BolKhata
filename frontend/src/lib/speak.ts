// Read-aloud (D7 option A): the browser's own speech synthesis, or the native Android voice
// inside the Capacitor app (Android's WebView has no speechSynthesis). No key.
// For people who find reading hard, every help text and tour step can be heard.
//
// Only one thing speaks at a time. Each readAloud() gets a token; the button that started it
// can stop it (when it closes, or is tapped again) without cutting off someone else's speech.

import { nativeSpeak, nativeStopSpeaking, nativeTtsAvailable } from "./native";

let current = 0; // token of whatever is speaking now (0 = nothing)
let lastToken = 0; // the last token handed out; never reused
let onEndCurrent: (() => void) | null = null;
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- held only so Chrome keeps it alive
let utterance: SpeechSynthesisUtterance | null = null;

// Some browsers fill the voice list only after "voiceschanged"; ask early so it's ready.
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", () => window.speechSynthesis.getVoices());
  } catch {
    /* no voices: readAloud still tries with the language alone */
  }
}

/** A voice for this exact language, then the same language anywhere ("hi_IN" counts too). */
function pickVoice(synth: SpeechSynthesis, lang: string): SpeechSynthesisVoice | null {
  const norm = (s: string) => s.replace("_", "-").toLowerCase();
  const want = norm(lang);
  const base = want.split("-")[0];
  const voices = synth.getVoices?.() ?? [];
  return (
    voices.find((v) => norm(v.lang) === want) ?? voices.find((v) => norm(v.lang).split("-")[0] === base) ?? null
  );
}

export function canSpeak(): boolean {
  if (typeof window === "undefined") return false;
  return nativeTtsAvailable() || "speechSynthesis" in window;
}

function finish(token: number) {
  if (token !== current) return;
  current = 0;
  utterance = null;
  const cb = onEndCurrent;
  onEndCurrent = null;
  cb?.();
}

/**
 * Speak `text` in `lang` (BCP-47, e.g. "hi-IN"). Stops anything already speaking.
 * Returns a token for stopSpeaking(); `onEnd` runs when this speech ends or is stopped.
 */
export function readAloud(text: string, lang: string, onEnd?: () => void): number {
  if (!canSpeak()) return 0;
  stopSpeaking();
  // A new number every time: `current` goes back to 0 when speech ends, so counting from it
  // gave every speech token 1, and a late "ended" from the previous one cut off the next.
  const token = (current = ++lastToken);
  onEndCurrent = onEnd ?? null;
  const clean = text.replace(/[“”"]/g, "");

  if (nativeTtsAvailable()) {
    nativeSpeak(clean, lang)
      .catch(() => {})
      .finally(() => finish(token));
    return token;
  }
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = lang;
  u.rate = 0.95;
  u.voice = pickVoice(synth, lang);
  u.onend = () => finish(token);
  u.onerror = () => finish(token);
  // Chrome lets an utterance be garbage-collected mid-speech (it goes silent, onend never
  // fires): keep a reference until it is done.
  utterance = u;
  // Chrome drops a speak() that comes right after cancel(), and can be stuck "paused" after
  // the tab was in the background. Resume, then speak on the next tick.
  synth.resume?.();
  window.setTimeout(() => {
    if (token !== current) return; // stopped or replaced meanwhile
    // The voice list loads late on first use: pick again now that it may be ready.
    if (!u.voice) u.voice = pickVoice(synth, lang);
    synth.speak(u);
  }, 60);
  return token;
}

/** Stop speaking. With a token, only if that speech is still the one playing. */
export function stopSpeaking(token?: number): void {
  if (token !== undefined && token !== current) return;
  const was = current;
  if (nativeTtsAvailable()) void nativeStopSpeaking();
  else if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  if (was) finish(was);
}

export function isSpeaking(token: number): boolean {
  return token !== 0 && token === current;
}
