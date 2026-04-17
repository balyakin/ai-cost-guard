# AI Cost Guard (Revenue-First MVP)

Inline proxy + dashboard that protect LLM spend with hard caps, pre-request reservation, and ROI analytics.

## Documentation

- Full setup/run guide: `SETUP.md`

## Stack

- Proxy: Node.js + Hono
- Web: Next.js (App Router)
- DB: PostgreSQL + Drizzle ORM
- Concurrency/limits: Redis + Lua

## Quick start

1. Copy envs:
   - `cp .env.example .env`
2. Start infra:
   - `docker compose up -d`
3. Install deps:
   - `npm install`
4. Apply DB schema:
   - `npm run db:push`
5. Seed workspace + virtual key (optional):
   - `npm run seed`
   - If you set `OPENAI_API_KEY` and/or `ANTHROPIC_API_KEY` in `.env`, seed also stores encrypted provider keys.
6. Run apps:
   - `npm run dev`

After seeding, copy the printed workspace ID into `DEFAULT_WORKSPACE_ID` in `.env` so the dashboard knows what to display.

Endpoints:

- Proxy: `http://localhost:8787`
- Dashboard: `http://localhost:3000`

## What is implemented

- Provider proxy endpoints:
  - `POST /v1/chat/completions`
  - `POST /v1/responses`
  - `POST /v1/messages`
- Hard caps with Redis reservation model:
  - reserve max possible cost before forwarding
  - block if any scope limit is exceeded
  - reconcile/refund after provider response
- Scope-aware limits:
  - workspace
  - virtual key
  - user tag (`X-ACG-User`)
- User tag protection:
  - simple mode (`X-ACG-User`)
  - signed mode (`X-ACG-User` + `X-ACG-User-Sig`, HMAC-SHA256)
- Fail-open behavior when Redis is unavailable
- Zero prompt storage (only metadata and costs)
- ROI dashboard:
  - prevented spend
  - blocked requests
  - active burn rate
  - users at risk
  - recent blocked logs
  - global kill switch

## Notes

- Cost math uses `bigint` micro-cents (`1 USD = 100,000,000 micro-cents`).
- Unknown model pricing is treated as estimated mode: request is not hard-blocked by budget checks.
- Streaming responses are proxied through; if usage is unavailable in stream, the request stays charged by reserved maximum.
- You can run a concurrency sanity check with `npm run race-check --workspace @acg/proxy` (requires Redis).

## License

- MIT (`LICENSE`)
- Author: Evgeny Balyakin
