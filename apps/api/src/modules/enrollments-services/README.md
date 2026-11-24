# Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13) и справочник тарифов (ТЗ 2.2.1–2.2.2)

Описание: `docs/modules/enrollments-services.md`. Открытые вопросы: `docs/open-questions.md` (Q-B4…Q-B9, Q-E*).

- `domain/enrollment-rules.ts` — чистые правила: версия цены, совместимость тарифа и группы, дни,
  классификация продажи, скидки, стоимость (unit-тесты рядом);
- `tariffs/` — справочник тарифов и версий цен (append-only);
- `services/condition-builder.ts` — единая серверная проверка и расчёт условий;
- `services/enrollments.service.ts` — каскад, расчёт, оформление, просмотр;
- `services/service-operations.service.ts` — завершение, отчисление, перевод, заявки на изменение условий;
- `services/child-services.provider.ts` — данные услуг для карточки и реестра детей.
