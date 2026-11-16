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
| 404  | `NOT_FOUND`                                              |                                                                   |
| 409  | `CONFLICT`                                               | Нарушение уникальности (P2002)                                    |
| 429  | `TOO_MANY_REQUESTS`                                      | Rate limit                                                        |
| 503  | `SERVICE_UNAVAILABLE`                                    |                                                                   |
| 500  | `INTERNAL_ERROR`                                         | Детали только в логах по `requestId`                              |

Коды перечислены в `packages/shared/src/api.ts` (`ERROR_CODES`).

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
