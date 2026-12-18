import { describe, expect, it } from "vitest";
import {
  conceptEditSchema,
  deadlineLabel,
  importanceLevel,
  safeFileName,
  spaceInputSchema,
  titleFromFileName,
} from "./index";

describe("spaceInputSchema", () => {
  it("accepts a minimal Space and treats blanks as unset", () => {
    expect(spaceInputSchema.parse({ title: " Biology ", goal: "", deadline: "", defaultIntent: "" })).toEqual({
      title: "Biology",
      memoryEnabled: false,
    });
  });
  it("rejects bad input with readable messages", () => {
    const r = spaceInputSchema.safeParse({ title: "", deadline: "next week", defaultIntent: "cram" });
    expect(r.success).toBe(false);
    const fields = r.error!.issues.map((i) => i.path[0]);
    expect(fields).toEqual(expect.arrayContaining(["title", "deadline", "defaultIntent"]));
  });
  it("reads the memory checkbox", () => {
    expect(spaceInputSchema.parse({ title: "x", memoryEnabled: "on" }).memoryEnabled).toBe(true);
  });
});

describe("concepts", () => {
  it("validates edits and maps importance", () => {
    expect(conceptEditSchema.parse({ name: "ATP", importance: "core", examCritical: "on" })).toEqual({
      name: "ATP",
      importance: "core",
      examCritical: true,
    });
    expect(importanceLevel(0.9)).toBe("core");
    expect(importanceLevel(0.3)).toBe("supporting");
  });
});

describe("labels and file names", () => {
  it("describes deadlines", () => {
    expect([deadlineLabel(5), deadlineLabel(1), deadlineLabel(0), deadlineLabel(-2)]).toEqual([
      "Deadline in 5 days",
      "Deadline tomorrow",
      "Deadline today",
      "Deadline passed",
    ]);
  });
  it("makes storage-safe names and readable titles", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("Lecture 3 – Cells (final).pdf")).toBe("Lecture-3-Cells-final.pdf");
    expect(safeFileName("....")).toBe("file");
    expect(titleFromFileName("lecture_03_cells.pdf")).toBe("lecture 03 cells");
  });
});
