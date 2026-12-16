# IZUMRUD

Информационная система управления сетью школ гимнастики.
Реализован модуль «Дети и родители» (ТЗ 2.1.1–2.1.6) — см. [`docs/modules/children-parents.md`](docs/modules/children-parents.md).
Текущий этап — **техническая основа**: монорепозиторий, инфраструктура, аутентификация, RBAC
с областью «сеть → организация → филиал», аудит, каркас интерфейса. Бизнес-модули
(дети и родители, зачисление, филиалы, группы и залы) — следующие этапы.

Требования: [`docs/requirements/`](docs/requirements/) · Архитектура: [`docs/architecture.md`](docs/architecture.md) ·
Правила для разработчиков и AI-агентов: [`CLAUDE.md`](CLAUDE.md)

## Стек

| Слой           | Технологии                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend       | React 19.3, Vite 8.3, TypeScript 6.0 (strict), Tailwind CSS 4.3, shadcn/ui (Radix), React Router 8.5, TanStack Query 5 / Table 9, React Hook Form 7 + Zod 4, Axios, Lucide |
| Backend        | NestJS 12.5 (ESM), Prisma 7.10 + PostgreSQL 18.7, JWT (access) + ротация refresh-сессий, Argon2id, Pino, Swagger, Throttler, Terminus                                      |
| Инфраструктура | Redis 8.8 + BullMQ 6, MinIO (S3), Docker Compose, nginx (prod)                                                                                                             |
| Монорепо       | pnpm 12.21 workspaces, Turborepo 2.11, Node.js 24 LTS                                                                                                                      |
| Качество       | ESLint 10, Prettier 3, Husky + lint-staged, Vitest 5 (+ Supertest для API), Playwright 1.65, GitHub Actions                                                                |

Точные версии зафиксированы в `pnpm-lock.yaml`; образы Docker — по digest.

## Структура

```
apps/api          NestJS API (src/modules, prisma/, test/)
apps/web          React SPA (src/app, components, pages, shared; e2e/)
packages/shared   общие типы и константы (роли, разрешения, контракты API)
packages/config   общие tsconfig
infra/            Dockerfiles, nginx
docs/             требования, архитектура, соглашения, открытые вопросы
```

## Быстрый старт (с чистого окружения)

Требуется: Docker Desktop (Compose v2), Node.js 24 (`nvm use`), corepack.

```bash
# 1. pnpm нужной версии
corepack enable pnpm

# 2. Переменные окружения
cp .env.example .env
#    Замените ВСЕ значения CHANGE_ME (секреты: `openssl rand -base64 48`),
#    задайте SEED_ADMIN_PASSWORD (≥ 12 символов) и такой же E2E_ADMIN_PASSWORD.

# 3. Зависимости (нужны для локальных команд, тестов и IDE)
pnpm install

# 4. Весь стек: postgres, redis, minio, миграции (api-migrate), api, web
docker compose up -d --build --wait

# 5. Первый администратор (идемпотентно; пароль из .env)
docker compose exec api pnpm --filter @izumrud/api prisma:seed

# 6. (Только dev/E2E) синтетическая демо-организация, 2 филиала и оператор филиала
docker compose exec api pnpm --filter @izumrud/api prisma:seed:demo
```

Модуль «Филиалы» ещё не реализован, а ребёнок всегда прикрепляется к филиалу. Поэтому на чистой базе без шага 6
(или без филиалов, заведённых администратором БД) добавить ребёнка нельзя.

Открыть:

| Что              | URL                                                             |
| ---------------- | --------------------------------------------------------------- |
| Веб-приложение   | http://localhost:5173                                           |
| API              | http://localhost:3000/api/v1                                    |
| Swagger UI (dev) | http://localhost:3000/api/docs                                  |
| Health           | http://localhost:3000/api/v1/health/live · `/ready`             |
| Консоль MinIO    | http://localhost:9001 (логин/пароль — `MINIO_ROOT_*` из `.env`) |

Войдите с `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`.

### Вариант: API и web на хосте, инфраструктура в Docker

```bash
docker compose up -d postgres redis minio
pnpm db:migrate
pnpm db:seed
pnpm dev            # API :3000 (watch) + web :5173 (HMR, прокси /api → :3000)
```

Hot reload в Docker: исходники `apps/*/src` и `packages/shared/src` смонтированы в контейнеры.
Если изменения не подхватываются (сетевые ФС), задайте `VITE_USE_POLLING=true`.

## Команды

