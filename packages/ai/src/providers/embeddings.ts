import OpenAI from "openai";
import type { EmbedProvider, EmbedResult } from "./types";

/** Hosted embeddings (ADR-005 default candidate: text-embedding-3-small at 1536 dimensions). */
export class OpenAIEmbedProvider implements EmbedProvider {
  readonly name = "openai";

  constructor(private readonly client: Pick<OpenAI, "embeddings"> = new OpenAI()) {}

  async embed(model: string, texts: string[], dimensions: number): Promise<EmbedResult> {
    const response = await this.client.embeddings.create({ model, input: texts, dimensions });
    const vectors = [...response.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    return { vectors, inputTokens: response.usage?.prompt_tokens ?? 0 };
  }
}

/**
 * DEVELOPMENT AND TESTS ONLY. Deterministic "embeddings" from hashed word unigrams and
 * bigrams: no network, no key, no cost. Similar wording gives similar vectors, so the
 * pipeline, storage and hybrid search can run end to end locally and in CI. Retrieval
 * quality is far below a real model; never enable it in production (AI_EMBED_PROVIDER).
 */
export class LocalHashEmbedProvider implements EmbedProvider {
  readonly name = "local";

  async embed(_model: string, texts: string[], dimensions: number): Promise<EmbedResult> {
    return {
      vectors: texts.map((t) => hashEmbed(t, dimensions)),
      inputTokens: texts.reduce((n, t) => n + Math.ceil(t.length / 4), 0),
    };
  }
}

export function hashEmbed(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const add = (feature: string, weight: number) => {
    const h = fnv1a(feature);
    vector[h % dimensions]! += (h & 0x80000000 ? -1 : 1) * weight;
  };
  for (let i = 0; i < words.length; i++) {
    add(stem(words[i]!), 1);
    if (i > 0) add(stem(words[i - 1]!) + " " + stem(words[i]!), 0.5);
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((v) => v / norm);
}

/** Crude suffix stripping so "cells"/"cell" and "reacting"/"react" share features. */
function stem(word: string): string {
  return word.length > 4 ? word.replace(/(ing|ed|es|s)$/, "") : word;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
