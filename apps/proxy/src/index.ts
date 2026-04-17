import "dotenv/config";

import { serve } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { Redis } from "ioredis";

import { env } from "./config.js";
import {
  calculateActualCostMicroCents,
  estimateInputTokens,
  estimateMaxCostMicroCents,
  extractActualTokenUsage,
  extractMaxTokens,
  extractModelFromRequest,
} from "./lib/cost.js";
import {
  addSpendWithoutGuardrails,
  buildReservationTargets,
  refundBudget,
  reserveBudget,
  toBlockReason,
  type ReservationTarget,
} from "./lib/limits.js";
import { resolveModelPricing, type ModelPricing, type Provider } from "./lib/model-pricing.js";
import { forwardProviderRequest, ProviderTimeoutError } from "./lib/provider.js";
import { decryptProviderKey, hashUserTag, hashVirtualKey, verifyUserSignature } from "./lib/security.js";
import { UsageEventBuffer } from "./lib/usage-buffer.js";
import {
  findVirtualKeyContextByHash,
  getApplicableLimits,
  getProviderKey,
  insertUsageEvents,
  sqlClient,
} from "./repository.js";

const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  enableReadyCheck: true,
});

redis.on("error", (error: unknown) => {
  console.error("Redis error", error);
});

const usageBuffer = new UsageEventBuffer(insertUsageEvents);
usageBuffer.start();

const app = new Hono();
let inFlightRequests = 0;
let isShuttingDown = false;
let shutdownPromise: Promise<void> | null = null;
let inFlightDrainResolver: (() => void) | null = null;
let activeStreamPipes = 0;
let streamDrainResolver: (() => void) | null = null;

app.use("*", async (c, next) => {
  if (isShuttingDown) {
    return jsonError(503, "shutting_down", "Proxy is shutting down.");
  }

  inFlightRequests += 1;
  try {
    return await next();
  } finally {
    inFlightRequests = Math.max(0, inFlightRequests - 1);
    if (isShuttingDown && inFlightRequests === 0 && inFlightDrainResolver) {
      const resolve = inFlightDrainResolver;
      inFlightDrainResolver = null;
      resolve();
    }
  }
});

app.get("/healthz", async (c) => {
  const redisStatus = redis.status;
  return c.json({
    ok: true,
    redis: redisStatus,
    uptimeSec: Math.round(process.uptime()),
  });
});

app.post("/v1/chat/completions", (c) => handleProviderRequest(c, "openai", "/v1/chat/completions"));
app.post("/v1/responses", (c) => handleProviderRequest(c, "openai", "/v1/responses"));
app.post("/v1/messages", (c) => handleProviderRequest(c, "anthropic", "/v1/messages"));

