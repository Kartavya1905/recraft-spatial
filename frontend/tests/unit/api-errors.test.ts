import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("API client errors (QA D-03)", () => {
  it("a request that never answers ends with a TIMEOUT error instead of hanging", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_r, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    const p = api.catalog().catch((e) => e);
    await vi.advanceTimersByTimeAsync(90_001);
    const err = await p;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("TIMEOUT");
  });

  it("a network failure is a NETWORK error with status 0", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    const err = await api.catalog().catch((e) => e);
    expect(err).toMatchObject({ status: 0, code: "NETWORK" });
  });

  it("server errors keep their status and code, so the studio can tell a lost project (404) from an outage", async () => {
    const reply = (status: number, code: string) =>
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code, message: "m" } }), { status })));
    vi.stubGlobal("fetch", reply(404, "PROJECT_NOT_FOUND"));
    expect(await api.getProject("p", "t").catch((e) => e)).toMatchObject({ status: 404, code: "PROJECT_NOT_FOUND" });
    vi.stubGlobal("fetch", reply(429, "RATE_LIMITED"));
    expect(await api.getProject("p", "t").catch((e) => e)).toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });
});
