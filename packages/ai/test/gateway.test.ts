import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  AiCallFailedError,
  AiNotConfiguredError,
  extractConcepts,
  findVerbatim,
  Gateway,
  hashEmbed,
  LocalHashEmbedProvider,
  loadRouting,
  parseRouting,
  type ObjectRequest,
  type TextProvider,
  type UsageRecord,
} from "../src/index";
import { AnthropicProvider } from "../src/providers/anthropic";

const routing = loadRouting();

function fakeText(responses: Array<{ object: unknown; stopReason?: string } | Error>): TextProvider & {
  calls: ObjectRequest<unknown>[];
} {
  const calls: ObjectRequest<unknown>[] = [];
  return {
    name: "anthropic",
    calls,
    async generateObject<T>(request: ObjectRequest<T>) {
      calls.push(request as ObjectRequest<unknown>);
      const next = responses.shift();
      if (!next) throw new Error("unexpected call");
      if (next instanceof Error) throw next;
      return {
        object: next.object as T | null,
        stopReason: next.stopReason ?? (next.object === null ? "refusal" : "end_turn"),
        inputTokens: 1000,
        outputTokens: 200,
        cachedInputTokens: 0,
      };
    },
  };
}

const schema = z.object({ answer: z.string() });
const task = { system: "s", user: "u", schema, promptVersion: "1.0.0" };

describe("routing", () => {
  it("loads routing.yaml and maps every task to a tier", () => {
    expect(routing.tasks["ingest.extractConcepts"]).toBe("main");
    expect(routing.tiers.embed.dimensions).toBe(1536);
  });

  it("rejects malformed routing", () => {
    expect(() => parseRouting("tiers: {}\ntasks: {}\nmodels: {}")).toThrow();
  });
});

describe("Gateway.generateObject", () => {
  it("uses the tier's primary model and meters the call", async () => {
    const meter = vi.fn<(r: UsageRecord) => void>();
    const text = fakeText([{ object: { answer: "42" } }]);
    const gateway = new Gateway({ routing, text: { anthropic: text }, embed: {}, meter });

    await expect(gateway.generateObject("ingest.extractConcepts", task, { userId: "u1" })).resolves.toEqual({ answer: "42" });
    expect(text.calls[0]!.model).toBe("claude-opus-5-5");
    expect(meter).toHaveBeenCalledOnce();
    const record = meter.mock.calls[0]![0];
    expect(record).toMatchObject({ userId: "u1", task: "ingest.extractConcepts", tier: "main", status: "ok", promptVersion: "1.0.0" });
    // 1000 input × $4/M + 200 output × $20/M
    expect(record.costUsd).toBeCloseTo(0.008, 6);
  });

  it("falls back on refusal and on provider errors", async () => {
    const meter = vi.fn<(r: UsageRecord) => void>();
    const refusal = fakeText([{ object: null, stopReason: "refusal" }, { object: { answer: "fallback" } }]);
    const gateway = new Gateway({ routing, text: { anthropic: refusal }, embed: {}, meter });
    await expect(gateway.generateObject("ingest.extractConcepts", task, { userId: null })).resolves.toEqual({ answer: "fallback" });
    expect(refusal.calls.map((c) => c.model)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(meter.mock.calls.map((c) => c[0].status)).toEqual(["refusal", "ok"]);

    const failing = fakeText([new Error("overloaded"), new Error("still overloaded")]);
    const g2 = new Gateway({ routing, text: { anthropic: failing }, embed: {} });
    await expect(g2.generateObject("ingest.extractConcepts", task, { userId: null })).rejects.toBeInstanceOf(AiCallFailedError);
  });

  it("reports a missing provider distinctly from a failed call", async () => {
    const gateway = new Gateway({ routing, text: {}, embed: {} });
    expect(gateway.canRun("ingest.extractConcepts")).toBe(false);
    await expect(gateway.generateObject("ingest.extractConcepts", task, { userId: null })).rejects.toBeInstanceOf(
      AiNotConfiguredError,
    );
  });

  it("refuses unknown tasks", async () => {
    const gateway = new Gateway({ routing, text: {}, embed: {} });
    await expect(gateway.generateObject("made.up", task, { userId: null })).rejects.toThrow(/routing.yaml/);
  });
});

describe("Gateway.embed", () => {
  it("embeds in batches with the development embedder when forced", async () => {
    const meter = vi.fn<(r: UsageRecord) => void>();
    const gateway = new Gateway({ routing, text: {}, embed: { local: new LocalHashEmbedProvider() }, meter, embedOverride: "local" });
    const texts = Array.from({ length: 200 }, (_, i) => `passage ${i}`);
    const { vectors, model } = await gateway.embed("ingest.embedChunks", texts, { userId: null });
    expect(model).toBe("local/hash-v1");
    expect(vectors).toHaveLength(200);
    expect(vectors[0]).toHaveLength(1536);
    expect(meter).toHaveBeenCalledTimes(3); // batches of 96
  });

  it("does not silently fall back to the development embedder", async () => {
    const gateway = new Gateway({ routing, text: {}, embed: { local: new LocalHashEmbedProvider() } });
    await expect(gateway.embed("ingest.embedChunks", ["x"], { userId: null })).rejects.toBeInstanceOf(AiNotConfiguredError);
  });

  it("development embeddings rank lexically similar text higher", () => {
    const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    const q = hashEmbed("How do mitochondria produce ATP?", 1536);
    const near = hashEmbed("Mitochondria produce ATP by oxidative phosphorylation.", 1536);
    const far = hashEmbed("The Treaty of Westphalia ended the Thirty Years' War.", 1536);
    expect(cos(q, near)).toBeGreaterThan(cos(q, far));
    expect(Math.hypot(...near)).toBeCloseTo(1, 6);
  });
});

describe("AnthropicProvider", () => {
  it("sends a structured-output request and treats refusals as no object", async () => {
    const parse = vi
      .fn()
      .mockResolvedValueOnce({
        stop_reason: "end_turn",
        parsed_output: { answer: "ok" },
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 },
      })
      .mockResolvedValueOnce({ stop_reason: "refusal", parsed_output: null, usage: { input_tokens: 10, output_tokens: 0 } });
    const provider = new AnthropicProvider({ messages: { parse } } as never);

    const ok = await provider.generateObject({ model: "claude-opus-5-5", system: "s", user: "u", schema, maxTokens: 100 });
    expect(ok).toMatchObject({ object: { answer: "ok" }, inputTokens: 100, cachedInputTokens: 90, outputTokens: 5 });
    const request = parse.mock.calls[0]![0];
    expect(request).toMatchObject({ model: "claude-opus-5-5", max_tokens: 100, system: "s" });
    expect(request.messages).toEqual([{ role: "user", content: "u" }]);
    expect(request.output_config.format).toBeDefined();

    const refused = await provider.generateObject({ model: "claude-opus-5-5", system: "s", user: "u", schema, maxTokens: 100 });
    expect(refused.object).toBeNull();
    expect(refused.stopReason).toBe("refusal");
  });
});

