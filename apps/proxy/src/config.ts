import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  PROXY_PORT: z.coerce.number().int().positive().default(8787),
  FAIL_OPEN_ON_REDIS_ERROR: z
    .string()
    .optional()
    .transform(parseFailOpenFlag),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  MASTER_ENCRYPTION_KEY: z.string().min(1),
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com"),
  ANTHROPIC_BASE_URL: z.string().url().default("https://api.anthropic.com"),
  ANTHROPIC_VERSION: z.string().default("2023-06-01"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issueText = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");

  throw new Error(`Invalid proxy environment:\n${issueText}`);
}

export const env = parsed.data;

function parseFailOpenFlag(value: string | undefined): boolean {
  if (value === undefined) {
    return true;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
    return false;
  }

  if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") {
    return true;
  }

  return true;
}
