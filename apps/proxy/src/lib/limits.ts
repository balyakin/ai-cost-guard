import type { Redis } from "ioredis";

import type { UsageLimit } from "@acg/db";

const RESERVE_SCRIPT = `
local reserve = tonumber(ARGV[1])
local keyCount = #KEYS

for i = 1, keyCount do
  local limit = tonumber(ARGV[1 + keyCount + i])
  local current = tonumber(redis.call('GET', KEYS[i]) or '0')
  if current + reserve > limit then
    return {0, i, current, limit}
  end
end

for i = 1, keyCount do
  redis.call('INCRBY', KEYS[i], reserve)
  local ttl = tonumber(ARGV[1 + i])
  if ttl > 0 then
    redis.call('EXPIRE', KEYS[i], ttl)
  end
end

return {1}
`;

const REFUND_SCRIPT = `
local refund = tonumber(ARGV[1])
if refund <= 0 then
  return {1}
end

for i = 1, #KEYS do
  local current = tonumber(redis.call('GET', KEYS[i]) or '0')
  local next = current - refund
  if next <= 0 then
    redis.call('DEL', KEYS[i])
  else
    redis.call('SET', KEYS[i], next)
  end
end

return {1}
`;

const ADD_SPEND_SCRIPT = `
local delta = tonumber(ARGV[1])
local keyCount = #KEYS
if delta <= 0 then
  return {1}
end

for i = 1, keyCount do
  redis.call('INCRBY', KEYS[i], delta)
  local ttl = tonumber(ARGV[1 + i])
  if ttl > 0 then
    redis.call('EXPIRE', KEYS[i], ttl)
  end
end

return {1}
`;

export type ReservationTarget = {
  redisKey: string;
  scope: UsageLimit["scope"];
  period: UsageLimit["period"];
  scopeId: string | null;
  limitMicroCents: bigint;
};

export type ReserveResult =
  | {
      allowed: true;
      failOpen: boolean;
      reservedMicroCents: bigint;
      targets: ReservationTarget[];
    }
  | {
      allowed: false;
      failOpen: boolean;
      reason: "limit_exceeded" | "redis_unavailable" | "invalid_limit_config";
      deniedTarget: ReservationTarget | null;
    };

export function buildReservationTargets(params: {
  workspaceId: string;
  virtualKeyId: string;
  userHash: string | null;
  limits: UsageLimit[];
  now?: Date;
}): ReservationTarget[] {
  const now = params.now ?? new Date();

  return params.limits
    .filter((limit) => limit.action === "block")
    .filter((limit) => {
      if (limit.scope === "workspace") {
        return true;
      }
      if (limit.scope === "virtual_key") {
        return limit.scopeId === params.virtualKeyId;
      }
      if (limit.scope === "user_tag") {
        return Boolean(params.userHash) && limit.scopeId === params.userHash;
      }
      return false;
    })
    .map((limit) => ({
      redisKey: buildSpendKey({
        workspaceId: params.workspaceId,
        scope: limit.scope,
        scopeId: limit.scopeId,
        period: limit.period,
        now,
      }),
      scope: limit.scope,
      period: limit.period,
      scopeId: limit.scopeId,
      limitMicroCents: limit.limitMicroCents,
    }));
}

export async function reserveBudget(params: {
  redis: Redis;
  reserveMicroCents: bigint;
  targets: ReservationTarget[];
  failOpenOnRedisError: boolean;
  now?: Date;
}): Promise<ReserveResult> {
  if (params.reserveMicroCents <= 0n || params.targets.length === 0) {
    return {
      allowed: true,
      failOpen: false,
      reservedMicroCents: 0n,
      targets: params.targets,
    };
  }

  const now = params.now ?? new Date();
  const ttlArgs = params.targets.map((target) => ttlToPeriodEndSeconds(target.period, now));

  let reserve: number;
  let limitArgs: number[];
  try {
    reserve = bigIntToSafeInt(params.reserveMicroCents);
    limitArgs = params.targets.map((target) => bigIntToSafeInt(target.limitMicroCents));
  } catch {
    return {
      allowed: false,
      failOpen: false,
      reason: "invalid_limit_config",
      deniedTarget: null,
    };
  }

  try {
    const result = (await params.redis.eval(
      RESERVE_SCRIPT,
      params.targets.length,
      ...params.targets.map((target) => target.redisKey),
      reserve,
      ...ttlArgs,
      ...limitArgs,
    )) as [number, number?, number?, number?];

    if (result[0] === 1) {
      return {
        allowed: true,
        failOpen: false,
        reservedMicroCents: params.reserveMicroCents,
        targets: params.targets,
      };
    }

    const deniedIndex = (result[1] ?? 1) - 1;
    return {
      allowed: false,
      failOpen: false,
      reason: "limit_exceeded",
      deniedTarget: params.targets[deniedIndex] ?? null,
    };
  } catch (error) {
    if (params.failOpenOnRedisError) {
      return {
        allowed: true,
        failOpen: true,
        reservedMicroCents: 0n,
        targets: [],
      };
    }

    return {
      allowed: false,
      failOpen: false,
      reason: "redis_unavailable",
      deniedTarget: null,
    };
  }
}

