# Разграничение доступа

Требования: ТЗ 3 («серверная проверка прав доступа, разграничение доступа по филиалам и организациям»),
2.1.3 (ИИН по правам), 2.1.11 (отдельные права на финансы, ПДн, медицинские документы, спецусловия),
2.4.10 (франчайзи видит только свои филиалы).

## Модель

```
User ──< AccessAssignment >── Role ──< RolePermission >── Permission
              │
              ├─ scopeType: NETWORK | ORGANIZATION | BRANCH
              ├─ organizationId (для ORGANIZATION, BRANCH)
              ├─ branchId       (для BRANCH)
              └─ validFrom / validTo  (история: назначения закрываются датой, не удаляются)
```

- **Роль** даёт набор разрешений, но **не** определяет данные.
- **Назначение** задаёт область. Доступ = разрешение роли ∩ область назначения.
- Пользователь может иметь несколько назначений (например, тренер в двух филиалах).
- Согласованность области гарантирует БД: CHECK `access_assignments_scope_check` и составной FK
  `(branch_id, organization_id) → branches(id, organization_id)`.

## Семантика области

| Область        | Доступ                                                              |
| -------------- | ------------------------------------------------------------------- |
| `NETWORK`      | все ресурсы сети, включая ресурсы уровня сети (без организации)     |
| `ORGANIZATION` | ресурсы организации и **всех её филиалов**                          |
| `BRANCH`       | только ресурсы этого филиала; ресурсы уровня организации недоступны |

Реализация: `apps/api/src/modules/access-control/access-context.ts` (покрыта unit-тестами).

## Проверка на сервере

1. `JwtAuthGuard` (глобальный): подпись/срок JWT, активность пользователя, неотозванность сессии.
2. `PermissionsGuard` (глобальный): `@RequirePermissions('audit.read')` — разрешение хотя бы в одной области.
3. В сервисе — проверка конкретного ресурса:
   - одиночный ресурс: `access.assertCanAccess(ctx, PERMISSION, { organizationId, branchId })`;
   - списки: `ctx.scopeFilter(PERMISSION)` → `all` / `scoped {organizationIds, branchIds}` / `none`,
     пересекается с фильтрами запроса.
4. Контекст загружается из БД на каждый запрос (права не хранятся в JWT) — отзыв действует сразу.

Frontend использует `user.permissions` из `/auth/me` только для скрытия недоступных действий.

## Роли (системные, seed)

`system_admin`, `network_manager`, `branch_manager`, `administrator`, `coach`, `sales_manager`,
`renewal_manager`. Seed выдаёт **все** разрешения только `system_admin`. Разрешения остальных ролей —
решение заказчика (см. `docs/open-questions.md`, Q-A1); до решения такие пользователи могут войти
и видеть профиль, но не имеют доступа к защищённым данным.

## Разрешения (текущий справочник)

| Код                             | Назначение                                                 |
| ------------------------------- | ---------------------------------------------------------- |
| `users.read` / `users.manage`   | учётные записи сотрудников (UI управления — следующий шаг) |
| `access.read` / `access.manage` | роли и назначения доступа                                  |
| `audit.read`                    | журнал аудита в своей области                              |
| `files.read`                    | временные ссылки на файлы в своей области                  |

Модуль «Дети и родители»: `children.*`, `parents.*`, `documents.*`, `communications.manage`,
`personal_data.export` — описание и правила области см. [docs/modules/children-parents.md](modules/children-parents.md).
Разрешения следующих модулей добавляются в `packages/shared/src/permissions.ts` вместе с ними.

## Файлы

`StorageService.createDownloadLink(ctx, { key, organizationId, branchId, permission })` выдаёт
presigned URL (по умолчанию 300 с) только при наличии разрешения в области объекта и совпадении
префикса ключа `org/<org>/branch/<branch>/`. Bucket приватный, публичных политик нет.

## Сессии

- Access JWT — 15 минут, в памяти вкладки.
- Refresh — HttpOnly cookie, ротация при каждом обновлении, скользящий срок 7 дней, абсолютный 30 дней.
- Повторное использование старого refresh token → отзыв всего семейства + запись `auth.refresh_reuse_detected`.
- Блокировка пользователя или logout немедленно закрывают доступ по выданным access token.
