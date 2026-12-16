-- B11 «Жизненный цикл и причины ухода» (ТЗ 2.4.1, 2.5.3; M8 — часть). Только добавление: новые типы,
-- таблицы, индексы и триггеры; существующие таблицы не изменяются, кроме нового UNIQUE-индекса
-- child_expulsions (id, child_id) — тривиально уникален (id — PK), нужен для составного FK.

-- CreateEnum
CREATE TYPE "leave_reason_source" AS ENUM ('ADMIN', 'PARENT');

-- CreateEnum
CREATE TYPE "leave_reason_channel" AS ENUM ('STAFF', 'CRM');

-- CreateIndex (existing table, additive)
CREATE UNIQUE INDEX "child_expulsions_id_child_id_key" ON "child_expulsions"("id", "child_id");

-- CreateTable
CREATE TABLE "leave_reasons" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_reasons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_reasons_name_chk" CHECK (length(btrim("name")) > 0),
    CONSTRAINT "leave_reasons_sort_order_chk" CHECK ("sort_order" >= 0)
);

-- CreateTable
CREATE TABLE "child_leave_reasons" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "expulsion_id" UUID NOT NULL,
    "source" "leave_reason_source" NOT NULL,
    "channel" "leave_reason_channel" NOT NULL DEFAULT 'STAFF',
    "reason_id" UUID,
    "comment" VARCHAR(2000),
    "contact_id" UUID,
    "crm_inbound_event_id" UUID,
    "previous_id" UUID,
    "request_key" VARCHAR(80),
    "recorded_by_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(3),
    "superseded_by_id" UUID,

    CONSTRAINT "child_leave_reasons_pkey" PRIMARY KEY ("id"),
    -- ТЗ 2.4.1: мнение администратора — по справочнику причин, вносится сотрудником.
    CONSTRAINT "child_leave_reasons_admin_reason_chk" CHECK ("source" <> 'ADMIN' OR "reason_id" IS NOT NULL),
    CONSTRAINT "child_leave_reasons_admin_channel_chk" CHECK ("source" <> 'ADMIN' OR "channel" = 'STAFF'),
    -- Пустая запись не допускается: пункт справочника или текст.
    CONSTRAINT "child_leave_reasons_content_chk" CHECK ("reason_id" IS NOT NULL OR "comment" IS NOT NULL),
    CONSTRAINT "child_leave_reasons_superseded_chk" CHECK ("superseded_by_id" IS NULL OR "superseded_at" IS NOT NULL),
    CONSTRAINT "child_leave_reasons_previous_chk" CHECK ("previous_id" IS NULL OR "previous_id" <> "id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_reasons_id_organization_id_key" ON "leave_reasons"("id", "organization_id");
CREATE INDEX "leave_reasons_organization_id_active_sort_order_idx" ON "leave_reasons"("organization_id", "active", "sort_order");
-- Название уникально в организации без учёта регистра.
CREATE UNIQUE INDEX "leave_reasons_organization_id_name_ci_key" ON "leave_reasons"("organization_id", lower("name"));

CREATE UNIQUE INDEX "child_leave_reasons_previous_id_key" ON "child_leave_reasons"("previous_id");
CREATE UNIQUE INDEX "child_leave_reasons_request_key_key" ON "child_leave_reasons"("request_key");
CREATE INDEX "child_leave_reasons_expulsion_id_source_recorded_at_idx" ON "child_leave_reasons"("expulsion_id", "source", "recorded_at");
CREATE INDEX "child_leave_reasons_child_id_recorded_at_idx" ON "child_leave_reasons"("child_id", "recorded_at");
CREATE INDEX "child_leave_reasons_organization_id_recorded_at_idx" ON "child_leave_reasons"("organization_id", "recorded_at");
CREATE INDEX "child_leave_reasons_reason_id_idx" ON "child_leave_reasons"("reason_id");
-- Одна актуальная причина на (отчисление, источник); ADMIN и PARENT друг друга не заменяют.
CREATE UNIQUE INDEX "child_leave_reasons_current_key" ON "child_leave_reasons"("expulsion_id", "source") WHERE "superseded_at" IS NULL;

-- AddForeignKey
ALTER TABLE "leave_reasons" ADD CONSTRAINT "leave_reasons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_expulsion_id_child_id_fkey" FOREIGN KEY ("expulsion_id", "child_id") REFERENCES "child_expulsions"("id", "child_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_reason_id_organization_id_fkey" FOREIGN KEY ("reason_id", "organization_id") REFERENCES "leave_reasons"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "child_contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_leave_reasons" ADD CONSTRAINT "child_leave_reasons_previous_id_fkey" FOREIGN KEY ("previous_id") REFERENCES "child_leave_reasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only: удаление запрещено; из изменений допускается только однократное закрытие версии
-- (superseded_at / superseded_by_id из NULL). Содержимое причины неизменяемо.
CREATE OR REPLACE FUNCTION "child_leave_reasons_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'child_leave_reasons: история причин ухода не удаляется' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - 'superseded_at' - 'superseded_by_id')
       IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_at' - 'superseded_by_id') THEN
    RAISE EXCEPTION 'child_leave_reasons: запись неизменяема — внесите новую версию' USING ERRCODE = '23514';
  END IF;
  IF OLD."superseded_at" IS NOT NULL THEN
    RAISE EXCEPTION 'child_leave_reasons: версия уже закрыта' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "child_leave_reasons_guard_trg" BEFORE UPDATE OR DELETE ON "child_leave_reasons"
  FOR EACH ROW EXECUTE FUNCTION "child_leave_reasons_guard"();

-- Справочник: удаления нет (только архивация active = false), организация неизменяема.
CREATE OR REPLACE FUNCTION "leave_reasons_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'leave_reasons: удаление запрещено — используйте архивацию' USING ERRCODE = '23514';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id" THEN
    RAISE EXCEPTION 'leave_reasons: организация неизменяема' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "leave_reasons_guard_trg" BEFORE UPDATE OR DELETE ON "leave_reasons"
  FOR EACH ROW EXECUTE FUNCTION "leave_reasons_guard"();
