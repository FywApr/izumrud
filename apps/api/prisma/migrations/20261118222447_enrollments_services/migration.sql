-- CreateEnum
CREATE TYPE "training_level" AS ENUM ('BEGINNER', 'SPORT');

-- CreateEnum
CREATE TYPE "tariff_category" AS ENUM ('GROUP', 'INDIVIDUAL', 'ADDITIONAL', 'PROGRAM_STAGING', 'TRIAL', 'SINGLE', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE');

-- CreateEnum
CREATE TYPE "price_scope" AS ENUM ('NETWORK', 'CITY', 'BRANCHES');

-- CreateEnum
CREATE TYPE "child_service_status" AS ENUM ('ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "service_end_reason" AS ENUM ('COMPLETED', 'EXPELLED');

-- CreateEnum
CREATE TYPE "sale_type" AS ENUM ('FIRST_SALE', 'RENEWAL', 'RETURNING_CLIENT');

-- CreateEnum
CREATE TYPE "discount_type" AS ENUM ('NONE', 'LARGE_FAMILY', 'FAMILY', 'PROMO', 'PREPAY_3_6', 'PREPAY_12', 'OTHER', 'SPECIAL');

-- CreateEnum
CREATE TYPE "condition_kind" AS ENUM ('CREATED', 'CONDITIONS_CHANGED', 'TRANSFER');

-- CreateEnum
CREATE TYPE "change_request_status" AS ENUM ('CREATED', 'CHECKED', 'APPROVED', 'EXECUTED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "city" VARCHAR(120);

-- CreateTable
CREATE TABLE "directions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "directions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coaches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "full_name" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(20),
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coaches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coach_branches" (
    "coach_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coach_branches_pkey" PRIMARY KEY ("coach_id","branch_id")
);

-- CreateTable
CREATE TABLE "halls" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "halls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "groups" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "direction_id" UUID NOT NULL,
    "level" "training_level" NOT NULL,
    "coach_id" UUID NOT NULL,
    "hall_id" UUID NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 23,
    "is_competitive" BOOLEAN NOT NULL DEFAULT false,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_slots" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "hall_id" UUID NOT NULL,
    "coach_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "end_minute" SMALLINT NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariffs" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "category" "tariff_category" NOT NULL,
    "direction_id" UUID,
    "level" "training_level",
    "lessons_per_week" SMALLINT,
    "lessons_per_month" SMALLINT,
    "lesson_duration_minutes" SMALLINT,
    "validity_days" SMALLINT,
    "territory" "price_scope" NOT NULL DEFAULT 'NETWORK',
    "territory_city" VARCHAR(120),
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tariffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariff_branches" (
    "tariff_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,

    CONSTRAINT "tariff_branches_pkey" PRIMARY KEY ("tariff_id","branch_id")
);

-- CreateTable
CREATE TABLE "tariff_price_versions" (
    "id" UUID NOT NULL,
    "tariff_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "surcharge_amount" DECIMAL(14,2),
    "currency" CHAR(3) NOT NULL DEFAULT 'KZT',
    "effective_from" DATE NOT NULL,
    "scope" "price_scope" NOT NULL,
    "city" VARCHAR(120),
    "comment" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tariff_price_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariff_price_version_branches" (
    "price_version_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,

    CONSTRAINT "tariff_price_version_branches_pkey" PRIMARY KEY ("price_version_id","branch_id")
);

-- CreateTable
CREATE TABLE "child_services" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "group_id" UUID,
    "coach_id" UUID,
    "tariff_id" UUID NOT NULL,
    "category" "tariff_category" NOT NULL,
    "status" "child_service_status" NOT NULL DEFAULT 'ACTIVE',
    "start_date" DATE NOT NULL,
    "planned_end_date" DATE,
    "ended_on" DATE,
    "end_reason" "service_end_reason",
    "end_comment" TEXT,
    "sale_type" "sale_type",
    "voucher_application_number" VARCHAR(64),
    "comment" TEXT,
    "created_by_id" UUID,
    "ended_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "child_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_service_conditions" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" "condition_kind" NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "branch_id" UUID NOT NULL,
    "group_id" UUID,
    "coach_id" UUID,
    "tariff_id" UUID NOT NULL,
    "price_version_id" UUID NOT NULL,
    "tariff_snapshot" JSONB NOT NULL,
    "duration_months" SMALLINT NOT NULL,
    "base_price" DECIMAL(14,2) NOT NULL,
    "discount_type" "discount_type" NOT NULL DEFAULT 'NONE',
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount_valid_until" DATE,
    "discount_relative_child_id" UUID,
    "discount_reason" TEXT,
    "surcharge_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "final_price" DECIMAL(14,2) NOT NULL,
    "voucher_funding_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "parent_amount" DECIMAL(14,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'KZT',
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_service_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_service_condition_slots" (
    "condition_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "end_minute" SMALLINT NOT NULL,

    CONSTRAINT "child_service_condition_slots_pkey" PRIMARY KEY ("condition_id","slot_id")
);

