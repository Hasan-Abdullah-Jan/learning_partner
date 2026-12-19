import { readFileSync } from "node:fs";
import { ROUTING_YAML } from "../src/routing.generated";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  AiAbortedError,
  AiCallFailedError,
  BudgetExceededError,
  LocalTextProvider,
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
  it("embeds the current routing.yaml (run gen:routing after editing it)", () => {
    const yaml = readFileSync(new URL("../routing.yaml", import.meta.url), "utf8");
    expect(ROUTING_YAML, "routing.generated.ts is stale: run pnpm --filter @lp/ai gen:routing").toBe(yaml);
  });

  it("loads routing.yaml and maps every task to a tier", () => {
    expect(routing.tasks["ingest.extractConcepts"]).toEqual({ tier: "main" });
    expect(routing.tasks["companion.turn"]).toEqual({ tier: "main", effort: "medium" });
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

    await expect(gateway.generateObject("ingest.extractConcepts", task, { userId: "u1" })).resolves.toEqual({
      answer: "42",
    });
    expect(text.calls[0]!.model).toBe("claude-opus-5-5");
    expect(meter).toHaveBeenCalledOnce();
    const record = meter.mock.calls[0]![0];
    expect(record).toMatchObject({
      userId: "u1",
      task: "ingest.extractConcepts",
      tier: "main",
      status: "ok",
      promptVersion: "1.0.0",
    });
    // 1000 input × $4/M + 200 output × $20/M
    expect(record.costUsd).toBeCloseTo(0.008, 6);
  });

  it("falls back on refusal and on provider errors", async () => {
    const meter = vi.fn<(r: UsageRecord) => void>();
    const refusal = fakeText([{ object: null, stopReason: "refusal" }, { object: { answer: "fallback" } }]);
    const gateway = new Gateway({ routing, text: { anthropic: refusal }, embed: {}, meter });
    await expect(gateway.generateObject("ingest.extractConcepts", task, { userId: null })).resolves.toEqual({
      answer: "fallback",
    });
    expect(refusal.calls.map((c) => c.model)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(meter.mock.calls.map((c) => c[0].status)).toEqual(["refusal", "ok"]);

    const failing = fakeText([new Error("overloaded"), new Error("still overloaded")]);
    const g2 = new Gateway({ routing, text: { anthropic: failing }, embed: {} });
    await expect(g2.generateObject("ingest.extractConcepts", task, { userId: null })).rejects.toBeInstanceOf(
      AiCallFailedError,
    );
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
    const gateway = new Gateway({
      routing,
      text: {},
      embed: { local: new LocalHashEmbedProvider() },
      meter,
      embedOverride: "local",
    });
    const texts = Array.from({ length: 200 }, (_, i) => `passage ${i}`);
    const { vectors, model } = await gateway.embed("ingest.embedChunks", texts, { userId: null });
    expect(model).toBe("local/hash-v1");
    expect(vectors).toHaveLength(200);
    expect(vectors[0]).toHaveLength(1536);
    expect(meter).toHaveBeenCalledTimes(3); // batches of 96
  });

  it("does not silently fall back to the development embedder", async () => {
    const gateway = new Gateway({ routing, text: {}, embed: { local: new LocalHashEmbedProvider() } });
    await expect(gateway.embed("ingest.embedChunks", ["x"], { userId: null })).rejects.toBeInstanceOf(
      AiNotConfiguredError,
    );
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
  const req = {
    task: "t",
    model: "claude-opus-5-5",
    system: "s",
    messages: [{ role: "user" as const, content: "u" }],
    schema,
    maxTokens: 100,
  };

  it("sends a structured-output request with server-side fallback and treats refusals as no object", async () => {
    const parse = vi
      .fn()
      .mockResolvedValueOnce({
        stop_reason: "end_turn",
        model: "claude-opus-5-5",
        content: [],
        parsed_output: { answer: "ok" },
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 },
      })
      .mockResolvedValueOnce({
        stop_reason: "refusal",
        model: "claude-opus-5-5",
        content: [],
        parsed_output: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      });
    const provider = new AnthropicProvider({ beta: { messages: { parse } } } as never);

    const ok = await provider.generateObject({ ...req, cacheSystem: true, effort: "low" });
    expect(ok).toMatchObject({ object: { answer: "ok" }, inputTokens: 100, cachedInputTokens: 90, outputTokens: 5 });
    const request = parse.mock.calls[0]![0];
    expect(request).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 100,
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
    expect(request.system).toEqual([{ type: "text", text: "s", cache_control: { type: "ephemeral" } }]);
    expect(request.messages).toEqual([{ role: "user", content: "u" }]);
    expect(request.output_config.format).toBeDefined();
    expect(request.output_config.effort).toBe("low");

    const refused = await provider.generateObject(req);
    expect(refused.object).toBeNull();
    expect(refused.stopReason).toBe("refusal");
  });

  it("streams text deltas and parses the object from every text block", async () => {
    const events = [
      { type: "message_start", message: { usage: { input_tokens: 50 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: '{"answer":' } },
      { type: "content_block_delta", delta: { type: "text_delta", text: '"hi"}' } },
    ];
    const stream = {
      async *[Symbol.asyncIterator]() {
        yield* events;
      },
      finalMessage: async () => ({
        stop_reason: "end_turn",
        model: "claude-opus-4-8",
        // A mid-stream server-side fallback splits the text around a fallback block.
        content: [{ type: "text", text: '{"answer":' }, { type: "fallback" }, { type: "text", text: '"hi"}' }],
        usage: { input_tokens: 50, output_tokens: 4 },
      }),
    };
    const provider = new AnthropicProvider({ beta: { messages: { stream: () => stream } } } as never);
    const deltas: string[] = [];
    const result = await provider.streamObject(req, { onDelta: (t) => deltas.push(t) });
    expect(deltas.join("")).toBe('{"answer":"hi"}');
    expect(result).toMatchObject({
      object: { answer: "hi" },
      servedBy: "claude-opus-4-8",
      inputTokens: 50,
      outputTokens: 4,
    });
  });
});

describe("Gateway budgets and streaming", () => {
  const budgetRouting = {
    ...routing,
    budgets: { dailyUsdPerUser: 1, degradeAtFraction: 0.8, degradeTo: { main: "fast" as const } },
  };

  it("moves to a cheaper tier past the threshold and stops at the budget", async () => {
    const text = fakeText([{ object: { answer: "cheap" } }]);
    let spent = 0.85;
    const gateway = new Gateway({
      routing: budgetRouting,
      text: { anthropic: text },
      embed: {},
      spend: async () => spent,
    });
    const out = await gateway.generateObjectWithMeta("companion.turn", task, { userId: "u1" });
    expect(out).toMatchObject({
      object: { answer: "cheap" },
      tier: "fast",
      degraded: true,
      model: "anthropic/claude-haiku-5-5",
    });

    spent = 1.2;
    const fresh = new Gateway({
      routing: budgetRouting,
      text: { anthropic: text },
      embed: {},
      spend: async () => spent,
    });
    await expect(fresh.generateObject("companion.turn", task, { userId: "u1" })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    // Jobs with no learner (userId null) are not limited.
    await expect(fresh.budgetStatus("u1")).resolves.toMatchObject({ exhausted: true });
  });

  it("applies the task's effort from routing.yaml", async () => {
    const text = fakeText([{ object: { answer: "x" } }]);
    const gateway = new Gateway({ routing, text: { anthropic: text }, embed: {} });
    await gateway.generateObject("companion.route", task, { userId: null });
    expect(text.calls[0]).toMatchObject({ model: "claude-haiku-5-5", effort: "low", task: "companion.route" });
  });

  it("restarts the stream on the fallback model when the primary fails mid-output", async () => {
    let call = 0;
    const provider: TextProvider = {
      name: "anthropic",
      generateObject: async () => {
        throw new Error("unused");
      },
      async streamObject<T>(_r: ObjectRequest<T>, h: { onDelta: (t: string) => void }) {
        call++;
        h.onDelta('{"answer":"par');
        if (call === 1) throw new Error("connection reset");
        h.onDelta('tial"}');
        return {
          object: { answer: "partial" } as T,
          stopReason: "end_turn",
          inputTokens: 1,
          outputTokens: 1,
          cachedInputTokens: 0,
        };
      },
    };
    const meter = vi.fn<(r: UsageRecord) => void>();
    const gateway = new Gateway({ routing, text: { anthropic: provider }, embed: {}, meter });
    let buffer = "";
    const restarts = vi.fn(() => (buffer = ""));
    const out = await gateway.streamObject(
      "companion.turn",
      task,
      { userId: null },
      { onDelta: (t) => (buffer += t), onRestart: restarts },
    );
    expect(out.model).toBe("anthropic/claude-sonnet-5-5");
    expect(restarts).toHaveBeenCalledOnce();
    expect(buffer).toBe('{"answer":"partial"}');
    expect(meter.mock.calls.map((c) => c[0].status)).toEqual(["error", "ok"]);
  });

  it("meters a cancelled stream and does not fall back", async () => {
    const provider: TextProvider = {
      name: "anthropic",
      generateObject: async () => {
        throw new Error("unused");
      },
      async streamObject() {
        throw new AiAbortedError({ inputTokens: 1000, outputTokens: 10 });
      },
    };
    const meter = vi.fn<(r: UsageRecord) => void>();
    const gateway = new Gateway({ routing, text: { anthropic: provider }, embed: {}, meter });
    await expect(
      gateway.streamObject("companion.turn", task, { userId: null }, { onDelta: () => {} }),
    ).rejects.toBeInstanceOf(AiAbortedError);
    expect(meter).toHaveBeenCalledOnce();
    expect(meter.mock.calls[0]![0]).toMatchObject({ status: "cancelled", inputTokens: 1000 });
  });

  it("routes every text task to the development provider when told to, and only where it has a handler", async () => {
    const local = new LocalTextProvider({ "companion.route": () => ({ answer: "dev" }) }, 0);
    const gateway = new Gateway({ routing, text: { local }, embed: {}, textOverride: "local" });
    expect(gateway.canRun("companion.route")).toBe(true);
    expect(gateway.canRun("ingest.extractConcepts")).toBe(false);
    await expect(gateway.generateObject("companion.route", task, { userId: null })).resolves.toEqual({ answer: "dev" });
  });
});

describe("extractConcepts", () => {
  const passages = [
    {
      chunkId: "c1",
      headingPath: ["Cells", "Energy"],
      content:
        "Mitochondria are the sites of cellular respiration. They produce ATP through oxidative phosphorylation.",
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
            {
              name: "Ghost",
              definition: "x",
              passage: 7,
              quote: "Mitochondria are the sites",
              importance: 0.5,
              prerequisites: [],
            },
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
    expect(text.calls[0]!.messages[0]!.content).toContain('<passage number="1" section="Cells › Energy">');
  });

  it("findVerbatim tolerates whitespace and typographic quotes but not paraphrase", () => {
    const passage = "Newton’s second law states that force equals mass times acceleration.";
    expect(findVerbatim(passage, "Newton's second law states that force")).toBe(
      "Newton’s second law states that force",
    );
    expect(findVerbatim(passage, "force is mass times acceleration")).toBeNull();
    expect(findVerbatim(passage, "law")).toBeNull();
  });
});
