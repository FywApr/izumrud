-- Замечания заказчика от 30.11.2026 (docs/customer-feedback-2026-11-30-delta.md, ADR-049…053).
-- Только аддитивные изменения. Исторические данные не удаляются и не пересчитываются; единственные UPDATE —
-- разовое заполнение новых столбцов из существующих значений (тип оплаты ваучерных услуг, ссылка рабочего
-- статуса на справочник) с временным отключением триггера неизменяемости в этой же транзакции.

-- CreateEnum
CREATE TYPE "service_payment_type" AS ENUM ('REGULAR', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE');

-- AlterEnum
ALTER TYPE "charge_kind" ADD VALUE 'TRIAL';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "adjustment_kind" ADD VALUE 'PRICE_CHANGE';
ALTER TYPE "adjustment_kind" ADD VALUE 'TRIAL_OFFSET';
ALTER TYPE "adjustment_kind" ADD VALUE 'TRIAL_CANCEL';

-- AlterTable
ALTER TABLE "child_services" ADD COLUMN     "payment_type" "service_payment_type" NOT NULL DEFAULT 'REGULAR';

-- AlterTable
ALTER TABLE "child_service_conditions" ADD COLUMN     "payment_type" "service_payment_type" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "surcharge_option_id" UUID;

-- AlterTable
ALTER TABLE "child_service_condition_slots" ADD COLUMN     "child_end_minute" SMALLINT,
ADD COLUMN     "child_start_minute" SMALLINT;

-- AlterTable
ALTER TABLE "organization_task_settings" ADD COLUMN     "trial_cold_after_days" SMALLINT NOT NULL DEFAULT 10,
ADD COLUMN     "trial_offset_window_days" SMALLINT NOT NULL DEFAULT 1,
ADD COLUMN     "voucher_accountant_user_id" UUID;

-- AlterTable
ALTER TABLE "child_work_statuses" ADD COLUMN     "reason" TEXT,
ADD COLUMN     "status_id" UUID,
ALTER COLUMN "status" DROP NOT NULL;

-- AlterTable
ALTER TABLE "organization_risk_settings" ADD COLUMN     "consecutive_absences" SMALLINT,
ADD COLUMN     "critical_debt_day" SMALLINT,
ADD COLUMN     "debt_overdue_day" SMALLINT,
ADD COLUMN     "no_attendance_days" SMALLINT,
ADD COLUMN     "payment_due_day" SMALLINT;

-- AlterTable
ALTER TABLE "trial_bookings" ADD COLUMN     "price" DECIMAL(14,2),
ADD COLUMN     "price_version_id" UUID,
ADD COLUMN     "tariff_id" UUID;

-- AlterTable
ALTER TABLE "organization_finance_settings" ADD COLUMN     "auto_offset_on_accrual" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "charges" ADD COLUMN     "trial_booking_id" UUID,
ALTER COLUMN "service_id" DROP NOT NULL,
ALTER COLUMN "condition_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payment_allocations" ADD COLUMN     "automatic" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tariff_mass_recalculations" ADD COLUMN     "adjustments_total" DECIMAL(14,2),
ADD COLUMN     "previous_price_version_id" UUID,
ADD COLUMN     "retroactive" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "voucher_surcharge_options" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "voucher_surcharge_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_coach_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "coach_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "closed_by_id" UUID,

    CONSTRAINT "accounting_coach_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_status_definitions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "color" VARCHAR(7) NOT NULL,
    "reason_required" BOOLEAN NOT NULL DEFAULT false,
    "comment_required" BOOLEAN NOT NULL DEFAULT false,
    "counts_as_risk" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "legacy_code" "work_status",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_status_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trial_offsets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "trial_booking_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "late" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "adjustment_id" UUID NOT NULL,
    "allocation_operation_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_offsets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "accounting_coach_assignments_coach_id_valid_to_idx" ON "accounting_coach_assignments"("coach_id", "valid_to");

-- CreateIndex
CREATE INDEX "accounting_coach_assignments_user_id_idx" ON "accounting_coach_assignments"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_status_definitions_name_key" ON "work_status_definitions"("name");

-- CreateIndex
CREATE UNIQUE INDEX "work_status_definitions_legacy_code_key" ON "work_status_definitions"("legacy_code");

-- CreateIndex
CREATE UNIQUE INDEX "trial_offsets_child_id_key" ON "trial_offsets"("child_id");

-- CreateIndex
CREATE UNIQUE INDEX "trial_offsets_trial_booking_id_key" ON "trial_offsets"("trial_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "trial_offsets_adjustment_id_key" ON "trial_offsets"("adjustment_id");

-- CreateIndex
CREATE INDEX "child_work_statuses_status_id_idx" ON "child_work_statuses"("status_id");

-- CreateIndex
CREATE UNIQUE INDEX "charges_trial_booking_id_key" ON "charges"("trial_booking_id");

-- AddForeignKey
ALTER TABLE "voucher_surcharge_options" ADD CONSTRAINT "voucher_surcharge_options_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_surcharge_option_id_fkey" FOREIGN KEY ("surcharge_option_id") REFERENCES "voucher_surcharge_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_coach_assignments" ADD CONSTRAINT "accounting_coach_assignments_coach_id_organization_id_fkey" FOREIGN KEY ("coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_coach_assignments" ADD CONSTRAINT "accounting_coach_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_coach_assignments" ADD CONSTRAINT "accounting_coach_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_coach_assignments" ADD CONSTRAINT "accounting_coach_assignments_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_work_statuses" ADD CONSTRAINT "child_work_statuses_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "work_status_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_price_version_id_fkey" FOREIGN KEY ("price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_trial_booking_id_fkey" FOREIGN KEY ("trial_booking_id") REFERENCES "trial_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "charge_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_trial_booking_id_fkey" FOREIGN KEY ("trial_booking_id") REFERENCES "trial_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- 1.8 Справочник рабочих статусов: базовые значения заказчика + прежние значения (неактивны, история)
-- ---------------------------------------------------------------------------
INSERT INTO "work_status_definitions" ("id","name","color","reason_required","comment_required","counts_as_risk","active","sort_order","legacy_code","updated_at") VALUES
  (gen_random_uuid(),'Ходит','#16a34a',false,false,false,true,1,NULL,now()),
  (gen_random_uuid(),'Не ходит','#dc2626',true,false,true,true,2,NULL,now()),
  (gen_random_uuid(),'Отпуск','#2563eb',false,false,false,true,3,NULL,now()),
  (gen_random_uuid(),'Болеет','#d97706',false,false,false,true,4,NULL,now()),
  (gen_random_uuid(),'Заявление','#7c3aed',false,true,false,true,5,NULL,now()),
  (gen_random_uuid(),'Нужно связаться','#64748b',false,false,false,false,101,'NEED_CONTACT',now()),
  (gen_random_uuid(),'В работе','#64748b',false,false,false,false,102,'IN_PROGRESS',now()),
  (gen_random_uuid(),'Ожидаем клиента','#64748b',false,false,false,false,103,'WAITING_CLIENT',now()),
  (gen_random_uuid(),'Запрос в отдел учёта','#64748b',false,false,false,false,104,'ACCOUNTING_REQUEST',now()),
  (gen_random_uuid(),'Вопрос решён','#64748b',false,false,false,false,105,'RESOLVED',now());

ALTER TABLE "child_work_statuses" DISABLE TRIGGER "child_work_statuses_no_update_delete";
UPDATE "child_work_statuses" w SET "status_id" = d."id"
  FROM "work_status_definitions" d WHERE d."legacy_code" = w."status";
ALTER TABLE "child_work_statuses" ENABLE TRIGGER "child_work_statuses_no_update_delete";
ALTER TABLE "child_work_statuses" ALTER COLUMN "status_id" SET NOT NULL;

ALTER TABLE "work_status_definitions" ADD CONSTRAINT "work_status_definitions_color_check"
  CHECK ("color" ~ '^#[0-9a-fA-F]{6}$');
CREATE TRIGGER "work_status_definitions_no_delete" BEFORE DELETE ON "work_status_definitions"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();

-- ---------------------------------------------------------------------------
-- 1.6 Тип оплаты: прежние ваучерные категории → тип оплаты (категория и история не меняются)
-- ---------------------------------------------------------------------------
UPDATE "child_services" SET "payment_type" = "category"::text::"service_payment_type"
  WHERE "category" IN ('VOUCHER','VOUCHER_WITH_SURCHARGE');
ALTER TABLE "child_service_conditions" DISABLE TRIGGER "child_service_conditions_guard_trg";
UPDATE "child_service_conditions" c SET "payment_type" = s."category"::text::"service_payment_type"
  FROM "child_services" s WHERE s."id" = c."service_id" AND s."category" IN ('VOUCHER','VOUCHER_WITH_SURCHARGE');
ALTER TABLE "child_service_conditions" ENABLE TRIGGER "child_service_conditions_guard_trg";

ALTER TABLE "voucher_surcharge_options" ADD CONSTRAINT "voucher_surcharge_options_amount_check"
  CHECK ("amount" > 0);
CREATE UNIQUE INDEX "voucher_surcharge_options_active_amount_key"
  ON "voucher_surcharge_options" ("amount") WHERE "status" = 'ACTIVE';
CREATE TRIGGER "voucher_surcharge_options_no_delete" BEFORE DELETE ON "voucher_surcharge_options"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
ALTER TABLE "child_service_conditions" ADD CONSTRAINT "child_service_conditions_surcharge_option_check"
  CHECK ("surcharge_option_id" IS NULL OR "payment_type" = 'VOUCHER_WITH_SURCHARGE');

-- ---------------------------------------------------------------------------
-- 1.4 Время ребёнка внутри занятия группы: шаг 15 минут, в пределах занятия
-- ---------------------------------------------------------------------------
ALTER TABLE "child_service_condition_slots" ADD CONSTRAINT "child_service_condition_slots_child_time_check"
  CHECK (
    ("child_start_minute" IS NULL AND "child_end_minute" IS NULL)
    OR (
      "child_start_minute" >= "start_minute" AND "child_end_minute" <= "end_minute"
      AND "child_end_minute" > "child_start_minute"
      AND ("child_start_minute" - "start_minute") % 15 = 0
    )
  );

-- ---------------------------------------------------------------------------
-- 1.5 Платное пробное: начисление относится к услуге ИЛИ к записи на пробное
-- ---------------------------------------------------------------------------
ALTER TABLE "charges" ADD CONSTRAINT "charges_subject_check"
  CHECK (
    ("service_id" IS NOT NULL AND "condition_id" IS NOT NULL AND "trial_booking_id" IS NULL)
    OR ("service_id" IS NULL AND "condition_id" IS NULL AND "trial_booking_id" IS NOT NULL AND "kind"::text = 'TRIAL')
  );
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_price_check"
  CHECK ("price" IS NULL OR "price" >= 0);
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_amount_check" CHECK ("amount" > 0);
ALTER TABLE "trial_offsets" ADD CONSTRAINT "trial_offsets_late_reason_check"
  CHECK (NOT "late" OR length(btrim(coalesce("reason", ''))) > 0);
CREATE TRIGGER "trial_offsets_append_only" BEFORE UPDATE OR DELETE ON "trial_offsets"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();

ALTER TABLE "organization_task_settings" ADD CONSTRAINT "organization_task_settings_trial_days_check"
  CHECK ("trial_offset_window_days" BETWEEN 0 AND 60 AND "trial_cold_after_days" BETWEEN 1 AND 365);

-- ---------------------------------------------------------------------------
-- 1.7 Пороги зоны риска
-- ---------------------------------------------------------------------------
ALTER TABLE "organization_risk_settings" ADD CONSTRAINT "organization_risk_settings_thresholds_check"
  CHECK (
    ("consecutive_absences" IS NULL OR "consecutive_absences" BETWEEN 1 AND 50)
    AND ("no_attendance_days" IS NULL OR "no_attendance_days" BETWEEN 1 AND 365)
    AND ("payment_due_day" IS NULL OR "payment_due_day" BETWEEN 1 AND 28)
    AND ("debt_overdue_day" IS NULL OR "debt_overdue_day" BETWEEN 1 AND 28)
    AND ("critical_debt_day" IS NULL OR "critical_debt_day" BETWEEN 1 AND 28)
  );

-- ---------------------------------------------------------------------------
-- 1.9 Закрепление «сотрудник учёта ↔ тренер»: одно действующее на тренера
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "accounting_coach_assignments_active_key"
  ON "accounting_coach_assignments" ("coach_id") WHERE "valid_to" IS NULL;
ALTER TABLE "accounting_coach_assignments" ADD CONSTRAINT "accounting_coach_assignments_period_check"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
CREATE TRIGGER "accounting_coach_assignments_no_delete" BEFORE DELETE ON "accounting_coach_assignments"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();

-- ---------------------------------------------------------------------------
-- 1.2 Изменение цены задним числом
-- ---------------------------------------------------------------------------
ALTER TABLE "tariff_mass_recalculations" ADD CONSTRAINT "tariff_mass_recalculations_previous_price_version_id_fkey"
  FOREIGN KEY ("previous_price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
