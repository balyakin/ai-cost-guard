import type { ModelPricing, Provider } from "./model-pricing.js";

const DEFAULT_MAX_TOKENS = 1024;

type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
};

export function extractModelFromRequest(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null;
  }

  const model = payload.model;
  return typeof model === "string" && model.length > 0 ? model : null;
}

export function extractMaxTokens(provider: Provider, payload: unknown): number {
  if (!isRecord(payload)) {
    return DEFAULT_MAX_TOKENS;
  }

  const candidates =
    provider === "anthropic"
      ? [payload.max_tokens]
      : [payload.max_tokens, payload.max_completion_tokens, payload.max_output_tokens];

  for (const candidate of candidates) {
    const value = toPositiveInt(candidate);
    if (value !== null) {
      return value;
    }
  }

  return DEFAULT_MAX_TOKENS;
}

export function estimateInputTokens(payload: unknown): number {
  const textSegments: string[] = [];

  collectText(payload, textSegments, 0);

  const characterCount = textSegments.reduce((sum, part) => sum + part.length, 0);
  if (characterCount <= 0) {
    return 1;
  }

  return Math.max(1, Math.ceil(characterCount / 4));
}

export function estimateMaxCostMicroCents(
  pricing: ModelPricing,
  inputTokensEstimate: number,
  maxOutputTokens: number,
): bigint {
  return (
    BigInt(Math.max(0, inputTokensEstimate)) * pricing.inputMicroCentsPerToken +
    BigInt(Math.max(0, maxOutputTokens)) * pricing.outputMicroCentsPerToken
  );
}

export function extractActualTokenUsage(provider: Provider, payload: unknown): TokenUsage | null {
  if (!isRecord(payload)) {
    return null;
  }

  const usageValue = payload.usage;
  if (!isRecord(usageValue)) {
    return null;
  }

  if (provider === "anthropic") {
    const inputTokens = toPositiveInt(usageValue.input_tokens) ?? 0;
    const outputTokens = toPositiveInt(usageValue.output_tokens) ?? 0;
    if (inputTokens === 0 && outputTokens === 0) {
      return null;
    }

    return { inputTokens, outputTokens };
  }

  const promptTokens = toPositiveInt(usageValue.prompt_tokens);
  const completionTokens = toPositiveInt(usageValue.completion_tokens);
  if (promptTokens !== null || completionTokens !== null) {
    return {
      inputTokens: promptTokens ?? 0,
      outputTokens: completionTokens ?? 0,
    };
  }

  const inputTokens = toPositiveInt(usageValue.input_tokens);
  const outputTokens = toPositiveInt(usageValue.output_tokens);
  if (inputTokens !== null || outputTokens !== null) {
    return {
      inputTokens: inputTokens ?? 0,
      outputTokens: outputTokens ?? 0,
    };
  }

  return null;
}

export function calculateActualCostMicroCents(pricing: ModelPricing, usage: TokenUsage): bigint {
  return (
    BigInt(Math.max(0, usage.inputTokens)) * pricing.inputMicroCentsPerToken +
    BigInt(Math.max(0, usage.outputTokens)) * pricing.outputMicroCentsPerToken
  );
}

function collectText(value: unknown, out: string[], depth: number): void {
  if (depth > 6) {
    return;
  }

  if (typeof value === "string") {
    out.push(value);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectText(item, out, depth + 1);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    if (
      key === "messages" ||
      key === "input" ||
      key === "content" ||
      key === "text" ||
      key === "instructions" ||
      key === "system"
    ) {
      collectText(nestedValue, out, depth + 1);
      continue;
    }

    if (depth <= 2) {
      collectText(nestedValue, out, depth + 1);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toPositiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }

  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      return parsed;
    }
  }

  return null;
}
