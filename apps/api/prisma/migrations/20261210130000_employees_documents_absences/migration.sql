-- M2 employees_documents_absences (docs/employees-payroll-delta.md, §3.1, фаза B1; ТЗ 2.3.2–2.3.3).
-- Только аддитивные изменения. Добавлено к плану: employee_absence_decisions (история решений по
-- отсутствию) и organization_hr_settings (порог «документ истекает», Q-HR-02).

-- CreateEnum
CREATE TYPE "employee_document_type" AS ENUM ('PSYCHONEURO_CERT', 'TB_CERT', 'NARCO_CERT', 'NO_CRIMINAL_RECORD', 'MED_BOOK', 'CONTRACT', 'OTHER');

-- CreateEnum
CREATE TYPE "employee_absence_kind" AS ENUM ('VACATION', 'SICK_LEAVE', 'OTHER');

-- CreateEnum
CREATE TYPE "employee_absence_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "employee_achievement_kind" AS ENUM ('ACHIEVEMENT', 'QUALIFICATION');

-- CreateTable
CREATE TABLE "employee_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type" "employee_document_type" NOT NULL,
    "title" VARCHAR(255),
    "issued_on" DATE,
    "valid_until" DATE,
    "file_id" UUID NOT NULL,
    "verification_status" "document_verification_status" NOT NULL DEFAULT 'PENDING',
    "verified_at" TIMESTAMPTZ(3),
    "verified_by_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_absences" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "employee_absence_kind" NOT NULL,
    "date_from" DATE NOT NULL,
    "date_to" DATE NOT NULL,
    "basis" VARCHAR(500),
    "comment" TEXT,
    "status" "employee_absence_status" NOT NULL DEFAULT 'PENDING',
    "document_file_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_absences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_absence_decisions" (
    "id" UUID NOT NULL,
    "absence_id" UUID NOT NULL,
    "from_status" "employee_absence_status",
    "to_status" "employee_absence_status" NOT NULL,
    "comment" VARCHAR(1000),
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_absence_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_work_schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "weekly_pattern" JSONB NOT NULL,
    "planned_hours_per_month" DECIMAL(6,2),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_work_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_comments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "author_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_achievements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "employee_achievement_kind" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "year" SMALLINT,
    "description" VARCHAR(1000),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_achievements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_hr_settings" (
    "organization_id" UUID NOT NULL,
    "document_expiring_days" SMALLINT NOT NULL DEFAULT 30,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_hr_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employee_documents_file_id_key" ON "employee_documents"("file_id");

-- CreateIndex
CREATE INDEX "employee_documents_employee_id_type_idx" ON "employee_documents"("employee_id", "type");

-- CreateIndex
CREATE INDEX "employee_documents_organization_id_valid_until_idx" ON "employee_documents"("organization_id", "valid_until");

-- CreateIndex
CREATE UNIQUE INDEX "employee_absences_document_file_id_key" ON "employee_absences"("document_file_id");

-- CreateIndex
CREATE INDEX "employee_absences_employee_id_date_from_idx" ON "employee_absences"("employee_id", "date_from");

-- CreateIndex
CREATE INDEX "employee_absences_organization_id_date_from_date_to_idx" ON "employee_absences"("organization_id", "date_from", "date_to");

-- CreateIndex
CREATE INDEX "employee_absence_decisions_absence_id_created_at_idx" ON "employee_absence_decisions"("absence_id", "created_at");

-- CreateIndex
CREATE INDEX "employee_work_schedules_employee_id_valid_from_idx" ON "employee_work_schedules"("employee_id", "valid_from");

-- CreateIndex
CREATE INDEX "employee_comments_employee_id_created_at_idx" ON "employee_comments"("employee_id", "created_at");

-- CreateIndex
CREATE INDEX "employee_achievements_employee_id_kind_idx" ON "employee_achievements"("employee_id", "kind");

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_absences" ADD CONSTRAINT "employee_absences_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_absences" ADD CONSTRAINT "employee_absences_document_file_id_fkey" FOREIGN KEY ("document_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_absences" ADD CONSTRAINT "employee_absences_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_absence_decisions" ADD CONSTRAINT "employee_absence_decisions_absence_id_fkey" FOREIGN KEY ("absence_id") REFERENCES "employee_absences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_absence_decisions" ADD CONSTRAINT "employee_absence_decisions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_work_schedules" ADD CONSTRAINT "employee_work_schedules_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_work_schedules" ADD CONSTRAINT "employee_work_schedules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_comments" ADD CONSTRAINT "employee_comments_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_comments" ADD CONSTRAINT "employee_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_achievements" ADD CONSTRAINT "employee_achievements_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_achievements" ADD CONSTRAINT "employee_achievements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_hr_settings" ADD CONSTRAINT "organization_hr_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_hr_settings" ADD CONSTRAINT "organization_hr_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===== Ручные ограничения (CHECK / EXCLUDE / триггеры) =====

ALTER TABLE "employee_documents"
  ADD CONSTRAINT "employee_documents_period_check"
  CHECK ("issued_on" IS NULL OR "valid_until" IS NULL OR "valid_until" >= "issued_on");

-- Одна действующая (не архивная) справка/медкнижка каждого типа; новая загрузка архивирует прежнюю.
CREATE UNIQUE INDEX "employee_documents_one_active_per_type_key"
  ON "employee_documents" ("employee_id", "type")
  WHERE "archived_at" IS NULL
    AND "type" IN ('PSYCHONEURO_CERT', 'TB_CERT', 'NARCO_CERT', 'NO_CRIMINAL_RECORD', 'MED_BOOK');

CREATE OR REPLACE FUNCTION "employee_documents_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'employee_documents: удаление запрещено (используйте архивирование)';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."employee_id" IS DISTINCT FROM OLD."employee_id"
     OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."file_id" IS DISTINCT FROM OLD."file_id" THEN
    RAISE EXCEPTION 'employee_documents: тип, сотрудник и файл документа неизменяемы';
  END IF;
  IF OLD."archived_at" IS NOT NULL AND NEW."archived_at" IS DISTINCT FROM OLD."archived_at" THEN
    RAISE EXCEPTION 'employee_documents: архивный документ не восстанавливается';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_documents_guard_trg" BEFORE UPDATE OR DELETE ON "employee_documents"
  FOR EACH ROW EXECUTE FUNCTION "employee_documents_guard"();

ALTER TABLE "employee_absences"
  ADD CONSTRAINT "employee_absences_period_check" CHECK ("date_to" >= "date_from");

-- Активные (ожидающие и согласованные) отсутствия одного сотрудника не пересекаются.
ALTER TABLE "employee_absences"
  ADD CONSTRAINT "employee_absences_active_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("date_from", "date_to", '[]') WITH &&)
  WHERE ("status" IN ('PENDING', 'APPROVED'));

CREATE OR REPLACE FUNCTION "employee_absences_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'employee_absences: удаление запрещено (используйте отмену)';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."employee_id" IS DISTINCT FROM OLD."employee_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."date_from" IS DISTINCT FROM OLD."date_from"
     OR NEW."date_to" IS DISTINCT FROM OLD."date_to" THEN
    RAISE EXCEPTION 'employee_absences: вид и период неизменяемы (отмените и создайте новое)';
  END IF;
  IF OLD."status" IN ('REJECTED', 'CANCELLED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'employee_absences: решение по отсутствию окончательное';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_absences_guard_trg" BEFORE UPDATE OR DELETE ON "employee_absences"
  FOR EACH ROW EXECUTE FUNCTION "employee_absences_guard"();

CREATE TRIGGER "employee_absence_decisions_no_update_delete" BEFORE UPDATE OR DELETE ON "employee_absence_decisions"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();

ALTER TABLE "employee_work_schedules"
  ADD CONSTRAINT "employee_work_schedules_period_check" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  ADD CONSTRAINT "employee_work_schedules_hours_check"
    CHECK ("planned_hours_per_month" IS NULL OR ("planned_hours_per_month" >= 0 AND "planned_hours_per_month" <= 744)),
  ADD CONSTRAINT "employee_work_schedules_pattern_check" CHECK (jsonb_typeof("weekly_pattern") = 'array');

-- Версии графика одного сотрудника не пересекаются.
ALTER TABLE "employee_work_schedules"
  ADD CONSTRAINT "employee_work_schedules_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&);

CREATE OR REPLACE FUNCTION "employee_work_schedules_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'employee_work_schedules: удаление запрещено (история графиков)';
  END IF;
  IF OLD."valid_to" IS NOT NULL THEN
    RAISE EXCEPTION 'employee_work_schedules: закрытая версия неизменяема';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."employee_id" IS DISTINCT FROM OLD."employee_id"
     OR NEW."valid_from" IS DISTINCT FROM OLD."valid_from"
     OR NEW."weekly_pattern" IS DISTINCT FROM OLD."weekly_pattern"
     OR NEW."planned_hours_per_month" IS DISTINCT FROM OLD."planned_hours_per_month" THEN
    RAISE EXCEPTION 'employee_work_schedules: допускается только закрытие версии (valid_to)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_work_schedules_guard_trg" BEFORE UPDATE OR DELETE ON "employee_work_schedules"
  FOR EACH ROW EXECUTE FUNCTION "employee_work_schedules_guard"();

CREATE TRIGGER "employee_comments_no_update_delete" BEFORE UPDATE OR DELETE ON "employee_comments"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();

ALTER TABLE "employee_achievements"
  ADD CONSTRAINT "employee_achievements_year_check" CHECK ("year" IS NULL OR ("year" >= 1900 AND "year" <= 2100));

CREATE TRIGGER "employee_achievements_no_delete" BEFORE DELETE ON "employee_achievements"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();

ALTER TABLE "organization_hr_settings"
  ADD CONSTRAINT "organization_hr_settings_expiring_days_check"
  CHECK ("document_expiring_days" BETWEEN 1 AND 365);
