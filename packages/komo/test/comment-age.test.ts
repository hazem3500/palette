import { afterEach, describe, expect, it, vi } from "vitest";
import { age } from "../src/dom";

describe("comment age", () => {
  afterEach(() => vi.useRealTimers());
  const now = new Date(2026, 10, 29, 12).getTime();

  it("reads minutes, hours and days for the last week, then a date", () => {
    vi.useFakeTimers({ now });
    expect(age(now - 20_000)).toBe("Just now");
    expect(age(now - 5 * 60_000)).toBe("5m");
    expect(age(now - 3 * 3_600_000)).toBe("3h");
    expect(age(now - 2 * 86_400_000)).toBe("2d");
    expect(age(new Date(2026, 9, 4).getTime())).toBe(new Date(2026, 9, 4).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
    expect(age(new Date(2024, 2, 1).getTime())).toMatch(/2024/);
  });

  it("shows nothing for a missing or epoch timestamp instead of thousands of days", () => {
    vi.useFakeTimers({ now });
    expect(age(0)).toBe("");
    expect(age(1)).toBe("");
    expect(age(Number.NaN)).toBe("");
  });
});
