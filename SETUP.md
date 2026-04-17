# AI Cost Guard Setup Guide

This guide explains how to run the MVP locally.

## Prerequisites

- Node.js 20+ (Node.js 22 is recommended)
- npm 10+
- Docker + Docker Compose

## 1) Configure environment

From repository root:

```bash
cp .env.example .env
```

Required values in `.env`:

- `DATABASE_URL`
- `REDIS_URL`
- `MASTER_ENCRYPTION_KEY` (32-byte key in hex or base64)

Optional values:

- `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` for seed-time provider key import
- `DEFAULT_WORKSPACE_ID` for dashboard default workspace
- `UPSTREAM_TIMEOUT_MS` to cap provider wait time (default: `60000`)

## 2) Start infrastructure

```bash
docker compose up -d
```

This starts:

- PostgreSQL on `localhost:5432`
- Redis on `localhost:6379`

## 3) Install dependencies

```bash
npm install
```

## 4) Apply database schema

```bash
npm run db:push
```

## 5) Seed initial workspace (recommended)

```bash
npm run seed
```

The seed command prints:

- `Workspace ID`
- `Virtual key`
- `HMAC secret`

If `OPENAI_API_KEY` and/or `ANTHROPIC_API_KEY` are present in `.env`, encrypted provider keys are created automatically.

Then put the generated workspace ID into `.env`:

```bash
DEFAULT_WORKSPACE_ID=<workspace_id_from_seed>
```

## 6) Run applications

```bash
npm run dev
```

Services:

- Proxy: `http://localhost:8787`
- Dashboard: `http://localhost:3000`

## 7) Quick verification

Use your generated virtual key:

```bash
curl -X POST "http://localhost:8787/v1/chat/completions" \
  -H "Authorization: Bearer <your_virtual_key>" \
  -H "Content-Type: application/json" \
  -H "X-ACG-User: customer_123" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Hello"}],
    "max_tokens": 50
  }'
```

## Useful commands

```bash
npm run typecheck
npm run build
npm run race-check --workspace @acg/proxy
```

## Stop services

```bash
docker compose down
```

---

License: MIT (`LICENSE`)

Author: Evgeny Balyakin
