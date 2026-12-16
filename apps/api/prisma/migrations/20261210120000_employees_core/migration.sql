-- M1 employees_core (docs/employees-payroll-delta.md, §3.1, фаза B1; ТЗ 2.3.1–2.3.2).
-- Только аддитивные изменения: новые таблицы/типы и одна nullable-колонка coaches.employee_id.
-- Заполнение coaches.employee_id — отдельной идемпотентной командой, не миграцией.

-- CreateEnum
CREATE TYPE "employee_status" AS ENUM ('ACTIVE', 'ON_LEAVE', 'DISMISSED');

-- CreateEnum
CREATE TYPE "employee_work_format" AS ENUM ('ON_SITE', 'REMOTE', 'HYBRID');

-- AlterTable
ALTER TABLE "coaches" ADD COLUMN     "employee_id" UUID;

-- Табельный номер по умолчанию (формат временный, Q-HR-06).
CREATE SEQUENCE IF NOT EXISTS "employee_personnel_seq" START WITH 1 INCREMENT BY 1;

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "parent_id" UUID,
    "head_employee_id" UUID,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "positions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "personnel_number" VARCHAR(32) NOT NULL DEFAULT ('E-'::text || lpad((nextval('employee_personnel_seq'::regclass))::text, 6, '0'::text)),
    "last_name" VARCHAR(100) NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "middle_name" VARCHAR(100),
    "search_name" TEXT NOT NULL,
    "photo_file_id" UUID,
    "phone" VARCHAR(20),
    "email" VARCHAR(320),
    "birth_date" DATE,
    "user_id" UUID,
    "status" "employee_status" NOT NULL DEFAULT 'ACTIVE',
    "work_format" "employee_work_format",
    "hired_on" DATE NOT NULL,
    "dismissed_on" DATE,
    "dismissal_reason" VARCHAR(500),
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "department_id" UUID,
    "position_id" UUID NOT NULL,
    "manager_employee_id" UUID,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "reason" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "departments_id_organization_id_key" ON "departments"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "departments_organization_id_name_key" ON "departments"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "positions_id_organization_id_key" ON "positions"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "positions_organization_id_name_key" ON "positions"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "employees_photo_file_id_key" ON "employees"("photo_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "employees_user_id_key" ON "employees"("user_id");

-- CreateIndex
CREATE INDEX "employees_organization_id_status_idx" ON "employees"("organization_id", "status");

-- CreateIndex
CREATE INDEX "employees_search_name_trgm_idx" ON "employees" USING GIN ("search_name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "employees_id_organization_id_key" ON "employees"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "employees_organization_id_personnel_number_key" ON "employees"("organization_id", "personnel_number");

-- CreateIndex
CREATE INDEX "employee_assignments_employee_id_valid_to_idx" ON "employee_assignments"("employee_id", "valid_to");

-- CreateIndex
CREATE INDEX "employee_assignments_branch_id_valid_to_idx" ON "employee_assignments"("branch_id", "valid_to");

-- CreateIndex
CREATE INDEX "employee_assignments_manager_employee_id_idx" ON "employee_assignments"("manager_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "coaches_employee_id_key" ON "coaches"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "coaches_employee_id_organization_id_key" ON "coaches"("employee_id", "organization_id");

-- AddForeignKey
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_id_organization_id_fkey" FOREIGN KEY ("parent_id", "organization_id") REFERENCES "departments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_head_employee_id_organization_id_fkey" FOREIGN KEY ("head_employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_department_id_organization_id_fkey" FOREIGN KEY ("department_id", "organization_id") REFERENCES "departments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_position_id_organization_id_fkey" FOREIGN KEY ("position_id", "organization_id") REFERENCES "positions"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_manager_employee_id_organization_id_fkey" FOREIGN KEY ("manager_employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER SEQUENCE "employee_personnel_seq" OWNED BY "employees"."personnel_number";

-- ===== Ручные ограничения (CHECK / EXCLUDE / триггеры) =====

ALTER TABLE "departments"
  ADD CONSTRAINT "departments_parent_not_self_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_dismissed_after_hired_check"
  CHECK ("dismissed_on" IS NULL OR "dismissed_on" >= "hired_on");
-- Статус «уволен» и дата увольнения согласованы.
ALTER TABLE "employees"
  ADD CONSTRAINT "employees_dismissed_status_check"
  CHECK (("status" = 'DISMISSED') = ("dismissed_on" IS NOT NULL));

ALTER TABLE "employee_assignments"
  ADD CONSTRAINT "employee_assignments_period_check" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  ADD CONSTRAINT "employee_assignments_manager_not_self_check"
    CHECK ("manager_employee_id" IS NULL OR "manager_employee_id" <> "employee_id");

-- Одна открытая основная запись на сотрудника.
CREATE UNIQUE INDEX "employee_assignments_one_open_primary_key"
  ON "employee_assignments" ("employee_id") WHERE "is_primary" AND "valid_to" IS NULL;

-- Периоды основного назначения одного сотрудника не пересекаются.
ALTER TABLE "employee_assignments"
  ADD CONSTRAINT "employee_assignments_primary_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&)
  WHERE ("is_primary");

-- История назначений не перезаписывается: после создания можно только закрыть открытую строку
-- (valid_to); закрытая строка и удаление запрещены.
CREATE OR REPLACE FUNCTION "employee_assignments_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'employee_assignments: удаление запрещено (история назначений)';
  END IF;
  IF OLD."valid_to" IS NOT NULL THEN
    RAISE EXCEPTION 'employee_assignments: закрытое назначение неизменяемо';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."employee_id" IS DISTINCT FROM OLD."employee_id"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id"
     OR NEW."department_id" IS DISTINCT FROM OLD."department_id"
     OR NEW."position_id" IS DISTINCT FROM OLD."position_id"
     OR NEW."manager_employee_id" IS DISTINCT FROM OLD."manager_employee_id"
     OR NEW."is_primary" IS DISTINCT FROM OLD."is_primary"
     OR NEW."valid_from" IS DISTINCT FROM OLD."valid_from"
     OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'employee_assignments: допускается только закрытие назначения (valid_to)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_assignments_guard_trg" BEFORE UPDATE OR DELETE ON "employee_assignments"
  FOR EACH ROW EXECUTE FUNCTION "employee_assignments_guard"();

CREATE TRIGGER "employees_no_delete" BEFORE DELETE ON "employees"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
