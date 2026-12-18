import { describe, expect, it } from "vitest";
import { onboardingSchema, spaceTitleFromGoal } from "./onboarding";

describe("onboardingSchema", () => {
  it("requires the age attestation", () => {
    const r = onboardingSchema.safeParse({ timezone: "Europe/London" });
    expect(r.success).toBe(false);
  });

  it("accepts a fully skipped form apart from the attestation", () => {
    const r = onboardingSchema.parse({
      ageConfirmed: "on",
      goal: "  ",
      deadline: "",
      background: "",
      teachingPreference: "",
      companionName: "",
      timezone: "",
    });
    expect(r).toEqual({ ageConfirmed: "on", timezone: "UTC" });
  });

  it("parses a complete form", () => {
    const r = onboardingSchema.parse({
      ageConfirmed: "on",
      goal: "Pass Econometrics II",
      deadline: "2027-01-14",
      background: "some",
      teachingPreference: "examples_first",
      companionName: " Ada ",
      timezone: "Europe/London",
    });
    expect(r.companionName).toBe("Ada");
    expect(r.deadline).toBe("2027-01-14");
  });

  it("rejects unknown enum values and bad dates", () => {
    expect(onboardingSchema.safeParse({ ageConfirmed: "on", background: "guru" }).success).toBe(false);
    expect(onboardingSchema.safeParse({ ageConfirmed: "on", deadline: "14/01/2027" }).success).toBe(false);
    expect(onboardingSchema.safeParse({ ageConfirmed: "on", deadline: "2027-13-45" }).success).toBe(false);
  });
});

describe("spaceTitleFromGoal", () => {
  it("uses short goals as-is without trailing punctuation", () => {
    expect(spaceTitleFromGoal("Pass Econometrics II.")).toBe("Pass Econometrics II");
  });

  it("truncates long goals at a word boundary", () => {
    const t = spaceTitleFromGoal(
      "Understand Bayesian inference well enough to explain priors, likelihoods and posteriors to my study group",
    );
    expect(t.length).toBeLessThanOrEqual(61);
    expect(t.endsWith("…")).toBe(true);
  });

  it("falls back for blank goals", () => {
    expect(spaceTitleFromGoal("   ")).toBe("My first Space");
  });
});
