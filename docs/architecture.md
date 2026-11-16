# Архитектура IZUMRUD

Документ описывает техническую основу (этап «фундамент»). Бизнес-модули описываются по мере реализации.

## 1. Контекст

Клиент-серверная система (ТЗ, раздел 3): SPA для сотрудников сети (desktop/tablet/mobile; тренеры —
обязательно мобильный браузер), REST API, PostgreSQL как источник истины, Redis для очередей,
S3-совместимое хранилище для документов.

```
Браузер ──HTTPS──> nginx (web, статика SPA) ──/api──> NestJS API ──> PostgreSQL
                                                         │ ├──> Redis (BullMQ)
                                                         │ └──> MinIO / S3 (приватный bucket)
```

Иерархия данных (ТЗ 2.1.15): **Сеть → Организация (собственная/франчайзи) → Филиал → Зал → Группа → Ребёнок**.
Сейчас в схеме есть уровни до филиала (минимально, для разграничения доступа).

## 2. Структура репозитория

| Путь              | Назначение                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`        | NestJS API: `src/modules/<module>`, `prisma/` (схема, миграции, seed), `test/` (интеграционные)                              |
| `apps/web`        | React SPA: `src/app` (провайдеры, роуты), `src/components/{ui,common,app}`, `src/pages`, `src/shared` (api, auth, i18n, lib) |
| `packages/shared` | Общие типы и константы: роли, разрешения, контракты API, формат ошибок                                                       |
| `packages/config` | Общие tsconfig                                                                                                               |
| `infra/`          | Dockerfiles, nginx                                                                                                           |
| `docs/`           | Требования, архитектура, соглашения, открытые вопросы                                                                        |

Граф зависимостей: `web → shared`, `api → shared`, `shared → (ничего)`. Циклов нет; ESLint
запрещает импорт Prisma/серверного кода во frontend и Node/NestJS в `shared`.

## 3. Backend

- Модули по доменам. Инфраструктурные: `config` (валидация env на zod), `database` (PrismaService),
  `auth`, `users`, `access-control`, `audit`, `health`, `storage`, `queues`.
- Бизнес-модули — папки-заготовки с README (`children-parents`, `enrollments-services`,
  `branches`, `groups-halls`) без контроллеров и фиктивной логики.
- Глобально: `ValidationPipe` (whitelist + forbidNonWhitelisted), `AllExceptionsFilter`
  (единый формат ошибок), `JwtAuthGuard` → `PermissionsGuard` (все endpoints закрыты по умолчанию,
  открытые помечаются `@Public()`), helmet, CORS whitelist, pino-логи с redaction.
- Версионирование URI: `/api/v1/...`. Swagger: `/api/docs` (dev), в production выключен или под Basic Auth.

## 4. Frontend

- `ApplicationShell`: sidebar (lg+), выдвижное меню (mobile/tablet), header с хлебными крошками и меню
  пользователя.
- Access token — только в памяти вкладки; refresh — HttpOnly cookie. Axios-interceptor делает одно
  обновление сессии на 401 (single-flight + Web Locks между вкладками) и не повторяет auth-запросы.
- TanStack Query: 4xx не повторяются, 5xx/сеть — один повтор.
- i18n: словарь `ru` + `useMessages()`; форматирование дат в явной зоне `Asia/Almaty`, валюта KZT.
- Разделы бизнес-модулей показывают «Модуль готовится» без фиктивных данных.

## 5. Архитектурные решения разработчика (ADR)

Решения, которых нет в ТЗ. Пересматриваются при появлении требований.

| #       | Решение                                                                                                                                    | Причина                                                                                                                                                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-001 | **TypeScript 6.0**, а не 7.0                                                                                                               | TS 7 (нативный компилятор) вне peer-диапазонов typescript-eslint (<6.1), ts-jest (<7), Nest CLI (~6.0)                                                                                                                                                |
| ADR-002 | **Vitest + Supertest для API** вместо Jest                                                                                                 | NestJS 12 распространяется только как ESM; поддержка ESM в Jest экспериментальная (`--experimental-vm-modules`). Официальный шаблон Nest 12 использует Vitest. Supertest сохранён. Отступление от заданного стека — согласовать (open-questions Q-T1) |
| ADR-003 | **Prisma 7.10** (не 8.x) + driver adapter `@prisma/adapter-pg`                                                                             | 8.x — только release candidate. Prisma 7 не использует Rust-движок, URL БД задаётся в `prisma.config.ts`                                                                                                                                              |
| ADR-004 | Права **не кладутся в JWT**, контекст доступа читается из БД на каждый запрос                                                              | Немедленный отзыв ролей/назначений; цена — 2–3 лёгких запроса на запрос. При росте нагрузки — кэш в Redis с инвалидацией                                                                                                                              |
| ADR-005 | Refresh token: `<sessionId>.<secret>`, в БД — SHA-256 секрета; ротация с семействами и детекцией повторного использования; окно гонки 10 с | 256-битный случайный секрет не требует медленного хэша; Argon2 используется для паролей                                                                                                                                                               |
| ADR-006 | **MinIO-образ Chainguard** (`cgr.dev/chainguard/minio`, pinned digest)                                                                     | Официальные образы MinIO больше не публикуются в открытых реестрах. Образ без shell, поэтому приватный bucket создаёт API при `S3_AUTO_CREATE_BUCKET=true` (в prod — оператор)                                                                        |
| ADR-007 | **BullMQ 6 + ioredis-инстанс**, одна техническая очередь `system`                                                                          | BullMQ 6 в ESM требует готовый клиент. Бизнес-очереди не создаются до ТЗ-согласования                                                                                                                                                                 |
| ADR-008 | CSRF: SameSite=Strict + проверка Origin + double-submit token (`izumrud_csrf` ↔ `X-CSRF-Token`) для refresh/logout                         | Cookie используется только этими endpoints; остальные — Bearer                                                                                                                                                                                        |
| ADR-009 | Rate limiting — in-memory throttler (`login`: N/мин с IP, `session`: 6N/мин)                                                               | Один экземпляр API. Для нескольких — Redis storage                                                                                                                                                                                                    |
| ADR-010 | UUID v7 первичные ключи, `timestamptz(3)`, snake_case в БД                                                                                 | Сортируемость по времени, явные зоны                                                                                                                                                                                                                  |
| ADR-011 | Журнал аудита append-only (триггер запрещает UPDATE/DELETE), diff очищается от паролей/токенов/ИИН/медданных                               | ТЗ 3: история критичных операций; защита ПДн                                                                                                                                                                                                          |
| ADR-012 | Node.js 24 LTS, pnpm 12 (corepack), Turborepo 2.11, pnpm `minimumReleaseAge` и allowlist install-скриптов                                  | Поддерживаемая LTS; защита цепочки поставок                                                                                                                                                                                                           |
| ADR-013 | React Router 8 (data router), TanStack Table 9, shadcn/ui (Radix, пакет `cn`)                                                              | Актуальные стабильные версии                                                                                                                                                                                                                          |
| ADR-014 | Расширение `btree_gist` установлено миграцией `init`                                                                                       | Будущие EXCLUDE-ограничения на пересечения расписаний зала/тренера (ТЗ 2.1.20, 2.1.22)                                                                                                                                                                |

## 6. Масштабирование и эксплуатация (план)

- Несколько экземпляров API: throttler → Redis storage; кэш контекста доступа → Redis.
- Бэкапы PostgreSQL (pg_dump/PITR) и MinIO — вне объёма этого шага; описать в runbook до запуска.
- Нагрузочные критерии (ТЗ 3: 14+ филиалов) согласовать до разработки модулей.
