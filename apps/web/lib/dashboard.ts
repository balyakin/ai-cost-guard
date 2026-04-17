import { usageEvents, usageLimits, workspaces } from "@acg/db";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

import { getDb } from "./db";

export type DashboardData = {
  workspaceName: string;
  workspaceId: string;
  killSwitchEnabled: boolean;
  preventedSpendMicroCents: bigint;
  blockedRequests: number;
  activeBurnRateMicroCentsPerHour: bigint;
  usersAtRisk: Array<{
    userHash: string;
    period: "hour" | "day" | "month";
    limitMicroCents: bigint;
    spendMicroCents: bigint;
    ratio: number;
  }>;
  blockedLogs: Array<{
    id: string;
    createdAt: Date;
    provider: string;
    model: string;
    totalCostMicroCents: bigint;
    blockReason: string | null;
    statusCode: number | null;
  }>;
};

export async function getDashboardData(workspaceId: string): Promise<DashboardData> {
  const db = getDb();
  const now = new Date();
  const hourBucketStart = bucketStartDate("hour", now);
  const dayBucketStart = bucketStartDate("day", now);
  const monthBucketStart = bucketStartDate("month", now);

  const [workspace] = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      isKillSwitchOn: workspaces.isKillSwitchOn,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!workspace) {
    throw new Error(`Workspace ${workspaceId} not found.`);
  }

  const [blockedAggregate] = await db
    .select({
      preventedSpend: sql<string>`coalesce(sum(${usageEvents.totalCostMicroCents}), 0)`,
      blockedCount: sql<string>`count(*)`,
    })
    .from(usageEvents)
    .where(and(eq(usageEvents.workspaceId, workspaceId), eq(usageEvents.isBlocked, true)));

  const [burnRateAggregate] = await db
    .select({
      spend: sql<string>`coalesce(sum(${usageEvents.totalCostMicroCents}), 0)`,
    })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.workspaceId, workspaceId),
        eq(usageEvents.isBlocked, false),
        sql`${usageEvents.createdAt} >= ${hourBucketStart}`,
      ),
    );

  const blockedLogs = await db
    .select({
      id: usageEvents.id,
      createdAt: usageEvents.createdAt,
      provider: usageEvents.provider,
      model: usageEvents.model,
      totalCostMicroCents: usageEvents.totalCostMicroCents,
      blockReason: usageEvents.blockReason,
      statusCode: usageEvents.statusCode,
    })
    .from(usageEvents)
    .where(and(eq(usageEvents.workspaceId, workspaceId), eq(usageEvents.isBlocked, true)))
    .orderBy(desc(usageEvents.createdAt))
    .limit(30);

  const userLimits = await db
    .select({
      scopeId: usageLimits.scopeId,
      period: usageLimits.period,
      limitMicroCents: usageLimits.limitMicroCents,
    })
    .from(usageLimits)
    .where(
      and(
        eq(usageLimits.workspaceId, workspaceId),
        eq(usageLimits.scope, "user_tag"),
        eq(usageLimits.action, "block"),
      ),
    );

  const userSpends = await db
    .select({
      userHash: usageEvents.userHash,
      hourSpend: sql<string>`coalesce(sum(case when ${usageEvents.createdAt} >= ${hourBucketStart} then ${usageEvents.totalCostMicroCents} else 0 end), 0)`,
      daySpend: sql<string>`coalesce(sum(case when ${usageEvents.createdAt} >= ${dayBucketStart} then ${usageEvents.totalCostMicroCents} else 0 end), 0)`,
      monthSpend: sql<string>`coalesce(sum(case when ${usageEvents.createdAt} >= ${monthBucketStart} then ${usageEvents.totalCostMicroCents} else 0 end), 0)`,
    })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.workspaceId, workspaceId),
        eq(usageEvents.isBlocked, false),
        isNotNull(usageEvents.userHash),
      ),
    )
    .groupBy(usageEvents.userHash);

  const spendByUser = new Map(
    userSpends.map((row) => [
      row.userHash,
      {
        hour: toBigInt(row.hourSpend),
        day: toBigInt(row.daySpend),
        month: toBigInt(row.monthSpend),
      },
    ]),
  );

  const usersAtRisk = userLimits
    .flatMap((limit) => {
      if (!limit.scopeId) {
        return [];
      }

      const spendState = spendByUser.get(limit.scopeId) ?? {
        hour: 0n,
        day: 0n,
        month: 0n,
      };

      const spendMicroCents = spendState[limit.period];
      if (limit.limitMicroCents <= 0n) {
        return [];
      }

      const ratio = Number(spendMicroCents) / Number(limit.limitMicroCents);
      if (ratio < 0.9) {
        return [];
      }

      return [
        {
          userHash: limit.scopeId,
          period: limit.period,
          limitMicroCents: limit.limitMicroCents,
          spendMicroCents,
          ratio,
        },
      ];
    })
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 20);

  return {
    workspaceName: workspace.name,
    workspaceId: workspace.id,
    killSwitchEnabled: workspace.isKillSwitchOn,
    preventedSpendMicroCents: toBigInt(blockedAggregate?.preventedSpend ?? "0"),
    blockedRequests: Number.parseInt(blockedAggregate?.blockedCount ?? "0", 10),
    activeBurnRateMicroCentsPerHour: toBigInt(burnRateAggregate?.spend ?? "0"),
    usersAtRisk,
    blockedLogs,
  };
}

function toBigInt(value: string | bigint): bigint {
  return typeof value === "bigint" ? value : BigInt(value);
}

function bucketStartDate(period: "hour" | "day" | "month", now: Date): Date {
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
