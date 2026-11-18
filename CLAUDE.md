# CLAUDE.md — правила работы с репозиторием IZUMRUD

Информационная система управления сетью школ гимнастики IZUMRUD.
Первоисточник требований: `docs/requirements/IZUMRUD ТЗ от 30.10.2026 г. — версия 1.1.docx`
(текстовая выжимка — `docs/requirements/tz-v1.1.md`).

## ЖЁСТКИЕ ПРАВИЛА

1. **Не изменять и не придумывать бизнес-логику без сверки с ТЗ.** Любое правило статусов,
   скидок, начислений, перерасчётов, классификации продаж, расписания и т.п. должно иметь ссылку
   на пункт ТЗ (например, «ТЗ 2.1.10»). Неоднозначность → вопрос в `docs/open-questions.md`, а не
   догадка в коде.
2. **Согласованную бизнес-логику не менять** без явного указания и сверки с ТЗ/решениями заказчика.
3. Бизнес-модули реализуются только по отдельному заданию: дети и родители (2.1.1–2.1.6),
   зачисление и услуги (2.1.7–2.1.13), филиалы (2.1.14–2.1.17), группы и залы (2.1.18–2.1.26).
   П. 2.1.27 (аналитика пробных) — не реализуется без отдельного указания.
4. Права доступа и область данных (сеть → организация → филиал) **всегда проверяются на сервере**.
   Скрытие кнопок во frontend — только удобство.
5. ИИН, контакты детей, родительские и медицинские документы — чувствительные данные:
   отдельные разрешения, не попадают в summary-блоки, логи и журнал аудита.
6. Деньги — только `Decimal` / `NUMERIC(14,2)` на сервере и строка на клиенте. Никаких float.
7. Критичные изменения — запись в `audit_logs` в той же транзакции (`AuditService.record(entry, tx)`).
8. Не ослаблять TypeScript strict, ESLint, CSP/CORS/CSRF и rate limiting ради прохождения проверок.
9. Не запускать автоматически `docker compose down -v`, `prisma migrate reset`, `DROP`/`TRUNCATE`
   на рабочих БД. Интеграционные тесты работают только с БД, имя которой оканчивается на `_test`.
10. Не использовать реальные персональные данные в тестах, фикстурах и примерах.

## Архитектура (кратко)

- `apps/api` — NestJS 12 (ESM, относительные импорты с `.js`), Prisma 7 + PostgreSQL 18,
  Redis + BullMQ, S3/MinIO. Модули: `src/modules/*`. Инфраструктура: config, database, auth,
  users, access-control, audit, health, storage, queues.
- `apps/web` — React 19 + Vite 8, Tailwind 4 + shadcn/ui, React Router 8, TanStack Query/Table,
  RHF + Zod. Alias `@/` → `src/`.
- `packages/shared` — только безопасные типы/константы (роли, разрешения, контракты API).
  Нельзя импортировать Node-модули, Prisma, NestJS.
- `packages/config` — общие tsconfig.
- Подробно: `docs/architecture.md`, `docs/access-control.md`, `docs/api-conventions.md`,
  `docs/database-conventions.md`.

## Команды

```bash
pnpm install                 # зависимости (Node 24, pnpm 12 через corepack)
docker compose up -d --build # весь стек dev (postgres, redis, minio, api, web)
pnpm db:migrate              # prisma migrate deploy (только новые миграции)
pnpm db:migrate:dev          # создать миграцию (dev); --create-only для ручной правки SQL
pnpm db:seed                 # идемпотентный seed (нужен SEED_ADMIN_PASSWORD в .env)
pnpm dev                     # API + web на хосте (инфраструктура — в Docker)
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:integration        # API + реальные PostgreSQL/Redis (БД *_test)
pnpm e2e:up && pnpm e2e:seed # изолированный E2E-стенд (БД <POSTGRES_DB>_e2e, web :5273)
pnpm test:e2e                # Playwright против E2E-стенда (dev-стенд :5173 защищён)
```

## Соглашения

- Новый endpoint: DTO с class-validator + `@ApiProperty`, `@RequirePermissions(...)`, проверка
  области через `AccessControlService.getContext()` + `canAccess/scopeFilter`; ошибки — `AppException`.
- Новое разрешение: добавить в `packages/shared/src/permissions.ts` (PERMISSION_CATALOG) → seed.
  Назначение разрешений ролям — только по согласованию (см. open-questions).
- Миграции: `prisma migrate dev --create-only`, проверить SQL, затем применить. CHECK/EXCLUDE/
  триггеры добавляются в SQL миграции вручную.
- Даты: в БД `timestamptz` (UTC), в API — ISO 8601, в UI — явная зона (`Asia/Almaty` / зона филиала).
- Тексты UI — через `useMessages()` (`apps/web/src/shared/i18n`).
- Тесты: unit рядом с кодом (`*.spec.ts` API, `*.test.ts(x)` web), интеграционные — `apps/api/test`,
  E2E — `apps/web/e2e`.
- Технические решения, которых нет в ТЗ, фиксируются как ADR в `docs/architecture.md`.
