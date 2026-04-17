import {
  createDb,
  providerKeys,
  usageEvents,
  usageLimits,
  virtualKeys,
  workspaces,
  type NewUsageEvent,
  type UsageLimit,
} from "@acg/db";
import { and, eq, isNull, or } from "drizzle-orm";

const dbHandle = createDb();

export const db = dbHandle.db;
export const sqlClient = dbHandle.sql;

export type VirtualKeyContext = {
  virtualKeyId: string;
  workspaceId: string;
  isVirtualKeyActive: boolean;
  virtualKeyExpiresAt: Date | null;
  hmacSecret: string;
  isKillSwitchOn: boolean;
};

export async function findVirtualKeyContextByHash(keyHash: string): Promise<VirtualKeyContext | null> {
  const [row] = await db
    .select({
      virtualKeyId: virtualKeys.id,
      workspaceId: virtualKeys.workspaceId,
      isVirtualKeyActive: virtualKeys.isActive,
      virtualKeyExpiresAt: virtualKeys.expiresAt,
      hmacSecret: workspaces.hmacSecret,
      isKillSwitchOn: workspaces.isKillSwitchOn,
    })
    .from(virtualKeys)
    .innerJoin(workspaces, eq(workspaces.id, virtualKeys.workspaceId))
    .where(eq(virtualKeys.keyHash, keyHash))
    .limit(1);

  return row ?? null;
}

export async function getProviderKey(workspaceId: string, provider: "openai" | "anthropic") {
  const [row] = await db
    .select({
      encryptedKey: providerKeys.encryptedKey,
      keyHint: providerKeys.keyHint,
    })
    .from(providerKeys)
    .where(and(eq(providerKeys.workspaceId, workspaceId), eq(providerKeys.provider, provider)))
    .limit(1);

  return row ?? null;
}

export async function getApplicableLimits(params: {
  workspaceId: string;
  virtualKeyId: string;
  userHash: string | null;
}): Promise<UsageLimit[]> {
  const conditions = [
    or(
      and(eq(usageLimits.scope, "workspace"), isNull(usageLimits.scopeId)),
      and(eq(usageLimits.scope, "workspace"), eq(usageLimits.scopeId, params.workspaceId)),
    ),
    and(eq(usageLimits.scope, "virtual_key"), eq(usageLimits.scopeId, params.virtualKeyId)),
  ];

  if (params.userHash) {
    conditions.push(and(eq(usageLimits.scope, "user_tag"), eq(usageLimits.scopeId, params.userHash)));
  }

  return db
    .select()
    .from(usageLimits)
    .where(and(eq(usageLimits.workspaceId, params.workspaceId), or(...conditions)));
}

export async function insertUsageEvents(events: NewUsageEvent[]): Promise<void> {
  if (events.length === 0) {
    return;
  }

  await db.insert(usageEvents).values(events);
}
