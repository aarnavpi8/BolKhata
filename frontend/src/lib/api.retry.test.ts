import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isRetryable, nextRetry, useApi } from "./api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reaching the server again", () => {
  it("keeps trying when the server is down, and recovers by itself", async () => {
    vi.useFakeTimers();
    let up = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (!up) throw new TypeError("Failed to fetch");
        return Response.json({ ok: true });
      }),
    );
    const { result } = renderHook(() => useApi<{ ok: boolean }>("/api/health"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(result.current.error).toBeTruthy();
    up = true; // the laptop server comes back
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(result.current.data).toEqual({ ok: true });
    expect(result.current.error).toBeNull();
  });

  it("retries only no-connection and server errors, waiting longer each time", () => {
    expect(isRetryable({ status: 0 })).toBe(true);
    expect(isRetryable({ status: 502 })).toBe(true);
    expect(isRetryable({ status: 422 })).toBe(false); // a real "no" from the server: don't hammer it
    expect(nextRetry(2000)).toBe(4000);
    expect(nextRetry(12000)).toBe(15000);
  });
});