export async function refundBudget(params: {
  redis: Redis;
  refundMicroCents: bigint;
  targets: ReservationTarget[];
}): Promise<void> {
  if (params.refundMicroCents <= 0n || params.targets.length === 0) {
    return;
  }

  const refund = bigIntToSafeInt(params.refundMicroCents);
  await params.redis.eval(
    REFUND_SCRIPT,
    params.targets.length,
    ...params.targets.map((target) => target.redisKey),
    refund,
  );
}

export async function addSpendWithoutGuardrails(params: {
  redis: Redis;
  deltaMicroCents: bigint;
  targets: ReservationTarget[];
  now?: Date;
}): Promise<void> {
  if (params.deltaMicroCents <= 0n || params.targets.length === 0) {
    return;
  }

  const now = params.now ?? new Date();
  const ttlArgs = params.targets.map((target) => ttlToPeriodEndSeconds(target.period, now));

  const delta = bigIntToSafeInt(params.deltaMicroCents);
  await params.redis.eval(
    ADD_SPEND_SCRIPT,
    params.targets.length,
    ...params.targets.map((target) => target.redisKey),
    delta,
    ...ttlArgs,
  );
}

export function toBlockReason(result: Extract<ReserveResult, { allowed: false }>): string {
  if (result.reason === "redis_unavailable") {
    return "redis_unavailable";
  }

  if (result.reason === "invalid_limit_config") {
    return "invalid_limit_config";
  }

  if (!result.deniedTarget) {
    return "limit_exceeded";
  }

  const scopeIdentifier = result.deniedTarget.scopeId ?? "all";
  return `hard_cap_${result.deniedTarget.scope}_${scopeIdentifier}_${result.deniedTarget.period}`;
}

function buildSpendKey(params: {
  workspaceId: string;
  scope: UsageLimit["scope"];
  scopeId: string | null;
  period: UsageLimit["period"];
  now: Date;
}): string {
  const scopePart = params.scopeId ?? "all";
  const bucketStart = bucketStartDate(params.period, params.now).toISOString();
  return `acg:spend:${params.workspaceId}:${params.scope}:${scopePart}:${params.period}:${bucketStart}`;
}

function ttlToPeriodEndSeconds(period: UsageLimit["period"], now: Date): number {
  const end = bucketEndDate(period, now);
  const msLeft = end.getTime() - now.getTime();
  return Math.max(1, Math.ceil(msLeft / 1000) + 60);
}

function bucketStartDate(period: UsageLimit["period"], now: Date): Date {
  const date = new Date(now);

  if (period === "hour") {
    date.setUTCMinutes(0, 0, 0);
    return date;
  }

  if (period === "day") {
    date.setUTCHours(0, 0, 0, 0);
    return date;
  }

  date.setUTCDate(1);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function bucketEndDate(period: UsageLimit["period"], now: Date): Date {
  const start = bucketStartDate(period, now);

  if (period === "hour") {
    start.setUTCHours(start.getUTCHours() + 1);
    return start;
  }

  if (period === "day") {
    start.setUTCDate(start.getUTCDate() + 1);
    return start;
  }

  start.setUTCMonth(start.getUTCMonth() + 1);
  return start;
}

function bigIntToSafeInt(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Value exceeds Number.MAX_SAFE_INTEGER for Redis Lua.");
  }

  return Number(value);
}