| Команда                                                     | Действие                                                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | проверки всех пакетов через Turborepo                                                                                                                                    |
| `pnpm format` / `pnpm format:check`                         | Prettier                                                                                                                                                                 |
| `pnpm test:integration`                                     | интеграционные тесты API на реальных PostgreSQL + Redis (БД `*_test` создаётся автоматически)                                                                            |
| `pnpm e2e:up && pnpm e2e:seed`                              | Изолированный E2E-стенд (profile `e2e`: БД `<POSTGRES_DB>_e2e`, web :5273, API :3100) — тесты не засоряют dev-БД                                                         |
| `pnpm test:e2e`                                             | Playwright (desktop + mobile) против E2E-стенда; против dev-стенда (:5173) запуск отклоняется; первый раз: `pnpm --filter @izumrud/web exec playwright install chromium` |
| `pnpm db:migrate`                                           | применить новые миграции (`prisma migrate deploy`, без сброса данных)                                                                                                    |
| `pnpm db:migrate:dev -- --create-only --name <name>`        | создать миграцию для ручной проверки                                                                                                                                     |
| `pnpm db:seed`                                              | справочник разрешений, роли, администратор                                                                                                                               |
| `pnpm db:studio`                                            | Prisma Studio                                                                                                                                                            |

Pre-commit (Husky + lint-staged): ESLint без предупреждений + Prettier для изменённых файлов.

## Production

```bash
export CORS_ORIGINS_PROD=https://izumrud.example.kz WEB_ORIGIN_PROD=https://izumrud.example.kz
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api node dist/prisma/seed.js
```

Что меняет `docker-compose.prod.yml`:

- наружу опубликован только `web` (nginx, порт `WEB_HTTP_PORT`, по умолчанию 8080); PostgreSQL, Redis,
  MinIO и API — только во внутренней сети;
- API: production-образ (non-root, read-only FS, `no-new-privileges`), `NODE_ENV=production`,
  Secure-cookie обязательны, Swagger выключен (`SWAGGER_ENABLED_PROD=true` включает его под Basic Auth
  с `SWAGGER_USER`/`SWAGGER_PASSWORD`), HSTS;
- миграции — отдельный образ `migrator` (`prisma migrate deploy`);
- bucket не создаётся автоматически (`S3_AUTO_CREATE_BUCKET_PROD=false`): создайте приватный bucket
  `S3_BUCKET` и выдайте API ключ с минимальными правами, иначе `/health/ready` покажет `storage: down`.

TLS терминируется на внешнем reverse proxy / балансировщике (`TRUST_PROXY_HOPS` — число прокси перед API).
Для production используйте отдельный `.env` с уникальными секретами; бэкапы PostgreSQL и MinIO
настраиваются отдельно (см. docs/architecture.md, раздел 6).

Webhook CRM (`POST /api/v1/integrations/amocrm/webhook/:connectionId`): секрет подключения передавайте в
заголовке `X-Webhook-Token`. Параметр `?token=` поддерживается только для CRM, которые не умеют задавать заголовки
(AmoCRM); в этом случае reverse proxy / балансировщик / APM **не должны логировать query string** для этого пути
(например, в nginx — отдельный `log_format` с `$uri` вместо `$request_uri` для `location /api/v1/integrations/`),
иначе секрет попадёт в журналы доступа. При утечке — перевыпустите секрет в настройках подключения.

## Диагностика

```bash
docker compose ps                         # состояние и healthchecks
docker compose logs -f api                # логи API (pino, без токенов/паролей/query-строк)
docker compose logs api-migrate           # результат миграций
curl -s localhost:3000/api/v1/health/ready | jq   # database / redis / storage
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
docker compose exec api pnpm --filter @izumrud/api prisma:migrate:status
```

## Типовые проблемы

| Симптом                                                                    | Решение                                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `api` не становится healthy, в логах «Некорректная конфигурация окружения» | Проверьте `.env`: обязательные переменные и длину `JWT_ACCESS_SECRET` (≥ 32)                     |
| `api-migrate` завершился с ошибкой                                         | `docker compose logs api-migrate`; проверьте `POSTGRES_*` в `.env`                               |
| Порт 5432/6379/9000/3000/5173 занят                                        | Измените `*_PORT` в `.env` (порты слушают только 127.0.0.1)                                      |
| `/health/ready` → `storage: down`                                          | В dev — убедитесь, что `minio` запущен и `S3_AUTO_CREATE_BUCKET=true`; в prod — создайте bucket  |
| Вход работает, но после перезагрузки страницы выкидывает на логин (Safari) | Safari не принимает Secure-cookie по http://localhost: в dev оставьте `AUTH_COOKIE_SECURE=false` |
| 429 «Слишком много попыток входа»                                          | Лимит `AUTH_RATE_LIMIT_PER_MINUTE` попыток в минуту с IP; подождите минуту                       |
| E2E: «Задайте E2E_ADMIN_EMAIL…»                                            | Заполните `E2E_ADMIN_*` в `.env` (те же, что `SEED_ADMIN_*`) и выполните seed                    |
| После изменения `package.json`/lockfile контейнеры не видят пакет          | `docker compose up -d --build`                                                                   |
| После изменения `schema.prisma` в Docker API не видит новые поля           | `docker compose exec api pnpm --filter @izumrud/api prisma:generate`                             |
| `pnpm install` отклоняет пакет «within the minimumReleaseAge»              | Политика pnpm против свежих (< 1 суток) релизов: используйте предыдущую версию                   |

Внимание: `docker compose down -v` удаляет данные PostgreSQL/Redis/MinIO. Выполняйте только осознанно.
