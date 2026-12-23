-- Описание шаблона отчёта (ТЗ 2.5.8): необязательное поле, аддитивная миграция.
ALTER TABLE "report_templates" ADD COLUMN "description" VARCHAR(500);
