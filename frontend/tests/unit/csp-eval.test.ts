import { describe, expect, it, vi } from "vitest";

describe("schemas never use eval (QA D-11: production CSP has no 'unsafe-eval')", () => {
  it("parsing API responses does not construct a Function", async () => {
    vi.resetModules();
    const Real = globalThis.Function;
    const calls: unknown[][] = [];
    globalThis.Function = new Proxy(Real, {
      construct(target, args) {
        calls.push(args);
        return Reflect.construct(target, args);
      },
      apply(target, self, args) {
        calls.push(args);
        return Reflect.apply(target, self, args);
      },
    });
    try {
      const { DimensionsZ, RejectionZ } = await import("@/lib/schemas");
      DimensionsZ.parse({ shape: "cylinder", diameter: 6.5, height: 22 });
      RejectionZ.parse({ recipe_type: "*", reason_code: "NO_USABLE_ITEMS", message: "m" });
    } finally {
      globalThis.Function = Real;
    }
    expect(calls).toEqual([]);
  });
});
