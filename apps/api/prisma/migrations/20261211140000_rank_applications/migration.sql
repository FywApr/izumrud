-- M4b rank_applications (docs/employees-payroll-delta.md §3.2, фаза B4; ТЗ 2.3.6–2.3.7).
-- Только аддитивные изменения: новые enum и таблицы заявок на разряды, история, присвоенные разряды.
-- Существующие данные не затрагиваются; DROP/TRUNCATE нет.

-- CreateEnum
CREATE TYPE "rank_application_status" AS ENUM ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'FILED', 'CLOSED');

-- CreateEnum
CREATE TYPE "rank_item_outcome" AS ENUM ('PENDING', 'RANK_ASSIGNED', 'REJECTED');

-- CreateTable
CREATE TABLE "rank_applications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "coach_id" UUID NOT NULL,
    "status" "rank_application_status" NOT NULL DEFAULT 'DRAFT',
    "note" VARCHAR(2000),
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by_id" UUID,
    "review_started_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "filed_at" TIMESTAMPTZ(3),
    "filed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "return_count" INTEGER NOT NULL DEFAULT 0,
    "request_key" VARCHAR(100),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rank_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rank_application_items" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "competition_name" VARCHAR(300),
    "competition_date" DATE,
    "result" VARCHAR(300),
    "requested_rank" VARCHAR(100),
    "notes" VARCHAR(2000),
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "application_document_id" UUID,
    "petition_document_id" UUID,
    "documents_generated_at" TIMESTAMPTZ(3),
    "outcome" "rank_item_outcome" NOT NULL DEFAULT 'PENDING',
    "assigned_rank" VARCHAR(100),
    "decided_on" DATE,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_comment" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rank_application_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rank_application_events" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "from_status" "rank_application_status",
    "to_status" "rank_application_status",
    "reason" VARCHAR(1000),
    "data" JSONB,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rank_application_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_rank_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "rank" VARCHAR(100) NOT NULL,
    "assigned_on" DATE NOT NULL,
    "item_id" UUID NOT NULL,
    "recorded_by_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_rank_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rank_applications_request_key_key" ON "rank_applications"("request_key");

-- CreateIndex
CREATE INDEX "rank_applications_branch_id_status_idx" ON "rank_applications"("branch_id", "status");

