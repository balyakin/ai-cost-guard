export type Provider = "openai" | "anthropic";

export type ModelPricing = {
  inputMicroCentsPerToken: bigint;
  outputMicroCentsPerToken: bigint;
};

export type PricingResolution = {
  pricing: ModelPricing;
  isEstimated: boolean;
  matchedPrefix: string | null;
};

const MODEL_PRICING_TABLE: Record<string, ModelPricing> = {
  "o1": {
    inputMicroCentsPerToken: 1500n,
    outputMicroCentsPerToken: 6000n,
  },
  "o1-mini": {
    inputMicroCentsPerToken: 300n,
    outputMicroCentsPerToken: 1200n,
  },
  "o3": {
    inputMicroCentsPerToken: 2000n,
    outputMicroCentsPerToken: 8000n,
  },
  "o4-mini": {
    inputMicroCentsPerToken: 300n,
    outputMicroCentsPerToken: 1200n,
  },
  "gpt-4o": {
    inputMicroCentsPerToken: 250n,
    outputMicroCentsPerToken: 1000n,
  },
  "gpt-4o-mini": {
    inputMicroCentsPerToken: 15n,
    outputMicroCentsPerToken: 60n,
  },
  "gpt-4.1": {
    inputMicroCentsPerToken: 200n,
    outputMicroCentsPerToken: 800n,
  },
  "gpt-4.1-mini": {
    inputMicroCentsPerToken: 40n,
    outputMicroCentsPerToken: 160n,
  },
  "gpt-4-turbo": {
    inputMicroCentsPerToken: 1000n,
    outputMicroCentsPerToken: 3000n,
  },
  "gpt-4": {
    inputMicroCentsPerToken: 3000n,
    outputMicroCentsPerToken: 6000n,
  },
  "gpt-3.5-turbo": {
    inputMicroCentsPerToken: 50n,
    outputMicroCentsPerToken: 150n,
  },
  "claude-3-5-haiku": {
    inputMicroCentsPerToken: 80n,
    outputMicroCentsPerToken: 400n,
  },
  "claude-haiku-4-5": {
    inputMicroCentsPerToken: 80n,
    outputMicroCentsPerToken: 400n,
  },
  "claude-3-5-sonnet": {
    inputMicroCentsPerToken: 300n,
    outputMicroCentsPerToken: 1500n,
  },
  "claude-3-7-sonnet": {
    inputMicroCentsPerToken: 300n,
    outputMicroCentsPerToken: 1500n,
  },
  "claude-sonnet-4-6": {
    inputMicroCentsPerToken: 300n,
    outputMicroCentsPerToken: 1500n,
  },
  "claude-3-opus": {
    inputMicroCentsPerToken: 1500n,
    outputMicroCentsPerToken: 7500n,
  },
  "claude-opus-4-6": {
    inputMicroCentsPerToken: 1500n,
    outputMicroCentsPerToken: 7500n,
  },
};

const ESTIMATED_FALLBACK_PRICING: ModelPricing = {
  inputMicroCentsPerToken: 1500n,
  outputMicroCentsPerToken: 6000n,
};

const PREFIXES_BY_LENGTH_DESC = Object.keys(MODEL_PRICING_TABLE).sort((a, b) => b.length - a.length);

export function resolveModelPricing(model: string): PricingResolution {
  const exactMatch = MODEL_PRICING_TABLE[model];
  if (exactMatch) {
    return {
      pricing: exactMatch,
      isEstimated: false,
      matchedPrefix: model,
    };
  }

  const matchedPrefix = PREFIXES_BY_LENGTH_DESC.find((prefix) => model.startsWith(prefix));
  if (!matchedPrefix) {
    return {
      pricing: ESTIMATED_FALLBACK_PRICING,
      isEstimated: true,
      matchedPrefix: null,
    };
  }

  const matchedPricing = MODEL_PRICING_TABLE[matchedPrefix];
  if (!matchedPricing) {
    return {
      pricing: ESTIMATED_FALLBACK_PRICING,
      isEstimated: true,
      matchedPrefix: null,
    };
  }

  return {
    pricing: matchedPricing,
    isEstimated: false,
    matchedPrefix,
  };
}
