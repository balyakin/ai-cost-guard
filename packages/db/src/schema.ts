import { InferInsertModel, InferSelectModel } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    plan: text("plan", { enum: ["hobby", "pro", "enterprise"] })
      .notNull()
      .default("hobby"),
    hmacSecret: text("hmac_secret").notNull(),
    isKillSwitchOn: boolean("is_kill_switch_on").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    createdIdx: index("workspaces_created_idx").on(table.createdAt),
  }),
);

export const providerKeys = pgTable(
  "provider_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["openai", "anthropic"] }).notNull(),
    encryptedKey: text("encrypted_key").notNull(),
    keyHint: text("key_hint").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceProviderIdx: uniqueIndex("provider_keys_workspace_provider_idx").on(
      table.workspaceId,
      table.provider,
    ),
  }),
);

export const virtualKeys = pgTable(
  "virtual_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    keyPrefix: text("key_prefix").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdx: index("virtual_keys_workspace_idx").on(table.workspaceId),
  }),
);

export const usageLimits = pgTable(
  "usage_limits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["workspace", "virtual_key", "user_tag"] }).notNull(),
    scopeId: text("scope_id"),
    period: text("period", { enum: ["hour", "day", "month"] }).notNull(),
    limitMicroCents: bigint("limit_micro_cents", { mode: "bigint" }).notNull(),
    action: text("action", { enum: ["block", "alert_only"] })
      .notNull()
      .default("block"),
  },
  (table) => ({
    workspaceScopeIdx: index("usage_limits_workspace_scope_idx").on(
      table.workspaceId,
      table.scope,
      table.scopeId,
    ),
    periodIdx: index("usage_limits_period_idx").on(table.period),
  }),
);

export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    virtualKeyId: uuid("virtual_key_id").references(() => virtualKeys.id, { onDelete: "set null" }),
    userHash: text("user_hash"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    totalCostMicroCents: bigint("total_cost_micro_cents", { mode: "bigint" }).notNull(),
    isBlocked: boolean("is_blocked").notNull().default(false),
    blockReason: text("block_reason"),
    latencyMs: integer("latency_ms"),
    statusCode: integer("status_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceCreatedIdx: index("usage_events_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    blockedIdx: index("usage_events_blocked_idx").on(table.workspaceId, table.isBlocked, table.createdAt),
    userIdx: index("usage_events_user_idx").on(table.workspaceId, table.userHash, table.createdAt),
  }),
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    actorId: uuid("actor_id"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceCreatedIdx: index("audit_logs_workspace_created_idx").on(table.workspaceId, table.createdAt),
  }),
);

export type Workspace = InferSelectModel<typeof workspaces>;
export type NewWorkspace = InferInsertModel<typeof workspaces>;

export type ProviderKey = InferSelectModel<typeof providerKeys>;
export type NewProviderKey = InferInsertModel<typeof providerKeys>;

export type VirtualKey = InferSelectModel<typeof virtualKeys>;
export type NewVirtualKey = InferInsertModel<typeof virtualKeys>;

export type UsageLimit = InferSelectModel<typeof usageLimits>;
export type NewUsageLimit = InferInsertModel<typeof usageLimits>;

export type UsageEvent = InferSelectModel<typeof usageEvents>;
export type NewUsageEvent = InferInsertModel<typeof usageEvents>;

export type AuditLog = InferSelectModel<typeof auditLogs>;
export type NewAuditLog = InferInsertModel<typeof auditLogs>;
