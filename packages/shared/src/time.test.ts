import { describe, expect, it } from "vitest";
import { calendarDaysUntil, daysUntil, isValidTimeZone, zonedWallTimeToUtc } from "./time";

describe("zonedWallTimeToUtc", () => {
  it("handles UTC", () => {
    expect(zonedWallTimeToUtc("2027-01-14", "23:59", "UTC").toISOString()).toBe("2027-01-14T23:59:00.000Z");
  });

  it("handles winter and summer time in London", () => {
    expect(zonedWallTimeToUtc("2027-01-14", "09:00", "Europe/London").toISOString()).toBe("2027-01-14T09:00:00.000Z");
    expect(zonedWallTimeToUtc("2027-07-14", "09:00", "Europe/London").toISOString()).toBe("2027-07-14T08:00:00.000Z");
  });

  it("handles zones ahead of and behind UTC", () => {
    expect(zonedWallTimeToUtc("2027-01-14", "23:59", "Asia/Karachi").toISOString()).toBe("2027-01-14T18:59:00.000Z");
    expect(zonedWallTimeToUtc("2027-01-14", "23:59", "America/New_York").toISOString()).toBe("2027-01-15T04:59:00.000Z");
  });
});

describe("isValidTimeZone", () => {
  it("accepts IANA zones and rejects junk", () => {
    expect(isValidTimeZone("Europe/London")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });
});

describe("daysUntil", () => {
  it("rounds up partial days", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(daysUntil(new Date("2027-01-02T00:00:00Z"), now)).toBe(1);
    expect(daysUntil(new Date("2027-01-10T12:00:00Z"), now)).toBe(9);
    expect(daysUntil(new Date("2026-12-31T12:00:00Z"), now)).toBe(-1);
  });
});

describe("calendarDaysUntil", () => {
  it("counts calendar days in the learner's timezone, not 24-hour blocks", () => {
    const deadline = zonedWallTimeToUtc("2027-01-14", "23:59", "Europe/London");
    expect(calendarDaysUntil(deadline, "Europe/London", new Date("2027-01-14T20:00:00Z"))).toBe(0);
    expect(calendarDaysUntil(deadline, "Europe/London", new Date("2027-01-13T23:30:00Z"))).toBe(1);
    expect(calendarDaysUntil(deadline, "Europe/London", new Date("2027-01-05T08:00:00Z"))).toBe(9);
    expect(calendarDaysUntil(deadline, "Europe/London", new Date("2027-01-15T00:30:00Z"))).toBe(-1);
  });

  it("uses the learner's date when it differs from UTC", () => {
    const deadline = zonedWallTimeToUtc("2027-01-14", "23:59", "Asia/Karachi");
    // 20:00 UTC on the 13th is already 01:00 on the 14th in Karachi.
    expect(calendarDaysUntil(deadline, "Asia/Karachi", new Date("2027-01-13T20:00:00Z"))).toBe(0);
  });
});
