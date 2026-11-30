"use client";

import { useAuth } from "@/components/auth";
import { Dashboard } from "@/components/Dashboard";
import { DesktopFrame } from "@/components/DesktopFrame";
import { useLang } from "@/components/language";
import { LanguagePicker } from "@/components/LanguagePicker";
import { LoginScreen } from "@/components/LoginScreen";
import { SetupScreen } from "@/components/SetupScreen";
import { useApi } from "@/lib/api";

/** The server couldn't be reached at start: we keep trying by ourselves; "Try now" skips the wait. */
function Reconnecting({ seconds, onRetry }: { seconds: number; onRetry: () => void }) {
  const { t } = useLang();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <span aria-hidden className="size-10 animate-spin rounded-full border-4 border-iris-300 border-t-brand-600" />
      <p role="status" className="text-lg font-semibold text-ink-950">
        {t("serverRetry", { s: seconds })}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-12 rounded-2xl bg-brand-600 px-6 font-semibold text-white shadow-lg transition hover:bg-brand-500 active:scale-95"
      >
        {t("tryNow")}
      </button>
    </main>
  );
}

function Loading() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-5">
      <div className="skeleton h-12 w-2/3 rounded-2xl" />
      <div className="skeleton h-64 rounded-[28px]" />
      <div className="skeleton h-48 rounded-[28px]" />
    </main>
  );
}

// First open: pick a language -> sign in (only if Firebase keys are set) -> set up the shop
// (only on a new install) -> the dashboard.
export default function Home() {
  const { status, user, retryIn, retryNow } = useAuth();
  const { ready, chosen } = useLang();
  // Ask only once we know who this is; ask again when the account changes (each has its own shop).
  const setup = useApi<{ has_shop: boolean }>(status === "loading" ? null : "/api/setup", `${status}:${user?.uid ?? ""}`);

  if (!ready) return <Loading />;
  if (!chosen) return <LanguagePicker />; // full screen, no desktop side panel
  if (status === "loading" && retryIn !== null) return <Reconnecting seconds={retryIn} onRetry={retryNow} />;
  if (status === "loading") return <Loading />;
  if (status === "signed-out")
    return (
      <DesktopFrame>
        <LoginScreen />
      </DesktopFrame>
    );
  // Keyed by who is signed in: signing in from the account menu must open that account's shop,
  // not keep the guest shop's name, khata and item ids on screen while saves go to the other one.
  if (setup.error) return <Dashboard key={user?.uid ?? "guest"} />; // backend unreachable: the dashboard shows the error
  if (!setup.data) return <Loading />;
  if (!setup.data.has_shop)
    return (
      <DesktopFrame>
        <SetupScreen onDone={() => setup.setData({ has_shop: true })} />
      </DesktopFrame>
    );
  return <Dashboard key={user?.uid ?? "guest"} />;
}
