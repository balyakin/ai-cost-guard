import "dotenv/config";

import { Redis } from "ioredis";

import { reserveBudget, refundBudget, type ReservationTarget } from "../lib/limits.js";

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });

  redis.on("error", () => {
    // handled by explicit connect error path below
  });

  await redis.connect();

  const key = `acg:race-check:${Date.now()}`;
  const target: ReservationTarget = {
    redisKey: key,
    scope: "workspace",
    scopeId: null,
    period: "hour",
    limitMicroCents: 1000n,
  };

  await redis.del(key);

  const attempts = Array.from({ length: 10 }, () =>
    reserveBudget({
      redis,
      reserveMicroCents: 300n,
      targets: [target],
      failOpenOnRedisError: false,
    }),
  );

  const results = await Promise.all(attempts);
  const allowedCount = results.filter((result) => result.allowed).length;

  console.log(`Allowed: ${allowedCount}`);
  console.log(`Blocked: ${results.length - allowedCount}`);

  if (allowedCount !== 3) {
    throw new Error(`Race check failed: expected 3 allowed requests, got ${allowedCount}.`);
  }

  await refundBudget({
    redis,
    refundMicroCents: 900n,
    targets: [target],
  });

  await redis.del(key);
  await redis.quit();

  console.log("Race check passed.");
}

main().catch((error) => {
  if (
    error instanceof Error &&
    (error.message.includes("ECONNREFUSED") || error.message.includes("Connection is closed"))
  ) {
    console.error("Redis is not available. Run `docker compose up -d redis` and try again.");
  } else {
    console.error(error);
  }

  process.exitCode = 1;
});