async function handleProviderRequest(c: Context, provider: Provider, path: string) {
  const startedAt = Date.now();

  const rawVirtualKey = extractBearerToken(c.req.header("authorization") ?? null);
  if (!rawVirtualKey) {
    return jsonError(401, "missing_virtual_key", "Authorization Bearer token is required.");
  }

  const keyHash = hashVirtualKey(rawVirtualKey);
  const virtualKeyContext = await findVirtualKeyContextByHash(keyHash);
  if (!virtualKeyContext) {
    return jsonError(401, "invalid_virtual_key", "Virtual key is not recognized.");
  }

  if (!virtualKeyContext.isVirtualKeyActive) {
    return jsonError(403, "virtual_key_inactive", "Virtual key is disabled.");
  }

  if (virtualKeyContext.virtualKeyExpiresAt && virtualKeyContext.virtualKeyExpiresAt.getTime() <= Date.now()) {
    return jsonError(403, "virtual_key_expired", "Virtual key is expired.");
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError(400, "invalid_json", "Request body must be valid JSON.");
  }

  const model = extractModelFromRequest(body) ?? "unknown";
  const pricingResolution = resolveModelPricing(model);
  const pricing = pricingResolution.pricing;
  const isEstimatedPricing = pricingResolution.isEstimated;
  const requestBodyForProvider = enrichRequestForProvider({ provider, path, body });

  const userTag = normalizeHeader(c.req.header("x-acg-user") ?? null);
  const userSig = normalizeHeader(c.req.header("x-acg-user-sig") ?? null);
  const userIdentity = resolveUserIdentity({
    userTag,
    userSignature: userSig,
    hmacSecret: virtualKeyContext.hmacSecret,
  });

  if (virtualKeyContext.isKillSwitchOn) {
    usageBuffer.push({
      workspaceId: virtualKeyContext.workspaceId,
      virtualKeyId: virtualKeyContext.virtualKeyId,
      userHash: userIdentity.userHash,
      provider,
      model,
      totalCostMicroCents: estimateMaxCostMicroCents(
        pricing,
        estimateInputTokens(body),
        extractMaxTokens(provider, body),
      ),
      isBlocked: true,
      blockReason: "kill_switch",
      latencyMs: Date.now() - startedAt,
      statusCode: 403,
    });

    return jsonError(403, "kill_switch_enabled", "Workspace kill switch is enabled.");
  }

  const inputTokensEstimate = estimateInputTokens(body);
  const maxOutputTokens = extractMaxTokens(provider, body);
  const maxPossibleCost = estimateMaxCostMicroCents(pricing, inputTokensEstimate, maxOutputTokens);

  let reservationTargets: ReservationTarget[] = [];
  let reservedCost = 0n;
  let reservationFailOpen = false;

  if (maxPossibleCost > 0n) {
    const limits = await getApplicableLimits({
      workspaceId: virtualKeyContext.workspaceId,
      virtualKeyId: virtualKeyContext.virtualKeyId,
      userHash: userIdentity.userHash,
    });

    reservationTargets = buildReservationTargets({
      workspaceId: virtualKeyContext.workspaceId,
      virtualKeyId: virtualKeyContext.virtualKeyId,
      userHash: userIdentity.userHash,
      limits,
    });

    const reservation = await reserveBudget({
      redis,
      reserveMicroCents: maxPossibleCost,
      targets: reservationTargets,
      failOpenOnRedisError: env.FAIL_OPEN_ON_REDIS_ERROR,
    });

    if (!reservation.allowed) {
      const blockReason = toBlockReason(reservation);
      const statusCode =
        reservation.reason === "limit_exceeded"
          ? 429
          : reservation.reason === "redis_unavailable"
            ? 503
            : 500;
      const errorCode =
        reservation.reason === "invalid_limit_config"
          ? "invalid_limit_config"
          : reservation.reason === "redis_unavailable"
            ? "redis_unavailable"
            : "hard_cap_exceeded";
      const errorMessage =
        reservation.reason === "invalid_limit_config"
          ? "Invalid limit configuration. Hard cap validation failed."
          : reservation.reason === "redis_unavailable"
            ? "Redis is unavailable and fail-open mode is disabled."
            : `Request blocked by hard cap: ${blockReason}.`;

      usageBuffer.push({
        workspaceId: virtualKeyContext.workspaceId,
        virtualKeyId: virtualKeyContext.virtualKeyId,
        userHash: userIdentity.userHash,
        provider,
        model,
        totalCostMicroCents: maxPossibleCost,
        isBlocked: true,
        blockReason,
        latencyMs: Date.now() - startedAt,
        statusCode,
      });

      return jsonError(statusCode, errorCode, errorMessage);
    }

    reservationFailOpen = reservation.failOpen;
    reservedCost = reservation.reservedMicroCents;
  }

  const providerKeyRow = await getProviderKey(virtualKeyContext.workspaceId, provider);
  if (!providerKeyRow) {
    if (reservedCost > 0n && !reservationFailOpen) {
      await refundBudget({
        redis,
        refundMicroCents: reservedCost,
        targets: reservationTargets,
      });
    }

    return jsonError(502, "provider_key_missing", `Provider key for ${provider} is not configured.`);
  }

  let providerApiKey: string;
  try {
    providerApiKey = decryptProviderKey(providerKeyRow.encryptedKey, env.MASTER_ENCRYPTION_KEY);
  } catch {
    if (reservedCost > 0n && !reservationFailOpen) {
      await refundBudget({
        redis,
        refundMicroCents: reservedCost,
        targets: reservationTargets,
      });
    }

    return jsonError(500, "provider_key_decrypt_failed", "Unable to decrypt provider key.");
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await forwardProviderRequest({
      provider,
      path,
      requestBody: requestBodyForProvider,
      incomingHeaders: c.req.raw.headers,
      providerApiKey,
    });
  } catch (error) {
    const isTimeout = error instanceof ProviderTimeoutError;

    if (reservedCost > 0n && !reservationFailOpen) {
      await refundBudget({
        redis,
        refundMicroCents: reservedCost,
        targets: reservationTargets,
      });
    }

    usageBuffer.push({
      workspaceId: virtualKeyContext.workspaceId,
      virtualKeyId: virtualKeyContext.virtualKeyId,
      userHash: userIdentity.userHash,
      provider,
      model,
      totalCostMicroCents: 0n,
      isBlocked: false,
      blockReason: isTimeout ? "provider_timeout" : "provider_upstream_error",
      latencyMs: Date.now() - startedAt,
      statusCode: isTimeout ? 504 : 502,
    });

    if (isTimeout) {
      return jsonError(504, "provider_timeout", "Upstream provider timed out.");
    }

    return jsonError(502, "provider_unavailable", "Failed to reach upstream provider.");
  }

  const contentType = upstreamResponse.headers.get("content-type") ?? "";
  const isStreamResponse = contentType.includes("text/event-stream") && upstreamResponse.ok;

  if (isStreamResponse) {
    return createStreamingResponse({
      upstreamResponse,
      provider,
      pricing,
      isEstimatedPricing,
      reservedCost,
      reservationFailOpen,
      reservationTargets,
      workspaceId: virtualKeyContext.workspaceId,
      virtualKeyId: virtualKeyContext.virtualKeyId,
      userHash: userIdentity.userHash,
      model,
      signatureState: userIdentity.signatureState,
      startedAt,
    });
  }

  let actualCostMicroCents = 0n;
  const responseBodyText = await upstreamResponse.text();
  const responseJson = tryParseJson(responseBodyText);
  const hasJson = responseJson !== null;

  if (upstreamResponse.ok && hasJson) {
    const usage = extractActualTokenUsage(provider, responseJson);
    if (usage) {
      actualCostMicroCents = calculateActualCostMicroCents(pricing, usage);
    } else {
      actualCostMicroCents = reservedCost;
    }
  } else if (upstreamResponse.ok) {
    actualCostMicroCents = reservedCost;
  }

  if (!upstreamResponse.ok) {
    actualCostMicroCents = 0n;
  }

  if (reservedCost > 0n && !reservationFailOpen) {
    if (actualCostMicroCents < reservedCost) {
      await refundBudget({
        redis,
        refundMicroCents: reservedCost - actualCostMicroCents,
        targets: reservationTargets,
      });
    } else if (actualCostMicroCents > reservedCost) {
      await addSpendWithoutGuardrails({
        redis,
        deltaMicroCents: actualCostMicroCents - reservedCost,
        targets: reservationTargets,
      });
    }
  }

  usageBuffer.push({
    workspaceId: virtualKeyContext.workspaceId,
    virtualKeyId: virtualKeyContext.virtualKeyId,
    userHash: userIdentity.userHash,
    provider,
    model,
    totalCostMicroCents: actualCostMicroCents,
    isBlocked: false,
    blockReason: buildEventHint({
      isEstimatedPricing,
      reservationFailOpen,
      signatureState: userIdentity.signatureState,
      isStreaming: false,
      streamUsageObserved: false,
    }),
    latencyMs: Date.now() - startedAt,
    statusCode: upstreamResponse.status,
  });

  const outHeaders = filterResponseHeaders(upstreamResponse.headers);
  outHeaders.set("x-acg-reserved-micro-cents", reservedCost.toString());
  outHeaders.set("x-acg-pricing", isEstimatedPricing ? "estimated" : "exact");

  if (!outHeaders.has("content-type")) {
    outHeaders.set("content-type", hasJson ? "application/json" : contentType || "text/plain");
  }

  return new Response(responseBodyText, {
    status: upstreamResponse.status,
    headers: outHeaders,
  });
}

