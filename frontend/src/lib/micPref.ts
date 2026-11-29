// Which mic the speak box uses: the phone's own speech recognition ("phone"), or the Wispr Flow
// app ("wispr"). Wispr Flow on Android is a floating bubble (an accessibility service) that types
// into the focused text box; other apps can't start its recording, so in "wispr" mode our mic
// button puts the cursor in the speak box (Wispr's bubble attaches there) and says "tap the
// bubble". Whatever Wispr types opens the entry card by itself (CaptureCard's dictation check).
// Saved per phone in localStorage.

import { useSyncExternalStore } from "react";

import { isNativeApp } from "./native";

export type MicPref = "phone" | "wispr";
const KEY = "galla.mic";
const listeners = new Set<() => void>();

/**
 * The saved choice, else the default: Wispr in the Android app (the shop phone has Wispr Flow),
 * the phone/browser mic on the website (judges and laptops may not have Wispr; their mic must work).
 */
export function getMicPref(): MicPref {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // Storage blocked: fall through to the default.
  }
  if (saved === "wispr" || saved === "phone") return saved;
  return isNativeApp() ? "wispr" : "phone";
}

export function setMicPref(pref: MicPref) {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
  listeners.forEach((l) => l());
}

export function useMicPref(): MicPref {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getMicPref,
    () => "phone",
  );
}

// The speak box is being used for Wispr Flow right now (tapped with Wispr on, until it loses
// focus). Hands-free mode pauses meanwhile, so Wispr's bubble gets the mic (one app at a time).
let wisprActive = false;
const activeListeners = new Set<() => void>();

export function setWisprActive(on: boolean) {
  if (wisprActive === on) return;
  wisprActive = on;
  activeListeners.forEach((l) => l());
}

export function useWisprActive(): boolean {
  return useSyncExternalStore(
    (l) => {
      activeListeners.add(l);
      return () => activeListeners.delete(l);
    },
    () => wisprActive,
    () => false,
  );
}
