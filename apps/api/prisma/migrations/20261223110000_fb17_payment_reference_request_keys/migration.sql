-- Доработки 17.12.2026, пакет 2 (А1, П2, Ф2, Ф8). Только аддитивные изменения:
-- новые столбцы со значениями по умолчанию/NULL, новые enum, индексы. Существующие данные не меняются.

-- А1/П2: ключи повтора форм оформления и записи на пробное (повтор не создаёт вторую запись).
ALTER TABLE "child_services" ADD COLUMN "request_key" VARCHAR(64);
ALTER TABLE "trial_bookings" ADD COLUMN "request_key" VARCHAR(64);
CREATE UNIQUE INDEX "child_services_child_id_request_key_key" ON "child_services"("child_id", "request_key");
CREATE UNIQUE INDEX "trial_bookings_child_id_request_key_key" ON "trial_bookings"("child_id", "request_key");

-- Ф8: номер чека/перевода (не уникален — Q-FB17-13) и признак «номер обязателен» у способа оплаты.
ALTER TABLE "payments" ADD COLUMN "external_reference" VARCHAR(100);
ALTER TABLE "payment_methods" ADD COLUMN "requires_reference" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "payments_organization_id_method_id_external_reference_idx"
  ON "payments"("organization_id", "method_id", "external_reference");

-- Ф2: режим первого неполного месяца (ADR-085). По умолчанию PRORATE — прежнее поведение.
CREATE TYPE "partial_first_month_mode" AS ENUM ('PRORATE', 'FULL_THEN_RECALC');
CREATE TYPE "partial_first_month_trigger" AS ENUM ('AFTER_PAYMENT', 'AFTER_FIRST_LESSON');
ALTER TABLE "organization_finance_settings"
  ADD COLUMN "partial_first_month_mode" "partial_first_month_mode" NOT NULL DEFAULT 'PRORATE',
  ADD COLUMN "partial_first_month_trigger" "partial_first_month_trigger",
  ADD COLUMN "partial_first_month_since" TIMESTAMPTZ(3),
  ADD COLUMN "awaiting_reminder_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "awaiting_reminder_time" VARCHAR(5) NOT NULL DEFAULT '18:00';
-- Режим FULL_THEN_RECALC нельзя включить без выбранного момента перерасчёта и даты включения.
ALTER TABLE "organization_finance_settings"
  ADD CONSTRAINT "ofs_partial_first_month_chk" CHECK (
    "partial_first_month_mode" = 'PRORATE'
    OR ("partial_first_month_trigger" IS NOT NULL AND "partial_first_month_since" IS NOT NULL)
  ),
  ADD CONSTRAINT "ofs_awaiting_time_chk" CHECK ("awaiting_reminder_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