function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const [scheme, token] = authorizationHeader.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    return null;
  }

  return token.trim();
}

function resolveUserIdentity(params: {
  userTag: string | null;
  userSignature: string | null;
  hmacSecret: string;
}): {
  userHash: string | null;
  signatureState: "none" | "simple" | "verified" | "invalid";
} {
  if (!params.userTag) {
    return {
      userHash: null,
      signatureState: "none",
    };
  }

  if (!params.userSignature) {
    return {
      userHash: hashUserTag(params.userTag),
      signatureState: "simple",
    };
  }

  const isValid = verifyUserSignature({
    userTag: params.userTag,
    signature: params.userSignature,
    hmacSecret: params.hmacSecret,
  });

  if (!isValid) {
    return {
      userHash: null,
      signatureState: "invalid",
    };
  }

  return {
    userHash: hashUserTag(params.userTag),
    signatureState: "verified",
  };
}

function normalizeHeader(value: string | null): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function enrichRequestForProvider(params: { provider: Provider; path: string; body: unknown }): unknown {
  if (params.provider !== "openai" || params.path !== "/v1/chat/completions") {
    return params.body;
  }

  if (!isRecord(params.body) || params.body.stream !== true) {
    return params.body;
  }

  const streamOptions = isRecord(params.body.stream_options) ? { ...params.body.stream_options } : {};
  if (streamOptions.include_usage === true) {
    return params.body;
  }

  return {
    ...params.body,
    stream_options: {
      ...streamOptions,
      include_usage: true,
    },
  };
}

function tryParseJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function jsonError(status: number, code: string, message: string): Response {
  return new Response(
    JSON.stringify({
      error: {
        code,
        message,
      },
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
      },
    },
  );
}

function filterResponseHeaders(source: Headers): Headers {
  const headers = new Headers();
  for (const [key, value] of source.entries()) {
    const lower = key.toLowerCase();
    if (lower === "content-length" || lower === "transfer-encoding") {
      continue;
    }

    headers.set(key, value);
  }

  return headers;
}

type SignatureState = "none" | "simple" | "verified" | "invalid";

function createStreamingResponse(params: {
  upstreamResponse: Response;
  provider: Provider;
  pricing: ModelPricing;
  isEstimatedPricing: boolean;
  reservedCost: bigint;
  reservationFailOpen: boolean;
  reservationTargets: ReservationTarget[];
  workspaceId: string;
  virtualKeyId: string;
  userHash: string | null;
  model: string;
  signatureState: SignatureState;
  startedAt: number;
}): Response {
  const outHeaders = filterResponseHeaders(params.upstreamResponse.headers);
  outHeaders.set("x-acg-reserved-micro-cents", params.reservedCost.toString());
  outHeaders.set("x-acg-pricing", params.isEstimatedPricing ? "estimated" : "exact");

  const streamBody = params.upstreamResponse.body;
  if (!streamBody) {
    void reconcileAndLogStreamResult({
      ...params,
      actualCostMicroCents: params.reservedCost,
      streamUsageObserved: false,
      streamPipeError: true,
    });

    return new Response(null, {
      status: params.upstreamResponse.status,
      headers: outHeaders,
    });
  }

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const reader = streamBody.getReader();
  const writer = writable.getWriter();
  activeStreamPipes += 1;

  void (async () => {
    const decoder = new TextDecoder();
    let sseBuffer = "";
    let streamUsage: { inputTokens: number; outputTokens: number } | null = null;
    let streamPipeError = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        if (!value) {
          continue;
        }

        await writer.write(value);
        sseBuffer += decoder.decode(value, { stream: true }).replaceAll("\r\n", "\n");

        const drained = drainSseEvents(sseBuffer, false);
        sseBuffer = drained.remainder;

        for (const eventBlock of drained.events) {
          const payload = extractSseData(eventBlock);
          if (!payload || payload === "[DONE]") {
            continue;
          }

          const json = tryParseJson(payload);
          if (!json) {
            continue;
          }

          const usage = extractStreamingTokenUsage(params.provider, json);
          if (usage) {
            streamUsage = mergeStreamingUsage(streamUsage, usage);
          }
        }
      }

      sseBuffer += decoder.decode().replaceAll("\r\n", "\n");
      const drained = drainSseEvents(sseBuffer, true);

      for (const eventBlock of drained.events) {
        const payload = extractSseData(eventBlock);
        if (!payload || payload === "[DONE]") {
          continue;
        }

        const json = tryParseJson(payload);
        if (!json) {
          continue;
        }

        const usage = extractStreamingTokenUsage(params.provider, json);
        if (usage) {
          streamUsage = mergeStreamingUsage(streamUsage, usage);
        }
      }

      await writer.close();
    } catch (error) {
      streamPipeError = true;

      try {
        await writer.abort(error);
      } catch {
        // ignore abort errors during shutdown/client disconnect
      }

      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
    } finally {
      const actualCostMicroCents = streamUsage
        ? calculateActualCostMicroCents(params.pricing, streamUsage)
        : params.reservedCost;

      await reconcileAndLogStreamResult({
        ...params,
        actualCostMicroCents,
        streamUsageObserved: Boolean(streamUsage),
        streamPipeError,
      });

      activeStreamPipes = Math.max(0, activeStreamPipes - 1);
      if (isShuttingDown && activeStreamPipes === 0 && streamDrainResolver) {
        const resolve = streamDrainResolver;
        streamDrainResolver = null;
        resolve();
      }
    }
  })();

  return new Response(readable, {
    status: params.upstreamResponse.status,
    headers: outHeaders,
  });
}

