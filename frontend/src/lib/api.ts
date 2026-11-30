"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { identityHeaders } from "./identity";

/** Retry timing when the server can't be reached: 2 s, 4 s, 8 s … then every 15 s. */
export const RETRY_FIRST_MS = 2000;
export const RETRY_MAX_MS = 15000;
export const nextRetry = (ms: number) => Math.min(ms * 2, RETRY_MAX_MS);

/** Worth trying again: no connection at all (status 0) or the server/proxy failing (5xx). */
export function isRetryable(e: unknown): boolean {
  const status = (e as { status?: number })?.status;
  return status === 0 || (typeof status === "number" && status >= 500);
}

export async function getJSON<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { cache: "no-store", headers: await identityHeaders() });
  } catch (e) {
    // No network / server unreachable.
    throw Object.assign(new Error((e as Error).message || "Network error"), { status: 0 });
  }
  if (!res.ok) {
    // statusText is empty over HTTP/2: an empty message showed nothing and left a skeleton forever.
    let detail = res.statusText || `Error ${res.status}`;
    try {
      const d = (await res.json()).detail;
      detail = typeof d === "string" ? d : (d?.detail ?? detail);
    } catch {
      // Body wasn't JSON; keep the status text.
    }
    throw Object.assign(new Error(detail), { status: res.status });
  }
  return res.json() as Promise<T>;
}

export function patchJSON<T>(path: string, body: unknown): Promise<T> {
  return postJSON<T>(path, body, "PATCH");
}

export async function postJSON<T>(path: string, body: unknown, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(await identityHeaders()) },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = res.statusText || `Error ${res.status}`;
    let extra: { code?: string; info?: unknown } = {};
    try {
      const j = await res.json();
      if (typeof j.detail === "string") detail = j.detail;
      else if (j.detail && typeof j.detail === "object") {
        // Structured refusals ({code, detail, ...}): keep the code so screens can react to it.
        detail = typeof j.detail.detail === "string" ? j.detail.detail : detail;
        extra = { code: j.detail.code, info: j.detail };
      }
    } catch {
      // Body wasn't JSON; keep the status text.
    }
    throw Object.assign(new Error(detail), extra);
  }
  return res.json() as Promise<T>;
}

/**
 * Tiny fetch hook: { data, error, loading, reload, setData }.
 * path null = don't fetch yet; a new `key` (e.g. who is signed in) fetches again.
 */
export function useApi<T>(path: string | null, key?: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // Server unreachable or failing: try again by itself, waiting longer each time (up to 15 s).
  const retryIn = useRef(RETRY_FIRST_MS);

  useEffect(() => {
    if (path === null) return;
    let live = true;
    let timer = 0;
    getJSON<T>(path)
      .then((d) => {
        if (!live) return;
        retryIn.current = RETRY_FIRST_MS;
        setData(d);
        setError(null);
      })
      .catch((e: Error) => {
        if (!live) return;
        setError(e.message);
        if (isRetryable(e)) {
          timer = window.setTimeout(() => setTick((x) => x + 1), retryIn.current);
          retryIn.current = nextRetry(retryIn.current);
        }
      });
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [path, tick, key]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading: !data && !error, reload, setData };
}
