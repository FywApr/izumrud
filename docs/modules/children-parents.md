# Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6)

Код: `apps/api/src/modules/children-parents`, `apps/web/src/pages/{children,parents}`,
`apps/web/src/components/children-parents`, контракты — `packages/shared/src/children.ts`.

## Статус по пунктам ТЗ

| Пункт                  | Статус                 | Что сделано / чего нет                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1.1 Список детей     | Частично               | Серверные поиск (ФИО, код, ФИО и телефон родителя; ИИН — отдельным POST по праву), фильтры по статусу, филиалу, возрасту и медсправке, сортировка, пагинация, состояние в URL. Фильтры по группе, тренеру, типу абонемента, задолженности и тегам показаны неактивными до появления источников. Вкладка «Должники» показывает состояние «нет данных» до модуля «Финансы» |
| 2.1.2 Карточка ребёнка | Частично               | Summary и 9 вкладок; работают общие данные, родители, документы, комментарии, история и доп. сведения. Услуги, посещаемость и финансы — честное «не подключено»                                                                                                                                                                                                          |
| 2.1.3 ИИН скрыт        | Реализовано            | ИИН зашифрован в БД, отсутствует в списках, карточках, аудите и URL; просмотр — по `children.iin.read` с записью в аудит                                                                                                                                                                                                                                                 |
| 2.1.4 Несколько услуг  | Частично (архитектура) | Модель не привязывает ребёнка к одной группе/тарифу/тренеру; контракт `services: IntegrationData<ChildServiceSummary[]>`. Сами услуги — модуль 2                                                                                                                                                                                                                         |
| 2.1.5 История          | Частично               | История статусов (отдельная append-only таблица) и журнал аудита: персональные данные, статусы, связи, документы, комментарии. История услуг, переходов и оплат — модули 2 и «Финансы»                                                                                                                                                                                   |
| 2.1.6 Родители         | Частично               | Отдельный реестр и карточка, связь M:N, согласия с историей, выборка получателей рассылки с проверкой согласия. Отправки сообщений, родительского портала, обращений, обратной связи и истории оплат нет                                                                                                                                                                 |

## Модель данных

`children`, `child_branches`, `parents`, `child_parent_relations`, `child_status_history`, `child_comments`,
`child_documents`, `files`, `parent_consents`, `import_batches`, `external_references`
(миграция `20261116212802_children_parents`).

- Ребёнок принадлежит организации и прикреплён к одному или нескольким филиалам (`child_branches`) — это область доступа.
  Групп, тренеров, тарифов и балансов в таблице `children` нет.
- Связь ребёнок–родитель — отдельная таблица с типом родства, основным контактом и законным представителем.
  Дубли связей запрещены уникальным ключом, основной контакт у ребёнка один (частичный уникальный индекс).
  Ребёнок и родитель обязаны быть из одной организации (составные внешние ключи).
- ИИН: `iin_encrypted` (AES-256-GCM) + `iin_hash` (HMAC-SHA256) + `iin_key_version`; уникальность в пределах организации.
- Код ребёнка генерируется последовательностью: `C-000001` (временный формат, Q-B11).
- История статусов и согласий — append-only (триггер в БД).

## Права (`packages/shared/src/permissions.ts`)

`children.read/create/update/archive/history.read/iin.read/iin.search`, `parents.read/create/update/contacts.read`,
`documents.read/medical.read/upload`, `communications.manage`, `personal_data.export` (заведено, экспорт пока не реализован).
Все права выданы только `system_admin`; матрица остальных ролей — Q-A1.

Правила доступа:

- ребёнок виден, если область пользователя покрывает его организацию или любой его филиал;
- объект вне области возвращает 404 (защита от IDOR);
- `organizationId` всегда определяется по филиалу на сервере;
- контакты родителей видны только с `parents.contacts.read`, без этого права поиск по телефону не работает;
- медицинские документы требуют `documents.medical.read`, при этом статус медсправки в реестре виден с `children.read`;
- указание и изменение ИИН требуют `children.iin.read`.

## Статусы (ТЗ 2.1.9)

Ручные переходы: `TRIAL ↔ COLD`. Архивация разрешена из `TRIAL`, `COLD`, `EXPELLED`; восстановление переводит карточку в `COLD`.
`ACTIVE` и `EXPELLED` устанавливаются только операциями модуля 2. Автоматические переходы (после оформления услуги,
через 10 дней после пробного) не реализованы и оставлены для модуля 2. Матрица переходов задана в
`CHILD_MANUAL_STATUS_TRANSITIONS` (Q-C1).

## API

См. Swagger (`/api/docs`, теги `children`, `parents`, `communications`). Основные endpoints:
`GET/POST /children`, `GET/PATCH /children/:id`, `PATCH /children/:id/status`, `POST /children/:id/archive|restore`,
`GET /children/:id/status-history`, `GET /children/:id/sensitive/iin`, `POST /children/search/iin`,
`GET/POST /children/:id/parents`, `PATCH/DELETE /children/:id/parents/:relationId`, `GET /children/:id/history`,
`GET/POST/PATCH /children/:id/comments[/:commentId]`, `GET/POST /children/:id/documents`,
`PATCH /children/:id/documents/:documentId`, `GET /children/:id/documents/:documentId/content`,
`POST/GET /children/:id/photo`, `GET/POST /parents`, `GET/PATCH /parents/:id`, `GET/POST /parents/:id/children`,
`GET/POST /parents/:id/consents`, `GET /parents/:id/history`, `POST /communications/audience-preview`,
`GET /access/branches?permission=`.

Дубли: `409 POSSIBLE_DUPLICATE` со списком `conflicts` (только записи из области пользователя). После подтверждения
запрос повторяется с `confirmDuplicate: true`. Точный дубль ИИН — `409 CONFLICT` без обхода.

## Интеграция с модулем 2 «Зачисление и услуги»

1. Таблица услуг ребёнка, например `child_services`:
   - `child_id`, `group_id`, `tariff_id`, выбранные дни, `branch_id`;
   - историческая цена `NUMERIC(14,2)`, `starts_at`, `ends_at`, статус;
   - изменения условий оформляются новой версией, прежняя закрывается датой.
2. Провайдер, заполняющий `ChildIntegrations.services/groups/coaches` значением `{ status: 'AVAILABLE', data }`.
   Точка подключения — `childIntegrationsNotConnected()` в `shared/integrations.ts`.
3. Прикрепление к филиалу при оформлении услуги — добавлять запись в `child_branches` (область доступа).
4. Смена статуса — через единственную точку `ChildrenService.applyStatus`. Для ACTIVE/EXPELLED понадобится
   методы-операции зачисления и отчисления, расширяющие матрицу переходов, в той же транзакции, что и услуги.
5. Реестр детей: фильтры по группе, тренеру и типу абонемента — добавить условия в `ChildrenService.list`
   и включить соответствующие элементы в `ChildrenFilters`.

## Импорт из «Зеро»

Описание схемы — [`docs/import-zero.md`](../import-zero.md).
