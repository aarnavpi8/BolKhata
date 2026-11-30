"use client";

import { useEffect, useRef, useState } from "react";

import { useSpeech } from "@/hooks/useSpeech";
import { setMicPref, setWisprActive, useMicPref } from "@/lib/micPref";

import { LANGS as APP_LANGS } from "@/lib/i18n";
import type { Command, Item, PartyBalance } from "@/lib/types";

import { Magnetic, Spotlight } from "./interactive";
import { useLang } from "./language";
import { useAppConfig } from "./auth";
import { VoiceSuggestions } from "./VoiceSuggestions";
import { HelpTip } from "./HelpTip";

// Dictation apps (Wispr Flow's bubble on Android) insert a phrase at once: at least this many
// characters in one change, then this long without more changes, and the card opens by itself.
export const DICTATION_MIN_CHARS = 8;
export const DICTATION_SETTLE_MS = 1500;

// Example sentences come from the chosen language (ex1..ex4).
export const EXAMPLE_KEYS = ["ex1", "ex2", "ex3", "ex4"] as const;

// Mic languages: every app language plus Urdu (all dictated by phone speech and Wispr Flow).
// The row scrolls sideways on small phones.
const LANGS = [
  { code: "hi-IN", label: "हिं" },
  { code: "en-IN", label: "EN" },
  { code: "mr-IN", label: "मरा" },
  { code: "gu-IN", label: "ગુ" },
  { code: "pa-IN", label: "ਪੰ" },
  { code: "bn-IN", label: "বাং" },
  { code: "or-IN", label: "ଓଡ଼ି" },
  { code: "ta-IN", label: "த" },
  { code: "te-IN", label: "తె" },
  { code: "kn-IN", label: "ಕ" },
  { code: "ml-IN", label: "മ" },
  { code: "ur-IN", label: "اُر" },
];

/**
 * The capture box (engine step 1). Wispr Flow types into it; the mic uses browser speech.
 * `onSubmit` receives the text; understanding it is flow 1's job.
 */