-- CreateTable
CREATE TABLE "service_sales" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "sale_type" "sale_type" NOT NULL,
    "sold_by_id" UUID,
    "sold_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "previous_service_id" UUID,
    "gap_reference_date" DATE,
    "attribution" VARCHAR(32) NOT NULL,
    "final_price" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "service_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_transfers" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "from_condition_id" UUID NOT NULL,
    "to_condition_id" UUID NOT NULL,
    "transfer_date" DATE NOT NULL,
    "from_branch_id" UUID NOT NULL,
    "to_branch_id" UUID NOT NULL,
    "from_group_id" UUID,
    "to_group_id" UUID,
    "from_coach_id" UUID,
    "to_coach_id" UUID,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_change_requests" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "status" "change_request_status" NOT NULL DEFAULT 'CREATED',
    "effective_from" DATE NOT NULL,
    "proposed" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "result_condition_id" UUID,
    "parent_notified_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_change_request_events" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "from_status" "change_request_status",
    "to_status" "change_request_status" NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "comment" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_change_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "directions_name_key" ON "directions"("name");

-- CreateIndex
CREATE INDEX "coaches_organization_id_idx" ON "coaches"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "coaches_id_organization_id_key" ON "coaches"("id", "organization_id");

-- CreateIndex
CREATE INDEX "coach_branches_branch_id_idx" ON "coach_branches"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "halls_id_branch_id_key" ON "halls"("id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "halls_branch_id_name_key" ON "halls"("branch_id", "name");

-- CreateIndex
CREATE INDEX "groups_branch_id_status_idx" ON "groups"("branch_id", "status");

-- CreateIndex
CREATE INDEX "groups_coach_id_idx" ON "groups"("coach_id");

-- CreateIndex
CREATE UNIQUE INDEX "groups_id_branch_id_key" ON "groups"("id", "branch_id");

-- CreateIndex
CREATE INDEX "schedule_slots_group_id_idx" ON "schedule_slots"("group_id");

-- CreateIndex
CREATE INDEX "tariffs_category_status_idx" ON "tariffs"("category", "status");

-- CreateIndex
CREATE INDEX "tariff_branches_branch_id_idx" ON "tariff_branches"("branch_id");

-- CreateIndex
CREATE INDEX "tariff_price_versions_tariff_id_effective_from_idx" ON "tariff_price_versions"("tariff_id", "effective_from");

-- CreateIndex
CREATE INDEX "tariff_price_version_branches_branch_id_idx" ON "tariff_price_version_branches"("branch_id");

-- CreateIndex
CREATE INDEX "child_services_child_id_status_idx" ON "child_services"("child_id", "status");

-- CreateIndex
CREATE INDEX "child_services_branch_id_status_idx" ON "child_services"("branch_id", "status");

-- CreateIndex
CREATE INDEX "child_services_group_id_status_idx" ON "child_services"("group_id", "status");

-- CreateIndex
CREATE INDEX "child_service_conditions_service_id_valid_from_idx" ON "child_service_conditions"("service_id", "valid_from");

-- CreateIndex
CREATE INDEX "child_service_conditions_coach_id_valid_from_idx" ON "child_service_conditions"("coach_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "child_service_conditions_service_id_version_key" ON "child_service_conditions"("service_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "service_sales_service_id_key" ON "service_sales"("service_id");

-- CreateIndex
CREATE INDEX "service_sales_child_id_idx" ON "service_sales"("child_id");

-- CreateIndex
CREATE INDEX "service_sales_sold_at_idx" ON "service_sales"("sold_at");

-- CreateIndex
CREATE INDEX "service_transfers_service_id_transfer_date_idx" ON "service_transfers"("service_id", "transfer_date");

-- CreateIndex
CREATE INDEX "service_change_requests_service_id_status_idx" ON "service_change_requests"("service_id", "status");

-- CreateIndex
CREATE INDEX "service_change_request_events_request_id_created_at_idx" ON "service_change_request_events"("request_id", "created_at");

-- AddForeignKey
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_branches" ADD CONSTRAINT "coach_branches_coach_id_organization_id_fkey" FOREIGN KEY ("coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_branches" ADD CONSTRAINT "coach_branches_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halls" ADD CONSTRAINT "halls_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "groups" ADD CONSTRAINT "groups_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "groups" ADD CONSTRAINT "groups_direction_id_fkey" FOREIGN KEY ("direction_id") REFERENCES "directions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "groups" ADD CONSTRAINT "groups_coach_id_organization_id_fkey" FOREIGN KEY ("coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "groups" ADD CONSTRAINT "groups_hall_id_branch_id_fkey" FOREIGN KEY ("hall_id", "branch_id") REFERENCES "halls"("id", "branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_group_id_branch_id_fkey" FOREIGN KEY ("group_id", "branch_id") REFERENCES "groups"("id", "branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_hall_id_branch_id_fkey" FOREIGN KEY ("hall_id", "branch_id") REFERENCES "halls"("id", "branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariffs" ADD CONSTRAINT "tariffs_direction_id_fkey" FOREIGN KEY ("direction_id") REFERENCES "directions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_branches" ADD CONSTRAINT "tariff_branches_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_branches" ADD CONSTRAINT "tariff_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_price_version_branches" ADD CONSTRAINT "tariff_price_version_branches_price_version_id_fkey" FOREIGN KEY ("price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_price_version_branches" ADD CONSTRAINT "tariff_price_version_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_ended_by_id_fkey" FOREIGN KEY ("ended_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_price_version_id_fkey" FOREIGN KEY ("price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_condition_slots" ADD CONSTRAINT "child_service_condition_slots_condition_id_fkey" FOREIGN KEY ("condition_id") REFERENCES "child_service_conditions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_condition_slots" ADD CONSTRAINT "child_service_condition_slots_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "schedule_slots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_sold_by_id_fkey" FOREIGN KEY ("sold_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_transfers" ADD CONSTRAINT "service_transfers_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_transfers" ADD CONSTRAINT "service_transfers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_change_requests" ADD CONSTRAINT "service_change_requests_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_change_requests" ADD CONSTRAINT "service_change_requests_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_change_request_events" ADD CONSTRAINT "service_change_request_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "service_change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_change_request_events" ADD CONSTRAINT "service_change_request_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- Ограничения, которые Prisma не выражает (docs/database-conventions.md)
-- ===========================================================================

-- Справочники
ALTER TABLE "groups" ADD CONSTRAINT "groups_capacity_check" CHECK ("capacity" BETWEEN 1 AND 500);
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_day_check" CHECK ("day_of_week" BETWEEN 1 AND 7);
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_time_check"
  CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");

-- Пересечения регулярного расписания (ТЗ 2.1.20, 2.1.22): зал и тренер не могут быть заняты
-- одновременно двумя действующими слотами.
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_hall_overlap_excl"
  EXCLUDE USING gist ("hall_id" WITH =, "day_of_week" WITH =, int4range("start_minute", "end_minute") WITH &&)
  WHERE ("archived_at" IS NULL);
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_coach_overlap_excl"
  EXCLUDE USING gist ("coach_id" WITH =, "day_of_week" WITH =, int4range("start_minute", "end_minute") WITH &&)
  WHERE ("archived_at" IS NULL);

-- Тарифы
ALTER TABLE "tariffs" ADD CONSTRAINT "tariffs_numbers_check" CHECK (
  ("lessons_per_week" IS NULL OR "lessons_per_week" BETWEEN 1 AND 7) AND
  ("lessons_per_month" IS NULL OR "lessons_per_month" BETWEEN 1 AND 62) AND
  ("lesson_duration_minutes" IS NULL OR "lesson_duration_minutes" BETWEEN 5 AND 600) AND
  ("validity_days" IS NULL OR "validity_days" BETWEEN 1 AND 3660)
);
ALTER TABLE "tariffs" ADD CONSTRAINT "tariffs_territory_city_check"
  CHECK (("territory" = 'CITY') = ("territory_city" IS NOT NULL));

ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_amount_check"
  CHECK ("amount" >= 0 AND ("surcharge_amount" IS NULL OR "surcharge_amount" >= 0));
ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_currency_check" CHECK ("currency" = 'KZT');
ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_city_check"
  CHECK (("scope" = 'CITY') = ("city" IS NOT NULL));

-- Услуги
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_end_check" CHECK (
  ("status" = 'ACTIVE' AND "ended_on" IS NULL AND "end_reason" IS NULL) OR
  ("status" = 'ENDED' AND "ended_on" IS NOT NULL AND "end_reason" IS NOT NULL)
);
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_dates_check"
  CHECK ("planned_end_date" IS NULL OR "planned_end_date" >= "start_date");

ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_money_check" CHECK (
  "base_price" >= 0 AND "discount_amount" >= 0 AND "discount_amount" <= "base_price" AND
  "surcharge_amount" >= 0 AND "final_price" >= 0 AND "voucher_funding_amount" >= 0 AND "parent_amount" >= 0 AND
  "final_price" = "base_price" - "discount_amount" + "surcharge_amount" AND
  "final_price" = "voucher_funding_amount" + "parent_amount"
);
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_percent_check"
  CHECK ("discount_percent" >= 0 AND "discount_percent" <= 100);
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_period_check"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from" - 1);
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_duration_check"
  CHECK ("duration_months" BETWEEN 1 AND 24);
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_currency_check" CHECK ("currency" = 'KZT');
-- Ровно одна открытая версия условий у услуги.
CREATE UNIQUE INDEX "child_service_conditions_open_uniq"
  ON "child_service_conditions" ("service_id") WHERE "valid_to" IS NULL;

-- Одна незавершённая заявка на изменение условий на услугу.
CREATE UNIQUE INDEX "service_change_requests_open_uniq"
  ON "service_change_requests" ("service_id") WHERE "status" IN ('CREATED', 'CHECKED', 'APPROVED');

-- ---------------------------------------------------------------------------
-- Неизменяемость истории
-- ---------------------------------------------------------------------------
CREATE TRIGGER "tariff_price_versions_no_update_delete"
  BEFORE UPDATE OR DELETE ON "tariff_price_versions"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "tariff_price_version_branches_no_update_delete"
  BEFORE UPDATE OR DELETE ON "tariff_price_version_branches"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "child_service_condition_slots_no_update_delete"
  BEFORE UPDATE OR DELETE ON "child_service_condition_slots"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "service_sales_no_update_delete"
  BEFORE UPDATE OR DELETE ON "service_sales"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "service_transfers_no_update_delete"
  BEFORE UPDATE OR DELETE ON "service_transfers"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "service_change_request_events_no_update_delete"
  BEFORE UPDATE OR DELETE ON "service_change_request_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();

-- Версия условий: разрешено только закрыть открытую версию датой окончания (ТЗ 2.1.12).
CREATE FUNCTION "child_service_conditions_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'child_service_conditions: удаление запрещено' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."valid_to" IS NOT NULL THEN
    RAISE EXCEPTION 'child_service_conditions: закрытая версия неизменяема' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'valid_to') IS DISTINCT FROM (to_jsonb(OLD) - 'valid_to') THEN
    RAISE EXCEPTION 'child_service_conditions: можно изменить только valid_to' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "child_service_conditions_guard_trg"
  BEFORE UPDATE OR DELETE ON "child_service_conditions"
  FOR EACH ROW EXECUTE FUNCTION "child_service_conditions_guard"();

-- Услуги, заявки и слоты расписания не удаляются физически (история).
CREATE FUNCTION "prevent_delete"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '%: физическое удаление запрещено, используйте закрытие/архив', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "child_services_no_delete" BEFORE DELETE ON "child_services"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "service_change_requests_no_delete" BEFORE DELETE ON "service_change_requests"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "schedule_slots_no_delete" BEFORE DELETE ON "schedule_slots"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
