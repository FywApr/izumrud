# Соглашения API

## Базовое

- REST, JSON, UTF-8. Префикс и версия: `/api/v1/...`.
- Swagger UI: `/api/docs`, OpenAPI JSON: `/api/docs/openapi.json` (dev).
- Все endpoints требуют `Authorization: Bearer <access token>`, кроме помеченных `@Public()`
  (login, refresh, logout, health).
- Ресурсы — существительные во множественном числе, kebab-case: `/audit-logs`, `/access/roles`.
- Даты — ISO 8601 с зоной (`2026-11-16T20:29:53.055Z`). Деньги — строкой (`"12500.00"`).
- Идентификаторы — UUID.
- Каждый ответ содержит заголовок `X-Request-Id` (можно передать свой; формат `[A-Za-z0-9._-]{8,100}`).

## Пагинация и фильтры

Запрос: `?page=1&pageSize=20` (максимум 100) + фильтры полями query.
Ответ:

```json
{ "items": [ ... ], "meta": { "page": 1, "pageSize": 20, "total": 31, "totalPages": 2 } }
```

Фильтр по филиалу/организации **никогда не расширяет** доступ: сервер пересекает его с областью
пользователя (запрос чужого филиала возвращает пустой список, а не данные).

## Формат ошибок

```json
{
  "statusCode": 400,
  "code": "VALIDATION_ERROR",
  "message": "Ошибка валидации входных данных",
  "details": [{ "field": "email", "messages": ["Укажите корректный email"] }],
  "requestId": "10569480-54be-4454-ba89-3666d5376e71",
  "timestamp": "2026-11-16T20:29:52.977Z",
  "path": "/api/v1/auth/login"
}
```

| HTTP | code                                                     | Когда                                                             |
| ---- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`, `BAD_REQUEST`                        | Некорректные данные; значения полей в ответ не возвращаются       |
| 401  | `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `SESSION_EXPIRED` | Нет/недействителен токен; неверный логин; сессия истекла/отозвана |
| 403  | `FORBIDDEN`, `CSRF_TOKEN_INVALID`                        | Нет разрешения или ресурс вне области; CSRF                       |
| 403  | `PAYROLL_SELF_ACTION_FORBIDDEN`                          | Зарплата: действие над собственной ведомостью (см. ниже)          |
| 403  | `PAYROLL_SELF_APPROVAL_FORBIDDEN`                        | Зарплата: утверждающий = передавший период на утверждение         |
| 404  | `NOT_FOUND`                                              |                                                                   |
| 409  | `CONFLICT`                                               | Нарушение уникальности (P2002)                                    |
| 409  | `PAYROLL_*`, `IDEMPOTENCY_KEY_REUSED`                    | Зарплата: уточнённые конфликты (см. ниже)                         |
| 429  | `TOO_MANY_REQUESTS`                                      | Rate limit                                                        |
| 503  | `SERVICE_UNAVAILABLE`                                    |                                                                   |
| 500  | `INTERNAL_ERROR`                                         | Детали только в логах по `requestId`                              |

Коды перечислены в `packages/shared/src/api.ts` (`ERROR_CODES`).

Зарплата (`/payroll`, ADR-057) — 409 с кодом вместо разбора текста:
`PAYROLL_RUN_IN_PROGRESS` (расчёт/переход периода уже выполняется — повторить позже),
`PAYROLL_RUN_STALE` (настройки, разовые, корректировки или состав утверждённых периодов изменились — перезапустить расчёт;
проверяется раньше нерешённых строк), `PAYROLL_RUN_REQUIRED` (нет завершённого расчёта),
`PAYROLL_UNRESOLVED_LINES` (нерешённые строки), `PAYROLL_PERIOD_LOCKED` (статус периода не допускает действие: запуск,
передача, утверждение, возврат, разовые, изменение настроек закрытого месяца), `PAYROLL_PAYOUT_NOT_ALLOWED` (период не
утверждён/уже выплачен, ведомость не актуальна, выплата уже отменена), `PAYROLL_PAYOUT_LIMIT_EXCEEDED` (Σ выплат > «К выплате»),
`IDEMPOTENCY_KEY_REUSED` (ключ запроса использован с другими данными). Прочие конфликты — `CONFLICT`.
Разделение обязанностей (403, security review M1/L6): `PAYROLL_SELF_ACTION_FORBIDDEN` — пользователь, связанный с
карточкой сотрудника (`employees.user_id`), не может по собственной карточке создавать/отменять разовые начисления и
удержания, создавать корректировки, регистрировать и отменять выплаты, утверждать период со своей ведомостью (ранее —
`FORBIDDEN`); `PAYROLL_SELF_APPROVAL_FORBIDDEN` — период утверждает не тот, кто передал его на утверждение
(`submitted_by_id`; решение ожидает подтверждения заказчика, Q-SEC-01). Проверка выполняется до идемпотентного повтора.
Предупреждения расчёта (`warnings[]` в предпросмотре, запуске и обзоре периода): `{code, severity, employeeId?, coachId?,
message, params?}`; `message` не содержит сумм, денежные `params` (`oldValue`, `newValue` у `CORRECTION_STALE`)
возвращаются только при `payroll.read` организации. `GET /payroll/statements/:id`: `projection = FULL` (payroll.read)
или `OWN` (своя ведомость по payroll.read.own: безопасные ключи `basis`, пустые `basisItems`/`snapshot`/`corrections`/
`oneOffItems`/`notes`, `note = null`, у комментариев `authorId = ""`). Право payroll.read.own может быть выдано на
организацию или на филиал назначения сотрудника.
Документы по шаблонам (расчётный лист, документы на разряд): нет действующего шаблона — 409 `TEMPLATE_NOT_UPLOADED`
(текст «Шаблон не загружен: …» сохранён).

## Аутентификация

| Метод | Путь               | Описание                                                                                                                                                 |
| ----- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST  | `/auth/login`      | `{email, password}` → `{accessToken, tokenType, expiresIn}`; cookie `izumrud_rt` (HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth) и `izumrud_csrf` |
| POST  | `/auth/refresh`    | Требует cookie + `X-CSRF-Token: <izumrud_csrf>`. Ротирует refresh token                                                                                  |
| POST  | `/auth/logout`     | Требует CSRF. Отзывает семейство сессий, очищает cookie. 204                                                                                             |
| POST  | `/auth/logout-all` | Bearer. Отзывает все сессии пользователя. 204                                                                                                            |
| GET   | `/auth/me`         | Профиль, эффективные разрешения, назначения доступа                                                                                                      |

Access token: JWT HS256, 15 минут, claims `sub` (user id), `sid` (семейство сессий), `iss`, `aud`.

## Прочие endpoints этапа

| Метод | Путь            | Разрешение                                                           |
| ----- | --------------- | -------------------------------------------------------------------- |
| GET   | `/health/live`  | публичный                                                            |
| GET   | `/health/ready` | публичный; 200/503, статус database/redis/storage без деталей ошибок |
| GET   | `/access/roles` | `access.read`                                                        |
| GET   | `/audit-logs`   | `audit.read` (+ фильтрация по области)                               |

## Правила для новых endpoints

1. DTO на class-validator с `@ApiProperty`; лишние поля отклоняются.
2. `@RequirePermissions(...)` + проверка области конкретного ресурса в сервисе.
3. Изменение критичных данных — `AuditService.record(..., tx)` в транзакции.
4. Не возвращать чувствительные поля без отдельного разрешения; не логировать тела запросов.
5. Ошибки — `AppException` с кодом из `ERROR_CODES`.
