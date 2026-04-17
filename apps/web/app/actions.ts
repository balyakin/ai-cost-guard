"use server";

import { auditLogs, workspaces } from "@acg/db";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDb } from "@/lib/db";

export async function toggleKillSwitch(workspaceId: string, enabled: boolean): Promise<void> {
  const db = getDb();

  await db.update(workspaces).set({ isKillSwitchOn: enabled }).where(eq(workspaces.id, workspaceId));

  await db.insert(auditLogs).values({
    workspaceId,
    action: enabled ? "kill_switch_enabled" : "kill_switch_disabled",
    metadata: {
      source: "dashboard",
    },
  });

  revalidatePath("/");
}
