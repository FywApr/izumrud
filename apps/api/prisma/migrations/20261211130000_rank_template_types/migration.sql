-- M4a rank_template_types (docs/employees-payroll-delta.md §3.6, фаза B4; ТЗ 2.3.6–2.3.7).
-- Аддитивно: два новых значения enum. Отдельной миграцией, т.к. новое значение enum нельзя
-- использовать в той же транзакции, где оно добавлено. Существующие данные не затрагиваются.
ALTER TYPE "document_template_type" ADD VALUE IF NOT EXISTS 'RANK_APPLICATION';
ALTER TYPE "document_template_type" ADD VALUE IF NOT EXISTS 'RANK_PETITION';
