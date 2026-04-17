# AI Cost Guard — Техническое задание (Revenue-First MVP)

> **Назначение документа:** Это финальный инженерный blueprint для реализации MVP. Фокус: быстрая проверка гипотезы и первая выручка через решение острой боли — защиты бюджета от абьюза и утечек.

---

## 1. Ценностное предложение (Core Promise)

**AI Cost Guard** — это inline-прокси, который защищает ваш LLM-бюджет от фрода, ошибок в коде и утечек ключей.

### Главный слоган
> **"Stop one leaked key or one abusive user from draining your LLM budget."**

### Ключевые отличия
1.  **Inline Hard Caps:** Мгновенная блокировка запроса (<10мс overhead) на уровне виртуального ключа или конкретного пользователя вашего приложения.
2.  **Reservation Model:** В отличие от конкурентов, мы резервируем бюджет *до* запроса, предотвращая "проскок" пачки дорогих параллельных запросов.
3.  **Zero Prompt Storage:** Мы не храним содержимое запросов по умолчанию, что критично для B2B compliance.
4.  **ROI Dashboard:** Мы показываем не просто "сколько потрачено", а "сколько денег мы спасли", заблокировав избыточный трафик.

---

## 2. Архитектура MVP

### 2.1. Стек
- **Proxy:** Node.js 22 + Hono (быстрый стриминг, минимальный overhead).
- **Web:** Next.js 15 (App Router).
- **DB:** PostgreSQL 16 + Drizzle ORM.
- **Cache/Concurrency:** Redis (Lua-скрипты для атомарного резервирования).

### 2.2. Модель денег (Precision First)
Все расчеты ведутся в **micro-cents** (целое число `bigint` в БД):
- `1 USD = 100,000,000 micro-cents`
- `0.01 USD (1 цент) = 1,000,000 micro-cents`
- Это позволяет точно считать даже самые дешевые модели (GPT-4o-mini, Haiku) без ошибок округления `float`.

---

## 3. Схема базы данных

```typescript
// packages/db/schema.ts

import { pgTable, uuid, text, timestamp, bigint, boolean, jsonb, index } from 'drizzle-orm/pg-core';

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  plan: text('plan', { enum: ['hobby', 'pro', 'enterprise'] }).notNull().default('hobby'),
  hmacSecret: text('hmac_secret').notNull(), // для подписи X-ACG-User
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const providerKeys = pgTable('provider_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  provider: text('provider', { enum: ['openai', 'anthropic'] }).notNull(),
  encryptedKey: text('encrypted_key').notNull(),
  keyHint: text('key_hint').notNull(), // "sk-...abc1"
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const virtualKeys = pgTable('virtual_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  keyPrefix: text('key_prefix').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  expiresAt: timestamp('expires_at'), // Expiring keys
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const usageLimits = pgTable('usage_limits', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  scope: text('scope', { enum: ['workspace', 'virtual_key', 'user_tag'] }).notNull(),
  scopeId: text('scope_id'), // uuid или hash(user_tag)
  period: text('period', { enum: ['hour', 'day', 'month'] }).notNull(),
  limitMicroCents: bigint('limit_micro_cents', { mode: 'bigint' }).notNull(),
  action: text('action', { enum: ['block', 'alert_only'] }).notNull().default('block'),
});

export const usageEvents = pgTable('usage_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  virtualKeyId: uuid('virtual_key_id').references(() => virtualKeys.id),
  userHash: text('user_hash'), // SHA-256 от X-ACG-User
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  totalCostMicroCents: bigint('total_cost_micro_cents', { mode: 'bigint' }).notNull(),
  isBlocked: boolean('is_blocked').notNull().default(false),
  blockReason: text('block_reason'),
  latencyMs: integer('latency_ms'),
  statusCode: integer('status_code'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  action: text('action').notNull(), // "key_created", "limit_changed"
  actorId: uuid('actor_id'), // user_id
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});
```

---

## 4. Протокол "Hard Cap" (Reservation Model)

Самая критичная часть — предотвращение overspend под нагрузкой.