export function CaptureCard({
  onSubmit,
  onCommand,
  parties = [],
  items = [],
  micPresses = 0,
  listenOnOpen = false,
}: {
  onSubmit: (text: string) => void;
  /** Goes up by one each time the big mic button in the bottom bar is pressed. */
  micPresses?: number;
  /** Start listening as soon as the card appears (the speaking bubble). */
  listenOnOpen?: boolean;
  /** Run a voice command directly (from a suggestion or "Try saying" chip). */
  onCommand?: (command: Command, partyId?: number | null) => void;
  parties?: PartyBalance[];
  items?: Item[];
}) {
  const { t, lang: appLang } = useLang();
  const config = useAppConfig();
  const [text, setText] = useState("");
  // Mic language starts from the app language; the chips below can switch it per entry.
  const [lang, setLang] = useState(APP_LANGS.find((l) => l.code === appLang)?.speech ?? "hi-IN");
  const typing = useRef<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const speech = useSpeech(setText, lang, !!config?.wispr_configured);
  // "Wispr" mic mode: our mic button hands over to the Wispr Flow app's bubble (lib/micPref.ts).
  const micPref = useMicPref();
  // Wispr mode: other apps can't open Wispr's bubble (Android shows it only after the shopkeeper
  // taps a text box), so a mic press just brings the speak box into view; the box itself says
  // "Tap here, then use the Wispr bubble".
  const askWispr = () => {
    area.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  };

  // When the mic stops (and Wispr has finished writing), open the entry card by itself.
  const busy = speech.listening || speech.transcribing;
  const wasBusy = useRef(false);
  const latest = useRef({ text, onSubmit });
  useEffect(() => {
    latest.current = { text, onSubmit };
  });
  useEffect(() => {
    if (wasBusy.current && !busy && latest.current.text.trim() && !speech.error) {
      latest.current.onSubmit(latest.current.text.trim());
    }
    wasBusy.current = busy;
  }, [busy, speech.error]);

  // In the speaking bubble, the big mic button in the bottom bar works like this card's mic
  // button: tap to start, tap to stop.
  // Start from the current count so a fresh card (after an entry is saved) doesn't start by itself.
  const handledPresses = useRef(micPresses);
  const latestSpeech = useRef(speech);
  const latestPref = useRef(micPref);
  const latestAsk = useRef(askWispr);
  useEffect(() => {
    latestSpeech.current = speech;
    latestPref.current = micPref;
    latestAsk.current = askWispr;
  });
  useEffect(() => {
    if (micPresses === handledPresses.current) return;
    handledPresses.current = micPresses;
    if (latestPref.current === "wispr") return latestAsk.current();
    const mic = latestSpeech.current;
    if (!mic.supported || mic.transcribing) return;
    if (mic.listening) mic.stop();
    else mic.start();
  }, [micPresses]);

  useEffect(() => {
    if (!listenOnOpen) return;
    if (latestPref.current === "wispr") latestAsk.current();
    else if (latestSpeech.current.supported) latestSpeech.current.start();
  }, [listenOnOpen]);

  // Tapping an example "types" it in, so it feels like dictation.
  const typeIn = (sample: string) => {
    if (typing.current) window.clearInterval(typing.current);
    let i = 0;
    setText("");
    typing.current = window.setInterval(() => {
      i += 1;
      setText(sample.slice(0, i));
      if (i >= sample.length && typing.current) {
        window.clearInterval(typing.current);
        typing.current = null;
        area.current?.focus();
      }
    }, 18);
  };

  const submit = () => {
    const t = text.trim();
    if (t) onSubmit(t);
  };

  // Wispr Flow on the phone (its floating bubble) and other dictation apps drop a whole phrase
  // into the box at once. When that happens, wait for them to finish, then understand it by
  // itself, as if the mic had been used. Letter-by-letter typing never auto-submits.
  const dictated = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (dictated.current) window.clearTimeout(dictated.current);
      setWisprActive(false);
    },
    [],
  );
  const onType = (next: string) => {
    const added = next.length - text.length;
    setText(next);
    if (dictated.current) window.clearTimeout(dictated.current);
    dictated.current = null;
    if (added >= DICTATION_MIN_CHARS && /\s/.test(next.trim()) && !busy) {
      dictated.current = window.setTimeout(() => {
        dictated.current = null;
        const t = latest.current.text.trim();
        setWisprActive(false);
        if (t) latest.current.onSubmit(t);
      }, DICTATION_SETTLE_MS);
    }
  };

  return (
    <Spotlight
      as="section"
      aria-labelledby="capture-label"
      className="animate-rise rounded-[28px] border border-line bg-surface p-4 shadow-sm [animation-delay:80ms]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <label id="capture-label" htmlFor="capture" className="text-lg font-bold text-ink-950">
            {t("speakOrType")}
          </label>
          <HelpTip title="speakOrType" body="helpCapture" />
        </span>
        <div className="flex min-w-0 max-w-full items-center gap-1.5">
        <div className="no-scrollbar flex min-w-0 overflow-x-auto rounded-full bg-surface-2 p-0.5 text-xs font-semibold" aria-label="Bhasha">
          {LANGS.map((l) => (
            <button
              key={l.code}
              type="button"
              aria-pressed={lang === l.code}
              onClick={() => setLang(l.code)}
              className={`min-h-8 min-w-8 shrink-0 rounded-full px-2 py-1 transition ${
                lang === l.code ? "bg-brand-600 text-white" : "text-muted hover:text-ink-900"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
          {/* Wispr Flow app on the phone: our mic hands over to its bubble. Kept outside the
              scrolling language row so it's always visible. */}
          <button
            type="button"
            aria-pressed={micPref === "wispr"}
            onClick={() => {
              setMicPref(micPref === "wispr" ? "phone" : "wispr");
              if (speech.listening) speech.stop();
            }}
            className={`min-h-8 shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
              micPref === "wispr" ? "bg-brand-600 text-white" : "bg-surface-2 text-muted hover:text-ink-900"
            }`}
          >
            Wispr
          </button>
        </div>
      </div>

      <div className="relative mt-3">
        <textarea
          ref={area}
          id="capture"
          value={text}
          onChange={(e) => onType(e.target.value)}
          // Using Wispr: hands-free pauses while the box is in use, so Wispr's bubble gets the mic.
          onFocus={() => micPref === "wispr" && setWisprActive(true)}
          onBlur={() => setWisprActive(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          rows={3}
          placeholder={micPref === "wispr" ? t("wisprPlaceholder") : t("ex1")}
          className={`w-full resize-none rounded-2xl border-2 bg-background p-4 pr-10 text-xl text-ink-950 placeholder:text-muted transition focus:border-iris-500 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-iris-500/15 ${micPref === "wispr" ? "border-iris-500/60" : "border-line"}`}
        />
        {text && (
          <button
            type="button"
            aria-label={t("clear")}
            onClick={() => setText("")}
            className="absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-surface-2 text-muted transition hover:bg-line hover:text-ink-950"
          >
            ×
          </button>
        )}
      </div>

      <div className="reveal-stagger mt-2 flex flex-wrap gap-2">
        {EXAMPLE_KEYS.map((k) => t(k)).map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => typeIn(ex)}
            className="max-w-full rounded-2xl border border-line bg-background px-3 py-2 text-left text-sm text-ink-800 transition hover:-translate-y-0.5 hover:border-iris-500 hover:bg-iris-100 active:translate-y-0"
          >
            {ex}
          </button>
        ))}
      </div>

      {onCommand && <VoiceSuggestions text={text} parties={parties} items={items} onCommand={onCommand} />}

      <div className="mt-3 flex items-center gap-3">
        {speech.supported && micPref !== "wispr" && (
          <Magnetic>
            <button
              type="button"
              aria-label={speech.listening ? t("stopListening") : t("holdToSpeak")}
              aria-pressed={speech.listening}
              onClick={speech.listening ? speech.stop : speech.start}
              disabled={speech.transcribing}
              className={`relative grid size-14 place-items-center rounded-full text-2xl transition active:scale-95 ${
                speech.listening
                  ? "bg-money-out text-white"
                  : "bg-iris-100 text-ink-900 hover:bg-iris-300"
              }`}
            >
              {speech.listening && (
                <span aria-hidden className="animate-ring absolute inset-0 rounded-full bg-money-out" />
              )}
              <span className="relative">{speech.listening ? <StopIcon /> : <MicIcon />}</span>
            </button>
          </Magnetic>
        )}
        <Magnetic strength={0.15} className="flex flex-1">
          <button
            type="button"
            disabled={!text.trim()}
            onClick={submit}
            className="group min-h-14 w-full rounded-2xl bg-brand-600 text-lg font-semibold text-white shadow-lg shadow-brand-600/20 transition hover:bg-brand-500 hover:shadow-xl active:scale-[0.98] disabled:bg-line disabled:text-muted disabled:shadow-none"
          >
            {t("next")} <span className="inline-block transition group-hover:translate-x-1 group-disabled:translate-x-0">→</span>
          </button>
        </Magnetic>
      </div>
      {speech.error && <p role="status" className="mt-2 text-sm text-pending">{t(speech.error)}</p>}
      {speech.listening && <p className="mt-2 text-sm text-ink-700">{t("listening")}</p>}
      {speech.transcribing && (
        <p role="status" className="mt-2 flex items-center gap-2 text-sm text-ink-700">
          <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-iris-500 border-t-transparent" />
          {t("transcribing")}
        </p>
      )}
      {speech.engine === "wispr" && !speech.listening && !speech.transcribing && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-iris-500">
          <span aria-hidden className="size-1.5 rounded-full bg-iris-500" /> {t("wisprOn")}
        </p>
      )}
    </Spotlight>
  );
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  );
}