-- CreateIndex
CREATE INDEX "rank_applications_coach_id_status_idx" ON "rank_applications"("coach_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rank_applications_id_organization_id_key" ON "rank_applications"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "rank_application_items_application_document_id_key" ON "rank_application_items"("application_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "rank_application_items_petition_document_id_key" ON "rank_application_items"("petition_document_id");

-- CreateIndex
CREATE INDEX "rank_application_items_child_id_idx" ON "rank_application_items"("child_id");

-- CreateIndex
CREATE UNIQUE INDEX "rank_application_items_application_id_child_id_key" ON "rank_application_items"("application_id", "child_id");

-- CreateIndex
CREATE INDEX "rank_application_events_application_id_created_at_idx" ON "rank_application_events"("application_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "child_rank_records_item_id_key" ON "child_rank_records"("item_id");

-- CreateIndex
CREATE INDEX "child_rank_records_child_id_assigned_on_idx" ON "child_rank_records"("child_id", "assigned_on");

-- CreateIndex
CREATE INDEX "child_rank_records_organization_id_assigned_on_idx" ON "child_rank_records"("organization_id", "assigned_on");

-- AddForeignKey
ALTER TABLE "rank_applications" ADD CONSTRAINT "rank_applications_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_applications" ADD CONSTRAINT "rank_applications_coach_id_organization_id_fkey" FOREIGN KEY ("coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_applications" ADD CONSTRAINT "rank_applications_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_items" ADD CONSTRAINT "rank_application_items_application_id_organization_id_fkey" FOREIGN KEY ("application_id", "organization_id") REFERENCES "rank_applications"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_items" ADD CONSTRAINT "rank_application_items_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_items" ADD CONSTRAINT "rank_application_items_application_document_id_fkey" FOREIGN KEY ("application_document_id") REFERENCES "generated_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_items" ADD CONSTRAINT "rank_application_items_petition_document_id_fkey" FOREIGN KEY ("petition_document_id") REFERENCES "generated_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_items" ADD CONSTRAINT "rank_application_items_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_events" ADD CONSTRAINT "rank_application_events_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "rank_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_application_events" ADD CONSTRAINT "rank_application_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_rank_records" ADD CONSTRAINT "child_rank_records_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_rank_records" ADD CONSTRAINT "child_rank_records_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "rank_application_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_rank_records" ADD CONSTRAINT "child_rank_records_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===== Ручные ограничения (CHECK / триггеры) =====

ALTER TABLE "rank_applications"
  ADD CONSTRAINT "rank_applications_state_check" CHECK (
    ("status" = 'DRAFT' OR ("submitted_at" IS NOT NULL AND "submitted_by_id" IS NOT NULL))
    AND ("status" NOT IN ('IN_REVIEW', 'FILED', 'CLOSED') OR "review_started_at" IS NOT NULL)
    AND ("status" NOT IN ('FILED', 'CLOSED') OR "filed_at" IS NOT NULL)
    AND (("status" = 'CLOSED') = ("closed_at" IS NOT NULL))
  );

ALTER TABLE "rank_application_items"
  ADD CONSTRAINT "rank_application_items_outcome_check" CHECK (
    ("outcome" = 'PENDING'
       AND "assigned_rank" IS NULL AND "decided_on" IS NULL AND "decided_at" IS NULL)
    OR ("outcome" = 'RANK_ASSIGNED'
       AND length(btrim("assigned_rank")) > 0 AND "decided_on" IS NOT NULL AND "decided_at" IS NOT NULL)
    OR ("outcome" = 'REJECTED'
       AND "decided_at" IS NOT NULL AND length(btrim("decision_comment")) > 0)
  ),
  ADD CONSTRAINT "rank_application_items_overrides_check" CHECK (jsonb_typeof("overrides") = 'object');

ALTER TABLE "rank_applications"
  ADD CONSTRAINT "rank_applications_overrides_check" CHECK (jsonb_typeof("overrides") = 'object');

ALTER TABLE "child_rank_records"
  ADD CONSTRAINT "child_rank_records_rank_check" CHECK (length(btrim("rank")) > 0);

-- Заявка: удаление запрещено; привязка к тренеру/филиалу неизменна; допустимы только переходы
-- DRAFT -> SUBMITTED -> IN_REVIEW -> FILED -> CLOSED и возврат в DRAFT (с историей причины);
-- примечание тренера после отправки не меняется; отправка требует позиций с заполненными
-- соревнованием, результатом и разрядом.
CREATE OR REPLACE FUNCTION "rank_applications_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'rank_applications: удаление запрещено';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id"
     OR NEW."coach_id" IS DISTINCT FROM OLD."coach_id"
     OR NEW."request_key" IS DISTINCT FROM OLD."request_key"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'rank_applications: организация, филиал, тренер и ключ запроса неизменяемы';
  END IF;
  IF OLD."status" = 'CLOSED' AND NEW."status" <> 'CLOSED' THEN
    RAISE EXCEPTION 'rank_applications: закрытая заявка доступна только для чтения';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED')
    OR (OLD."status" = 'SUBMITTED' AND NEW."status" IN ('IN_REVIEW', 'DRAFT'))
    OR (OLD."status" = 'IN_REVIEW' AND NEW."status" IN ('FILED', 'DRAFT'))
    OR (OLD."status" = 'FILED' AND NEW."status" IN ('CLOSED', 'DRAFT'))
  ) THEN
    RAISE EXCEPTION 'rank_applications: недопустимый переход статуса % -> %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" <> 'DRAFT' AND NEW."status" <> 'DRAFT'
     AND NEW."note" IS DISTINCT FROM OLD."note" THEN
    RAISE EXCEPTION 'rank_applications: после отправки заявка не редактируется тренером';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED' THEN
    IF NOT EXISTS (SELECT 1 FROM "rank_application_items" WHERE "application_id" = OLD."id") THEN
      RAISE EXCEPTION 'rank_applications: в заявке нет детей';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "rank_application_items"
       WHERE "application_id" = OLD."id"
         AND (length(btrim(coalesce("competition_name", ''))) = 0
           OR length(btrim(coalesce("result", ''))) = 0
           OR length(btrim(coalesce("requested_rank", ''))) = 0)
    ) THEN
      RAISE EXCEPTION 'rank_applications: заполните соревнование, результат и разряд по каждому ребёнку';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "rank_applications_guard_trg" BEFORE UPDATE OR DELETE ON "rank_applications"
  FOR EACH ROW EXECUTE FUNCTION "rank_applications_guard"();

-- Позиции заявки: данные тренера меняются только пока заявка DRAFT (блокировка родителя
-- FOR SHARE сериализует правку с отправкой); документы привязываются только в IN_REVIEW;
-- решение по разряду — только в FILED и необратимо.
CREATE OR REPLACE FUNCTION "rank_application_items_guard"() RETURNS trigger AS $$
DECLARE
  parent_status "rank_application_status";
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT "status" INTO parent_status FROM "rank_applications" WHERE "id" = OLD."application_id" FOR SHARE;
    IF parent_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'rank_application_items: после отправки заявка не редактируется';
    END IF;
    IF OLD."application_document_id" IS NOT NULL OR OLD."petition_document_id" IS NOT NULL THEN
      RAISE EXCEPTION 'rank_application_items: позицию с сформированными документами удалить нельзя';
    END IF;
    RETURN OLD;
  END IF;
  SELECT "status" INTO parent_status FROM "rank_applications" WHERE "id" = NEW."application_id" FOR SHARE;
  IF TG_OP = 'INSERT' THEN
    IF parent_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'rank_application_items: после отправки заявка не редактируется';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."application_id" IS DISTINCT FROM OLD."application_id"
     OR NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."child_id" IS DISTINCT FROM OLD."child_id" THEN
    RAISE EXCEPTION 'rank_application_items: заявка и ребёнок неизменяемы';
  END IF;
  IF (NEW."competition_name" IS DISTINCT FROM OLD."competition_name"
      OR NEW."competition_date" IS DISTINCT FROM OLD."competition_date"
      OR NEW."result" IS DISTINCT FROM OLD."result"
      OR NEW."requested_rank" IS DISTINCT FROM OLD."requested_rank"
      OR NEW."notes" IS DISTINCT FROM OLD."notes")
     AND parent_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'rank_application_items: после отправки заявка не редактируется';
  END IF;
  IF (NEW."application_document_id" IS DISTINCT FROM OLD."application_document_id"
      OR NEW."petition_document_id" IS DISTINCT FROM OLD."petition_document_id")
     AND (NEW."application_document_id" IS NOT NULL OR NEW."petition_document_id" IS NOT NULL)
     AND parent_status IS DISTINCT FROM 'IN_REVIEW' THEN
    RAISE EXCEPTION 'rank_application_items: документы формируются только при рассмотрении заявки';
  END IF;
  IF OLD."outcome" <> 'PENDING' AND (
       NEW."outcome" IS DISTINCT FROM OLD."outcome"
    OR NEW."assigned_rank" IS DISTINCT FROM OLD."assigned_rank"
    OR NEW."decided_on" IS DISTINCT FROM OLD."decided_on"
    OR NEW."decision_comment" IS DISTINCT FROM OLD."decision_comment") THEN
    RAISE EXCEPTION 'rank_application_items: решение по разряду неизменяемо';
  END IF;
  IF OLD."outcome" = 'PENDING' AND NEW."outcome" <> 'PENDING'
     AND parent_status IS DISTINCT FROM 'FILED' THEN
    RAISE EXCEPTION 'rank_application_items: решение возможно только по поданной заявке';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "rank_application_items_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON "rank_application_items"
  FOR EACH ROW EXECUTE FUNCTION "rank_application_items_guard"();

-- История заявки и присвоенные разряды — append-only (SET NULL по пользователю допустим).
CREATE OR REPLACE FUNCTION "rank_application_events_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'actor_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'actor_id')
     AND NEW."actor_id" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'rank_application_events: история заявки неизменяема';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "rank_application_events_append_only_trg" BEFORE UPDATE OR DELETE ON "rank_application_events"
  FOR EACH ROW EXECUTE FUNCTION "rank_application_events_append_only"();

CREATE OR REPLACE FUNCTION "child_rank_records_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'recorded_by_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'recorded_by_id')
     AND NEW."recorded_by_id" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'child_rank_records: запись о присвоенном разряде неизменяема';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "child_rank_records_append_only_trg" BEFORE UPDATE OR DELETE ON "child_rank_records"
  FOR EACH ROW EXECUTE FUNCTION "child_rank_records_append_only"();
