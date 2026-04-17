import "dotenv/config";

import { auditLogs, providerKeys, usageLimits, virtualKeys, workspaces } from "@acg/db";
import { randomBytes } from "node:crypto";

import { env } from "../config.js";
import { db, sqlClient } from "../repository.js";
import { encryptProviderKey, generateRandomVirtualKey, hashVirtualKey, toKeyHint } from "../lib/security.js";

const WORKSPACE_NAME = process.env.SEED_WORKSPACE_NAME ?? "ACG Demo Workspace";

async function main(): Promise<void> {
  const hmacSecret = randomBytes(32).toString("hex");
  const rawVirtualKey = generateRandomVirtualKey();
  const keyHash = hashVirtualKey(rawVirtualKey);

  const maybeOpenAiKey = process.env.OPENAI_API_KEY?.trim();
  const maybeAnthropicKey = process.env.ANTHROPIC_API_KEY?.trim();

  const seeded = await db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({
        name: WORKSPACE_NAME,
        plan: "pro",
        hmacSecret,
      })
      .returning({
        id: workspaces.id,
      });

    if (!workspace) {
      throw new Error("Failed to create workspace.");
    }

    const [virtualKey] = await tx
      .insert(virtualKeys)
      .values({
        workspaceId: workspace.id,
        name: "default",
        keyHash,
        keyPrefix: rawVirtualKey.slice(0, 12),
        isActive: true,
      })
      .returning({
        id: virtualKeys.id,
      });

    if (!virtualKey) {
      throw new Error("Failed to create virtual key.");
    }

    await tx.insert(usageLimits).values([
      {
        workspaceId: workspace.id,
        scope: "workspace",
        scopeId: null,
        period: "month",
        limitMicroCents: usdToMicroCents(500),
        action: "block",
      },
      {
        workspaceId: workspace.id,
        scope: "virtual_key",
        scopeId: virtualKey.id,
        period: "day",
        limitMicroCents: usdToMicroCents(50),
        action: "block",
      },
    ]);

    if (maybeOpenAiKey) {
      await tx.insert(providerKeys).values({
        workspaceId: workspace.id,
        provider: "openai",
        encryptedKey: encryptProviderKey(maybeOpenAiKey, env.MASTER_ENCRYPTION_KEY),
        keyHint: toKeyHint(maybeOpenAiKey),
      });
    }

    if (maybeAnthropicKey) {
      await tx.insert(providerKeys).values({
        workspaceId: workspace.id,
        provider: "anthropic",
        encryptedKey: encryptProviderKey(maybeAnthropicKey, env.MASTER_ENCRYPTION_KEY),
        keyHint: toKeyHint(maybeAnthropicKey),
      });
    }

    await tx.insert(auditLogs).values({
      workspaceId: workspace.id,
      action: "seed_workspace_created",
      metadata: {
        providerKeysSeeded: {
          openai: Boolean(maybeOpenAiKey),
          anthropic: Boolean(maybeAnthropicKey),
        },
      },
    });

    return {
      workspaceId: workspace.id,
      hmacSecret,
      rawVirtualKey,
      providerKeysSeeded: {
        openai: Boolean(maybeOpenAiKey),
        anthropic: Boolean(maybeAnthropicKey),
      },
    };
  });

  console.log("Seed completed");
  console.log(`Workspace ID: ${seeded.workspaceId}`);
  console.log(`Virtual key (save it): ${seeded.rawVirtualKey}`);
  console.log(`HMAC secret: ${seeded.hmacSecret}`);
  console.log(
    `Provider keys seeded: openai=${seeded.providerKeysSeeded.openai}, anthropic=${seeded.providerKeysSeeded.anthropic}`,
  );
}

function usdToMicroCents(usd: number): bigint {
  return BigInt(Math.round(usd * 100_000_000));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end();
  });