async function reconcileAndLogStreamResult(params: {
  upstreamResponse: Response;
  provider: Provider;
  reservedCost: bigint;
  reservationFailOpen: boolean;
  reservationTargets: ReservationTarget[];
  workspaceId: string;
  virtualKeyId: string;
  userHash: string | null;
  model: string;
  isEstimatedPricing: boolean;
  signatureState: SignatureState;
  startedAt: number;
  actualCostMicroCents: bigint;
  streamUsageObserved: boolean;
  streamPipeError: boolean;
}): Promise<void> {
  try {
    if (params.reservedCost > 0n && !params.reservationFailOpen) {
      if (params.actualCostMicroCents < params.reservedCost) {
        await refundBudget({
          redis,
          refundMicroCents: params.reservedCost - params.actualCostMicroCents,
          targets: params.reservationTargets,
        });
      } else if (params.actualCostMicroCents > params.reservedCost) {
        await addSpendWithoutGuardrails({
          redis,
          deltaMicroCents: params.actualCostMicroCents - params.reservedCost,
          targets: params.reservationTargets,
        });
      }
    }
  } catch (error) {
    console.error("Failed to reconcile stream reservation", error);
  }

  usageBuffer.push({
    workspaceId: params.workspaceId,
    virtualKeyId: params.virtualKeyId,
    userHash: params.userHash,
    provider: params.provider,
    model: params.model,
    totalCostMicroCents: params.actualCostMicroCents,
    isBlocked: false,
    blockReason: buildEventHint({
      isEstimatedPricing: params.isEstimatedPricing,
      reservationFailOpen: params.reservationFailOpen,
      signatureState: params.signatureState,
      isStreaming: true,
      streamUsageObserved: params.streamUsageObserved,
      streamPipeError: params.streamPipeError,
    }),
    latencyMs: Date.now() - params.startedAt,
    statusCode: params.upstreamResponse.status,
  });
}

