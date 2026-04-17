import { env } from "../config.js";
import type { Provider } from "./model-pricing.js";

export class ProviderTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderTimeoutError";
  }
}

export async function forwardProviderRequest(params: {
  provider: Provider;
  path: string;
  requestBody: unknown;
  incomingHeaders: Headers;
  providerApiKey: string;
}): Promise<Response> {
  const baseUrl = params.provider === "openai" ? env.OPENAI_BASE_URL : env.ANTHROPIC_BASE_URL;
  const url = `${baseUrl.replace(/\/$/, "")}${params.path}`;

  const headers = buildForwardHeaders({
    provider: params.provider,
    incomingHeaders: params.incomingHeaders,
    providerApiKey: params.providerApiKey,
  });

  const abortController = new AbortController();
  const timeoutId = setTimeout(() => {
    abortController.abort();
  }, env.UPSTREAM_TIMEOUT_MS);

  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(params.requestBody),
      signal: abortController.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ProviderTimeoutError(`Upstream provider timed out after ${env.UPSTREAM_TIMEOUT_MS}ms.`);
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildForwardHeaders(params: {
  provider: Provider;
  incomingHeaders: Headers;
  providerApiKey: string;
}): Headers {
  const headers = new Headers();

  for (const [key, value] of params.incomingHeaders.entries()) {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey === "authorization" ||
      lowerKey === "host" ||
      lowerKey === "content-length" ||
      lowerKey === "x-acg-user" ||
      lowerKey === "x-acg-user-sig"
    ) {
      continue;
    }

    headers.set(key, value);
  }

  headers.set("content-type", "application/json");

  if (params.provider === "openai") {
    headers.set("authorization", `Bearer ${params.providerApiKey}`);
  } else {
    headers.set("x-api-key", params.providerApiKey);
    headers.set("anthropic-version", env.ANTHROPIC_VERSION);
  }

  return headers;
}
