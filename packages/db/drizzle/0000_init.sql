CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TYPE workspace_plan AS ENUM ('hobby', 'pro', 'enterprise');
CREATE TYPE provider_type AS ENUM ('openai', 'anthropic');
CREATE TYPE limit_scope AS ENUM ('workspace', 'virtual_key', 'user_tag');
CREATE TYPE limit_period AS ENUM ('hour', 'day', 'month');
CREATE TYPE limit_action AS ENUM ('block', 'alert_only');

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  plan workspace_plan NOT NULL DEFAULT 'hobby',
  hmac_secret text NOT NULL,
  is_kill_switch_on boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workspaces_created_idx ON workspaces (created_at);

CREATE TABLE IF NOT EXISTS provider_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider provider_type NOT NULL,
  encrypted_key text NOT NULL,
  key_hint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_keys_workspace_provider_idx UNIQUE (workspace_id, provider)
);

CREATE TABLE IF NOT EXISTS virtual_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  key_prefix text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS virtual_keys_workspace_idx ON virtual_keys (workspace_id);

CREATE TABLE IF NOT EXISTS usage_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope limit_scope NOT NULL,
  scope_id text,
  period limit_period NOT NULL,
  limit_micro_cents bigint NOT NULL,
  action limit_action NOT NULL DEFAULT 'block'
);

CREATE INDEX IF NOT EXISTS usage_limits_workspace_scope_idx
  ON usage_limits (workspace_id, scope, scope_id);

CREATE INDEX IF NOT EXISTS usage_limits_period_idx ON usage_limits (period);

CREATE TABLE IF NOT EXISTS usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  virtual_key_id uuid REFERENCES virtual_keys(id) ON DELETE SET NULL,
  user_hash text,
  provider text NOT NULL,
  model text NOT NULL,
  total_cost_micro_cents bigint NOT NULL,
  is_blocked boolean NOT NULL DEFAULT false,
  block_reason text,
  latency_ms integer,
  status_code integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS usage_events_workspace_created_idx
  ON usage_events (workspace_id, created_at);

CREATE INDEX IF NOT EXISTS usage_events_blocked_idx
  ON usage_events (workspace_id, is_blocked, created_at);

CREATE INDEX IF NOT EXISTS usage_events_user_idx
  ON usage_events (workspace_id, user_hash, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  action text NOT NULL,
  actor_id uuid,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_workspace_created_idx
  ON audit_logs (workspace_id, created_at);
