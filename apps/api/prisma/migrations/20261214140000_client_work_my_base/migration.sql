-- B10 «Моя база» (ТЗ 2.4.2; docs/employees-payroll-delta.md §3.5, M8 — часть). Только добавление: новые
-- типы, таблицы, индексы, CHECK и триггеры; существующие таблицы и данные не изменяются.

-- CreateEnum
CREATE TYPE "client_work_event_category" AS ENUM ('CARE', 'POSITIVE', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "client_work_event_type" AS ENUM ('CARE_DAY3', 'CARE_WEEK2', 'CARE_BEFORE_FIRST_RENEWAL', 'CARE_PAYMENT_REMINDER', 'CARE_QUARTERLY', 'POSITIVE_RANK', 'POSITIVE_COMPETITION', 'POSITIVE_MONTH_NO_ABSENCES', 'POSITIVE_BIRTHDAY', 'POSITIVE_ANNIVERSARY', 'POSITIVE_NPS', 'RESULT_TO_PARENT');

-- CreateEnum
CREATE TYPE "client_work_event_close" AS ENUM ('DONE', 'DISMISSED');

-- CreateEnum
CREATE TYPE "nps_trigger" AS ENUM ('CARE_EVENT', 'TRIAL', 'OTHER');

-- CreateEnum
CREATE TYPE "nps_source" AS ENUM ('MANUAL', 'CRM');

-- CreateTable
CREATE TABLE "client_work_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "category" "client_work_event_category" NOT NULL,
    "type" "client_work_event_type" NOT NULL,
    "period_key" VARCHAR(60) NOT NULL,
    "dedupe_key" VARCHAR(200) NOT NULL,
    "occasion_on" DATE NOT NULL,
    "due_on" DATE,
    "detail" VARCHAR(300),
    "source_id" UUID,
    "responsible_user_id" UUID,
    "task_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "close_kind" "client_work_event_close",
    "contact_id" UUID,
    "crm_event_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_work_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "client_work_events_dedupe_key_chk" CHECK (length(btrim("dedupe_key")) > 0),
    -- Вид события соответствует категории.
    CONSTRAINT "client_work_events_category_type_chk" CHECK (
      ("category" = 'CARE' AND "type"::text LIKE 'CARE\_%')
      OR ("category" = 'POSITIVE' AND "type"::text LIKE 'POSITIVE\_%')
      OR ("category" = 'FOLLOW_UP' AND "type" = 'RESULT_TO_PARENT')),
    CONSTRAINT "client_work_events_due_chk" CHECK ("due_on" IS NULL OR "due_on" >= "occasion_on"),
    -- Закрытие: момент и вид задаются вместе.
    CONSTRAINT "client_work_events_close_chk" CHECK (("closed_at" IS NULL) = ("close_kind" IS NULL))
);