### Алгоритм (Redis-based)
1.  **Estimate:** Перед запросом считаем `max_possible_cost = (input_tokens_estimate + max_tokens) * model_price`.
2.  **Reserve:** Выполняем Lua-скрипт в Redis:
    ```lua
    -- Проверяем все уровни лимитов (ws, vk, user)
    -- Если (current_spend + reserve) > limit, возвращаем error
    -- Иначе: current_spend = current_spend + reserve, возвращаем success
    ```
3.  **Forward:** Если успех — шлем запрос провайдеру.
4.  **Reconcile:** После получения ответа (или закрытия стрима):
    - Считаем `actual_cost`.
    - `refund = max_possible_cost - actual_cost`.
    - Обновляем Redis: `current_spend = current_spend - refund`.
    - Если запрос упал с ошибкой провайдера — возвращаем весь `reserve`.

---

## 5. Proxy Service — Эндпоинты

Только самое востребованное для MVP:

| Провайдер | Эндпоинт |
|---|---|
| **OpenAI** | `POST /v1/chat/completions`, `POST /v1/responses` |
| **Anthropic** | `POST /v1/messages` |

### Безопасность User Tag
Поддерживаем два режима:
1.  **Simple (Server-to-Server):** Клиент просто шлет `X-ACG-User: customer_123`.
2.  **Protected (Signed Identity):** Клиент шлет `X-ACG-User` + `X-ACG-User-Sig` (HMAC-SHA256). Прокси игнорирует лимиты, если подпись неверна (защита от подмены ID при утечке ключа).

---

## 6. Dashboard: Доказательство ROI

Вместо generic-аналитики фокус на том, сколько денег спасено.

### Верхние карточки (Top Cards)
1.  **Prevented Spend:** Сумма `max_possible_cost` заблокированных запросов.
2.  **Blocked Requests:** Количество пресеченных попыток превышения лимита.
3.  **Active Burn Rate:** Текущий расход в час.
4.  **Users at Risk:** Список `X-ACG-User`, которые подошли к 90% лимита.

### Функции управления
- **Global Kill Switch:** Одна кнопка для мгновенной блокировки всех запросов в Workspace.
- **Recent Blocked Logs:** Таблица запросов, которые НЕ прошли hard cap, с указанием причины.
- **VK Expiration:** Установка даты протухания ключа (для временных подрядчиков).

---

## 7. Бизнес-модель

Упрощаем до максимума для быстрого старта:
1.  **14-day Full Trial:** Доступ ко всем фичам.
2.  **Guard Plan ($49/мес):** До 2M событий, все лимиты, hard caps.
3.  **Enterprise:** Ручное подключение через фаундера (SLA, Custom limits).

---

## 8. План разработки (сжатый)

**Неделя 1: Ядро и Hard Cap**
- Настройка Redis Lua скриптов для резервирования.
- Proxy для OpenAI (Chat) и Anthropic (Messages).
- Базовая БД (Workspaces, ProviderKeys, VirtualKeys).
- Тесты на параллельные запросы (Race condition check).

**Неделя 2: Лимиты и Dashboard**
- Реализация `X-ACG-User` с поддержкой подписи.
- Dashboard: карточки "Prevented Spend" и список логов.
- Страница Quickstart (copy-paste примеры для Python/JS).
- Интеграция Stripe (1 план + Trial).

**Неделя 3: Стабилизация и Деплой**
- Обработка ошибок провайдеров (корректный refund резерва).
- Логирование в БД через буфер (чтобы не тормозить прокси).
- Деплой на Hetzner (Proxy + Web).

---

## 9. Принципы принятия решений (Rules of Thumb)

1.  **Блокировка > Статистика.** Если Redis недоступен — блокируем запрос (Fail-closed) или пропускаем (Fail-open)? Для MVP: **Fail-open**, чтобы не портить UX клиента, но с алертом фаундеру.
2.  **Точность > Скорость.** Если не уверены в цене модели — ставим `status = estimated` и не блокируем жестко, пока не обновим конфиг.
3.  **BigInt везде.** Никаких `number` для денег. Только `micro-cents`.

---
**Конец ТЗ.**