function drainSseEvents(buffer: string, flushRemainder: boolean): { events: string[]; remainder: string } {
  const parts = buffer.split("\n\n");
  const remainder = flushRemainder ? "" : (parts.pop() ?? "");
  const events = flushRemainder ? [...parts, remainder] : parts;

  return {
    events: events.map((event) => event.trim()).filter((event) => event.length > 0),
    remainder,
  };
}

function extractSseData(eventBlock: string): string | null {
  const lines = eventBlock.split("\n");
  const dataLines = lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trimStart());

  if (dataLines.length === 0) {
    return null;
  }

  return dataLines.join("\n");
}

function extractStreamingTokenUsage(
  provider: Provider,
  payload: unknown,
): { inputTokens: number; outputTokens: number } | null {
  const directUsage = extractActualTokenUsage(provider, payload);
  if (directUsage) {
    return directUsage;
  }

  if (!isRecord(payload)) {
    return null;
  }

  const nestedCandidates = [payload.response, payload.message, payload.data, payload.delta];
  for (const candidate of nestedCandidates) {
    const usage = extractActualTokenUsage(provider, candidate);
    if (usage) {
      return usage;
    }
  }

  return null;
}

function mergeStreamingUsage(
  current: { inputTokens: number; outputTokens: number } | null,
  next: { inputTokens: number; outputTokens: number },
): { inputTokens: number; outputTokens: number } {
  return {
    inputTokens: Math.max(current?.inputTokens ?? 0, next.inputTokens),
    outputTokens: Math.max(current?.outputTokens ?? 0, next.outputTokens),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function buildEventHint(params: {
  isEstimatedPricing: boolean;
  reservationFailOpen: boolean;
  signatureState: SignatureState;
  isStreaming: boolean;
  streamUsageObserved: boolean;
  streamPipeError?: boolean;
}): string | null {
  const parts: string[] = [];

  if (params.isEstimatedPricing) {
    parts.push("estimated_price");
  }

  if (params.reservationFailOpen) {
    parts.push("fail_open");
  }

  if (params.signatureState === "invalid") {
    parts.push("invalid_user_sig");
  }

  if (params.isStreaming) {
    parts.push(params.streamUsageObserved ? "stream_reconciled" : "stream_reserved_max");
  }

  if (params.streamPipeError) {
    parts.push("stream_pipe_error");
  }

  return parts.length > 0 ? parts.join(";") : null;
}

const server = serve({
  fetch: app.fetch,
  port: env.PROXY_PORT,
});

console.log(`AI Cost Guard proxy listening on :${env.PROXY_PORT}`);

async function shutdown(): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    console.log("Shutting down proxy...");
    isShuttingDown = true;

    await closeServer(server);
    await waitForInFlightRequests(10_000);
    await waitForActiveStreams(15_000);

    usageBuffer.stop();
    await usageBuffer.flush();
    await redis.quit();
    await sqlClient.end();
  })().catch((error) => {
    console.error("Shutdown failed", error);
    throw error;
  });

  return shutdownPromise;
}

function closeServer(httpServer: typeof server): Promise<void> {
  return new Promise((resolve, reject) => {
    httpServer.close((error?: Error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function waitForInFlightRequests(timeoutMs: number): Promise<void> {
  if (inFlightRequests === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeoutId = setTimeout(() => {
      inFlightDrainResolver = null;
      resolve();
    }, timeoutMs);

    inFlightDrainResolver = () => {
      clearTimeout(timeoutId);
      resolve();
    };
  });
}

function waitForActiveStreams(timeoutMs: number): Promise<void> {
  if (activeStreamPipes === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeoutId = setTimeout(() => {
      streamDrainResolver = null;
      resolve();
    }, timeoutMs);

    streamDrainResolver = () => {
      clearTimeout(timeoutId);
      resolve();
    };
  });
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
  void shutdown();
});
