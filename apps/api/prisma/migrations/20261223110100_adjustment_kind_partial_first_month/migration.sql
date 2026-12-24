-- Ф2 (ADR-085): новый вид корректировки «Неполный первый месяц». Только добавление значения enum
-- (используется приложением после применения миграции); данные не меняются.
ALTER TYPE "adjustment_kind" ADD VALUE IF NOT EXISTS 'RECALC_PARTIAL_FIRST_MONTH';