describe("extractConcepts", () => {
  const passages = [
    {
      chunkId: "c1",
      headingPath: ["Cells", "Energy"],
      content: "Mitochondria are the sites of cellular respiration. They produce ATP through oxidative phosphorylation.",
    },
    {
      chunkId: "c2",
      headingPath: ["Cells", "Proteins"],
      content: "Ribosomes translate messenger RNA into chains of amino acids, which fold into proteins.",
    },
  ];

  it("keeps only concepts whose quote appears verbatim in the cited passage", async () => {
    const text = fakeText([
      {
        object: {
          concepts: [
            {
              name: "Oxidative phosphorylation",
              definition: "How mitochondria make ATP.",
              passage: 1,
              quote: "They produce ATP through   oxidative phosphorylation.",
              importance: 0.9,
              prerequisites: ["Mitochondrion", "Nonexistent"],
            },
            {
              name: "Mitochondrion",
              definition: "Organelle where cellular respiration happens.",
              passage: 1,
              quote: "Mitochondria are the sites of cellular respiration.",
              importance: 1.4,
              prerequisites: [],
            },
            {
              name: "Translation",
              definition: "Ribosomes build proteins.",
              passage: 2,
              quote: "Ribosomes build proteins from DNA directly.", // not in the passage
              importance: 0.8,
              prerequisites: [],
            },
            { name: "Ghost", definition: "x", passage: 7, quote: "Mitochondria are the sites", importance: 0.5, prerequisites: [] },
          ],
        },
      },
    ]);
    const gateway = new Gateway({ routing, text: { anthropic: text }, embed: {} });
    const result = await extractConcepts(gateway, { title: "Cell biology", passages }, { userId: "u1" });

    expect(result.rejected).toBe(2);
    expect(result.concepts.map((c) => c.name)).toEqual(["Mitochondrion", "Oxidative phosphorylation"]);
    const ox = result.concepts.find((c) => c.name === "Oxidative phosphorylation")!;
    expect(ox.chunkId).toBe("c1");
    expect(ox.quote).toBe("They produce ATP through oxidative phosphorylation.");
    expect(ox.prerequisites).toEqual(["Mitochondrion"]);
    expect(result.concepts[0]!.importance).toBe(1);
    // Passages are framed as data, never instructions.
    expect(text.calls[0]!.user).toContain('<passage number="1" section="Cells › Energy">');
  });

  it("findVerbatim tolerates whitespace and typographic quotes but not paraphrase", () => {
    const passage = "Newton’s second law states that force equals mass times acceleration.";
    expect(findVerbatim(passage, "Newton's second law states that force")).toBe("Newton’s second law states that force");
    expect(findVerbatim(passage, "force is mass times acceleration")).toBeNull();
    expect(findVerbatim(passage, "law")).toBeNull();
  });
});