-- CreateTable
CREATE TABLE "nps_responses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "parent_id" UUID,
    "trigger" "nps_trigger" NOT NULL,
    "event_id" UUID,
    "score" SMALLINT NOT NULL,
    "comment" VARCHAR(2000),
    "source" "nps_source" NOT NULL DEFAULT 'MANUAL',
    "external_id" VARCHAR(100),
    "request_key" VARCHAR(80),
    "recorded_by_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "nps_responses_pkey" PRIMARY KEY ("id"),
    -- ТЗ 2.4.2: стандартный вопрос NPS с оценкой от 0 до 10.
    CONSTRAINT "nps_responses_score_chk" CHECK ("score" BETWEEN 0 AND 10),
    CONSTRAINT "nps_responses_event_chk" CHECK ("trigger" <> 'CARE_EVENT' OR "event_id" IS NOT NULL),
    CONSTRAINT "nps_responses_crm_external_chk" CHECK ("source" <> 'CRM' OR "external_id" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "organization_client_care_settings" (
    "organization_id" UUID NOT NULL,
    "day3_enabled" BOOLEAN NOT NULL DEFAULT true,
    "day3_day" SMALLINT NOT NULL DEFAULT 3,
    "week2_enabled" BOOLEAN NOT NULL DEFAULT true,
    "week2_day" SMALLINT NOT NULL DEFAULT 8,
    "before_renewal_enabled" BOOLEAN NOT NULL DEFAULT true,
    "before_renewal_days" SMALLINT NOT NULL DEFAULT 7,
    "payment_reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
    "payment_reminder_days" SMALLINT NOT NULL DEFAULT 3,
    "quarterly_enabled" BOOLEAN NOT NULL DEFAULT true,
    "nps_positive_threshold" SMALLINT DEFAULT 9,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_client_care_settings_pkey" PRIMARY KEY ("organization_id"),
    CONSTRAINT "organization_client_care_settings_day3_chk" CHECK ("day3_day" BETWEEN 1 AND 7),
    CONSTRAINT "organization_client_care_settings_week2_chk" CHECK ("week2_day" BETWEEN 8 AND 14),
    CONSTRAINT "organization_client_care_settings_renewal_chk" CHECK ("before_renewal_days" BETWEEN 1 AND 60),
    CONSTRAINT "organization_client_care_settings_payment_chk" CHECK ("payment_reminder_days" BETWEEN 1 AND 15),
    CONSTRAINT "organization_client_care_settings_nps_chk" CHECK ("nps_positive_threshold" IS NULL OR "nps_positive_threshold" BETWEEN 0 AND 10)
);

-- CreateIndex
CREATE UNIQUE INDEX "client_work_events_dedupe_key_key" ON "client_work_events"("dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "client_work_events_task_id_key" ON "client_work_events"("task_id");

-- CreateIndex
CREATE INDEX "client_work_events_child_id_created_at_idx" ON "client_work_events"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "client_work_events_responsible_user_id_closed_at_idx" ON "client_work_events"("responsible_user_id", "closed_at");

-- CreateIndex
CREATE INDEX "client_work_events_organization_id_type_occasion_on_idx" ON "client_work_events"("organization_id", "type", "occasion_on");

-- CreateIndex
CREATE UNIQUE INDEX "client_work_events_id_child_id_key" ON "client_work_events"("id", "child_id");

-- CreateIndex
CREATE UNIQUE INDEX "nps_responses_request_key_key" ON "nps_responses"("request_key");

-- CreateIndex
CREATE INDEX "nps_responses_child_id_recorded_at_idx" ON "nps_responses"("child_id", "recorded_at");

-- CreateIndex
CREATE INDEX "nps_responses_organization_id_recorded_at_idx" ON "nps_responses"("organization_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "nps_responses_source_external_id_key" ON "nps_responses"("source", "external_id");

-- AddForeignKey
ALTER TABLE "client_work_events" ADD CONSTRAINT "client_work_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_work_events" ADD CONSTRAINT "client_work_events_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_work_events" ADD CONSTRAINT "client_work_events_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_work_events" ADD CONSTRAINT "client_work_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_work_events" ADD CONSTRAINT "client_work_events_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "child_contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nps_responses" ADD CONSTRAINT "nps_responses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nps_responses" ADD CONSTRAINT "nps_responses_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nps_responses" ADD CONSTRAINT "nps_responses_parent_id_organization_id_fkey" FOREIGN KEY ("parent_id", "organization_id") REFERENCES "parents"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nps_responses" ADD CONSTRAINT "nps_responses_event_id_child_id_fkey" FOREIGN KEY ("event_id", "child_id") REFERENCES "client_work_events"("id", "child_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_client_care_settings" ADD CONSTRAINT "organization_client_care_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- События: удаления нет; суть события (ребёнок, вид, период, ключ, дата повода, источник) неизменяема;
-- закрытие однократное (повторно закрыть или «открыть» нельзя).
CREATE OR REPLACE FUNCTION "client_work_events_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'client_work_events: события не удаляются' USING ERRCODE = '23514';
  END IF;
  IF (NEW."organization_id", NEW."branch_id", NEW."child_id", NEW."category", NEW."type", NEW."period_key",
      NEW."dedupe_key", NEW."occasion_on", NEW."source_id", NEW."created_at")
     IS DISTINCT FROM
     (OLD."organization_id", OLD."branch_id", OLD."child_id", OLD."category", OLD."type", OLD."period_key",
      OLD."dedupe_key", OLD."occasion_on", OLD."source_id", OLD."created_at") THEN
    RAISE EXCEPTION 'client_work_events: суть события неизменяема' USING ERRCODE = '23514';
  END IF;
  IF OLD."task_id" IS NOT NULL AND NEW."task_id" IS DISTINCT FROM OLD."task_id" THEN
    RAISE EXCEPTION 'client_work_events: связь с задачей неизменяема' USING ERRCODE = '23514';
  END IF;
  IF OLD."closed_at" IS NOT NULL AND (NEW."closed_at", NEW."close_kind", NEW."closed_by_id")
       IS DISTINCT FROM (OLD."closed_at", OLD."close_kind", OLD."closed_by_id") THEN
    RAISE EXCEPTION 'client_work_events: событие уже закрыто' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "client_work_events_guard_trg" BEFORE UPDATE OR DELETE ON "client_work_events"
  FOR EACH ROW EXECUTE FUNCTION "client_work_events_guard"();

-- NPS: append-only (ответы не меняются и не удаляются).
CREATE OR REPLACE FUNCTION "nps_responses_guard"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'nps_responses: ответы NPS неизменяемы' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "nps_responses_guard_trg" BEFORE UPDATE OR DELETE ON "nps_responses"
  FOR EACH ROW EXECUTE FUNCTION "nps_responses_guard"();

