-- M5 payroll_settings (docs/employees-payroll-delta.md §3.3, фаза B5; ТЗ 2.3.10–2.3.15).
-- Только аддитивные изменения: новые enum и таблицы настроек зарплаты. Существующие таблицы и данные
-- не затрагиваются; DROP/TRUNCATE нет. Значений ставок/окладов/налогов по умолчанию не создаётся (Q-PAY-01/06).


-- CreateEnum
CREATE TYPE "payroll_pay_type" AS ENUM ('PIECE_KPI', 'FIXED', 'PERCENT_OF_PAYMENTS');

-- CreateEnum
CREATE TYPE "payroll_salary_for_tax_mode" AS ENUM ('NONE', 'FIXED', 'PERCENT');

-- CreateEnum
CREATE TYPE "payroll_rate_lesson_kind" AS ENUM ('MAIN_GROUPS', 'INDIVIDUAL', 'ADDITIONAL', 'STAGING', 'SUBSTITUTION', 'EXTRA_PAY', 'BONUS', 'DEDUCTION', 'TAX');

-- CreateEnum
CREATE TYPE "payroll_rate_mode" AS ENUM ('PERCENT', 'FIXED_AMOUNT');

-- CreateEnum
CREATE TYPE "payroll_item_kind" AS ENUM ('BONUS', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "payroll_value_mode" AS ENUM ('NONE', 'FIXED', 'PERCENT');

-- CreateEnum
CREATE TYPE "payroll_base_ref" AS ENUM ('SALARY', 'SALARY_FOR_TAX', 'TOTAL_ACCRUED');

-- CreateEnum
CREATE TYPE "payroll_tax_payer" AS ENUM ('EMPLOYEE', 'EMPLOYER');

-- CreateEnum
CREATE TYPE "payroll_kpi_code" AS ENUM ('RETENTION', 'RENEWAL', 'TIMELY_PAYMENT', 'RETURNING_CLIENTS', 'TASKS');

-- CreateTable
CREATE TABLE "payroll_pay_terms" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "pay_type" "payroll_pay_type" NOT NULL,
    "base_salary" DECIMAL(14,2),
    "salary_for_tax_mode" "payroll_salary_for_tax_mode" NOT NULL DEFAULT 'NONE',
    "salary_for_tax_amount" DECIMAL(14,2),
    "salary_for_tax_percent" DECIMAL(7,4),
    "motivation_template_id" UUID,
    "planned_work_hours" DECIMAL(6,2),
    "percent_bonus_rate" DECIMAL(7,4),
    "voucher_child_bonus" DECIMAL(14,2),
    "kpi_overrides" JSONB NOT NULL DEFAULT '{}',
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "reason" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_pay_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_rate_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID,
    "position_id" UUID,
    "lesson_kind" "payroll_rate_lesson_kind" NOT NULL,
    "rate_mode" "payroll_rate_mode" NOT NULL,
    "percent_value" DECIMAL(7,4),
    "amount_value" DECIMAL(14,2),
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "reason" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_rate_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_item_types" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "payroll_item_kind" NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "value_mode" "payroll_value_mode" NOT NULL DEFAULT 'NONE',
    "amount_value" DECIMAL(14,2),
    "percent_value" DECIMAL(7,4),
    "base_ref" "payroll_base_ref",
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_item_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_tax_rules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_tax_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_tax_rule_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "base_ref" "payroll_base_ref" NOT NULL,
    "value_mode" "payroll_value_mode" NOT NULL,
    "amount_value" DECIMAL(14,2),
    "percent_value" DECIMAL(7,4),
    "payer" "payroll_tax_payer" NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_id" UUID,
    "reason" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_tax_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_motivation_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "position_id" UUID,
    "role_code" VARCHAR(50),
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_motivation_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_motivation_template_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "base_salary" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "planned_work_hours" DECIMAL(6,2),
    "percent_bonus_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "voucher_child_bonus" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "salary_for_tax_mode" "payroll_salary_for_tax_mode" NOT NULL DEFAULT 'NONE',
    "salary_for_tax_amount" DECIMAL(14,2),
    "salary_for_tax_percent" DECIMAL(7,4),
    "reason" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_motivation_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_motivation_kpi_settings" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "kpi" "payroll_kpi_code" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "plan" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "weight_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "fund" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "payroll_motivation_kpi_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_kpi_plans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period" DATE NOT NULL,
    "kpi" "payroll_kpi_code" NOT NULL,
    "plan" DECIMAL(14,4) NOT NULL,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_kpi_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_pay_terms_employee_id_valid_from_idx" ON "payroll_pay_terms"("employee_id", "valid_from");

-- CreateIndex
CREATE INDEX "payroll_pay_terms_organization_id_pay_type_idx" ON "payroll_pay_terms"("organization_id", "pay_type");

-- CreateIndex
CREATE INDEX "payroll_rate_versions_employee_id_lesson_kind_valid_from_idx" ON "payroll_rate_versions"("employee_id", "lesson_kind", "valid_from");

-- CreateIndex
CREATE INDEX "payroll_rate_versions_position_id_lesson_kind_valid_from_idx" ON "payroll_rate_versions"("position_id", "lesson_kind", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_item_types_organization_id_kind_name_key" ON "payroll_item_types"("organization_id", "kind", "name");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_tax_rules_organization_id_name_key" ON "payroll_tax_rules"("organization_id", "name");

-- CreateIndex
CREATE INDEX "payroll_tax_rule_versions_rule_id_valid_from_idx" ON "payroll_tax_rule_versions"("rule_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_motivation_templates_organization_id_name_key" ON "payroll_motivation_templates"("organization_id", "name");

-- CreateIndex
CREATE INDEX "payroll_motivation_template_versions_template_id_valid_from_idx" ON "payroll_motivation_template_versions"("template_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_motivation_template_versions_template_id_version_no_key" ON "payroll_motivation_template_versions"("template_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_motivation_kpi_settings_version_id_kpi_key" ON "payroll_motivation_kpi_settings"("version_id", "kpi");

-- CreateIndex
CREATE INDEX "payroll_kpi_plans_organization_id_period_idx" ON "payroll_kpi_plans"("organization_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_kpi_plans_employee_id_period_kpi_key" ON "payroll_kpi_plans"("employee_id", "period", "kpi");

-- AddForeignKey
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_motivation_template_id_fkey" FOREIGN KEY ("motivation_template_id") REFERENCES "payroll_motivation_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_position_id_organization_id_fkey" FOREIGN KEY ("position_id", "organization_id") REFERENCES "positions"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_item_types" ADD CONSTRAINT "payroll_item_types_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_tax_rules" ADD CONSTRAINT "payroll_tax_rules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "payroll_tax_rules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_motivation_templates" ADD CONSTRAINT "payroll_motivation_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_motivation_templates" ADD CONSTRAINT "payroll_motivation_templates_position_id_organization_id_fkey" FOREIGN KEY ("position_id", "organization_id") REFERENCES "positions"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_motivation_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "payroll_motivation_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_motivation_kpi_settings" ADD CONSTRAINT "payroll_motivation_kpi_settings_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "payroll_motivation_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_kpi_plans" ADD CONSTRAINT "payroll_kpi_plans_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Ограничения целостности (вручную)
-- ============================================================================

-- Версии начинаются с 1-го числа месяца (изменение «действует с выбранного периода», ТЗ 2.3.15).
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_valid_from_month_chk"
  CHECK (date_trunc('month', "valid_from") = "valid_from");
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_valid_from_month_chk"
  CHECK (date_trunc('month', "valid_from") = "valid_from");
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_valid_from_month_chk"
  CHECK (date_trunc('month', "valid_from") = "valid_from");
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_mtv_valid_from_month_chk"
  CHECK (date_trunc('month', "valid_from") = "valid_from");
ALTER TABLE "payroll_kpi_plans" ADD CONSTRAINT "payroll_kpi_plans_period_month_chk"
  CHECK (date_trunc('month', "period") = "period");

ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_valid_range_chk"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_valid_range_chk"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_valid_range_chk"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_mtv_valid_range_chk"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- Версии одного объекта не пересекаются по времени (btree_gist подключён в init).
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_employee_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, "lesson_kind" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&)
  WHERE ("employee_id" IS NOT NULL);
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_position_no_overlap"
  EXCLUDE USING gist ("position_id" WITH =, "lesson_kind" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&)
  WHERE ("position_id" IS NOT NULL);
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_no_overlap"
  EXCLUDE USING gist ("rule_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_mtv_no_overlap"
  EXCLUDE USING gist ("template_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);

-- Условия оплаты: оклад обязателен для FIXED; шаблон — для PIECE_KPI; параметры мотивации — только PIECE_KPI.
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_type_chk" CHECK (
  ("pay_type" <> 'FIXED' OR "base_salary" IS NOT NULL)
  AND ("pay_type" <> 'PIECE_KPI' OR "motivation_template_id" IS NOT NULL)
  AND ("pay_type" = 'PIECE_KPI' OR (
    "motivation_template_id" IS NULL AND "planned_work_hours" IS NULL AND "percent_bonus_rate" IS NULL
    AND "voucher_child_bonus" IS NULL AND "kpi_overrides" = '{}'::jsonb))
);
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_amounts_chk" CHECK (
  ("base_salary" IS NULL OR "base_salary" >= 0)
  AND ("planned_work_hours" IS NULL OR "planned_work_hours" >= 0)
  AND ("percent_bonus_rate" IS NULL OR "percent_bonus_rate" BETWEEN 0 AND 100)
  AND ("voucher_child_bonus" IS NULL OR "voucher_child_bonus" >= 0)
);
-- «Оклад к вычету»: хранение значения под выбранный режим (формула налога не реализована, Q-PAY-05/06).
ALTER TABLE "payroll_pay_terms" ADD CONSTRAINT "payroll_pay_terms_tax_base_chk" CHECK (
  ("salary_for_tax_mode" = 'NONE' AND "salary_for_tax_amount" IS NULL AND "salary_for_tax_percent" IS NULL)
  OR ("salary_for_tax_mode" = 'FIXED' AND "salary_for_tax_amount" IS NOT NULL AND "salary_for_tax_amount" >= 0 AND "salary_for_tax_percent" IS NULL)
  OR ("salary_for_tax_mode" = 'PERCENT' AND "salary_for_tax_percent" IS NOT NULL AND "salary_for_tax_percent" BETWEEN 0 AND 100 AND "salary_for_tax_amount" IS NULL)
);
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_mtv_tax_base_chk" CHECK (
  ("salary_for_tax_mode" = 'NONE' AND "salary_for_tax_amount" IS NULL AND "salary_for_tax_percent" IS NULL)
  OR ("salary_for_tax_mode" = 'FIXED' AND "salary_for_tax_amount" IS NOT NULL AND "salary_for_tax_amount" >= 0 AND "salary_for_tax_percent" IS NULL)
  OR ("salary_for_tax_mode" = 'PERCENT' AND "salary_for_tax_percent" IS NOT NULL AND "salary_for_tax_percent" BETWEEN 0 AND 100 AND "salary_for_tax_amount" IS NULL)
);
ALTER TABLE "payroll_motivation_template_versions" ADD CONSTRAINT "payroll_mtv_amounts_chk" CHECK (
  "base_salary" >= 0 AND ("planned_work_hours" IS NULL OR "planned_work_hours" >= 0)
  AND "percent_bonus_rate" BETWEEN 0 AND 100 AND "voucher_child_bonus" >= 0
);

-- Ставки: ровно одна цель (сотрудник или должность), значение соответствует форме.
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_target_chk"
  CHECK (("employee_id" IS NULL) <> ("position_id" IS NULL));
ALTER TABLE "payroll_rate_versions" ADD CONSTRAINT "payroll_rate_versions_value_chk" CHECK (
  ("rate_mode" = 'PERCENT' AND "percent_value" IS NOT NULL AND "percent_value" BETWEEN 0 AND 100 AND "amount_value" IS NULL)
  OR ("rate_mode" = 'FIXED_AMOUNT' AND "amount_value" IS NOT NULL AND "amount_value" >= 0 AND "percent_value" IS NULL)
);

-- Справочник бонусов/удержаний и налоги: значение соответствует режиму.
ALTER TABLE "payroll_item_types" ADD CONSTRAINT "payroll_item_types_value_chk" CHECK (
  ("value_mode" = 'NONE' AND "amount_value" IS NULL AND "percent_value" IS NULL)
  OR ("value_mode" = 'FIXED' AND "amount_value" IS NOT NULL AND "amount_value" >= 0 AND "percent_value" IS NULL)
  OR ("value_mode" = 'PERCENT' AND "percent_value" IS NOT NULL AND "percent_value" BETWEEN 0 AND 100 AND "amount_value" IS NULL)
);
ALTER TABLE "payroll_item_types" ADD CONSTRAINT "payroll_item_types_approved_chk"
  CHECK (("approved_at" IS NULL) = ("approved_by_id" IS NULL));
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_value_chk" CHECK (
  ("value_mode" = 'FIXED' AND "amount_value" IS NOT NULL AND "amount_value" >= 0 AND "percent_value" IS NULL)
  OR ("value_mode" = 'PERCENT' AND "percent_value" IS NOT NULL AND "percent_value" BETWEEN 0 AND 100 AND "amount_value" IS NULL)
);
ALTER TABLE "payroll_tax_rule_versions" ADD CONSTRAINT "payroll_tax_rule_versions_approved_chk"
  CHECK (("approved_at" IS NULL) = ("approved_by_id" IS NULL));

-- KPI: вес 0..100, план и фонд неотрицательны.
ALTER TABLE "payroll_motivation_kpi_settings" ADD CONSTRAINT "payroll_mks_values_chk"
  CHECK ("weight_percent" BETWEEN 0 AND 100 AND "plan" >= 0 AND "fund" >= 0);
ALTER TABLE "payroll_kpi_plans" ADD CONSTRAINT "payroll_kpi_plans_plan_chk" CHECK ("plan" >= 0);

-- ============================================================================
-- Σ весов включённых KPI версии шаблона = 100 % (ТЗ 2.3.13), либо ни один не включён.
-- Строки KPI версии вставляются в одной транзакции; проверка отложена до её конца.
-- ============================================================================
CREATE OR REPLACE FUNCTION payroll_check_kpi_weights() RETURNS trigger AS $$
DECLARE
  v_version uuid;
  v_enabled int;
  v_sum numeric;
BEGIN
  v_version := COALESCE(NEW."version_id", OLD."version_id");
  SELECT count(*), COALESCE(sum("weight_percent"), 0) INTO v_enabled, v_sum
    FROM "payroll_motivation_kpi_settings" WHERE "version_id" = v_version AND "enabled";
  IF v_enabled > 0 AND v_sum <> 100 THEN
    RAISE EXCEPTION 'Сумма весов включённых KPI должна быть 100 %% (сейчас %)', v_sum
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "payroll_mks_weights_trg"
  AFTER INSERT OR UPDATE ON "payroll_motivation_kpi_settings"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION payroll_check_kpi_weights();

-- ============================================================================
-- Неизменяемость версий: DELETE запрещён, UPDATE — только перечисленные в аргументах поля
-- (закрытие версии valid_to; утверждение налогов). Закрытый valid_to повторно не меняется.
-- ============================================================================
CREATE OR REPLACE FUNCTION payroll_version_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Версии настроек зарплаты не удаляются (%)', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - TG_ARGV) IS DISTINCT FROM (to_jsonb(OLD) - TG_ARGV) THEN
    RAISE EXCEPTION 'Версия настроек зарплаты неизменяема (%): создайте новую версию', TG_TABLE_NAME
      USING ERRCODE = '23514';
  END IF;
  IF OLD."valid_to" IS NOT NULL AND NEW."valid_to" IS DISTINCT FROM OLD."valid_to" THEN
    RAISE EXCEPTION 'Закрытая версия не изменяется (%)', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "payroll_pay_terms_immutable_trg" BEFORE UPDATE OR DELETE ON "payroll_pay_terms"
  FOR EACH ROW EXECUTE FUNCTION payroll_version_immutable('valid_to');
CREATE TRIGGER "payroll_rate_versions_immutable_trg" BEFORE UPDATE OR DELETE ON "payroll_rate_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_version_immutable('valid_to');
CREATE TRIGGER "payroll_mtv_immutable_trg" BEFORE UPDATE OR DELETE ON "payroll_motivation_template_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_version_immutable('valid_to');
CREATE TRIGGER "payroll_tax_rule_versions_immutable_trg" BEFORE UPDATE OR DELETE ON "payroll_tax_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_version_immutable('valid_to', 'approved_at', 'approved_by_id');

-- KPI-настройки версии шаблона неизменяемы после вставки (изменение = новая версия шаблона).
CREATE OR REPLACE FUNCTION payroll_kpi_settings_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'KPI-настройки версии шаблона неизменяемы: создайте новую версию шаблона'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_mks_immutable_trg" BEFORE UPDATE OR DELETE ON "payroll_motivation_kpi_settings"
  FOR EACH ROW EXECUTE FUNCTION payroll_kpi_settings_immutable();

-- ============================================================================
-- Защита закрытых/утверждённых периодов (ТЗ 2.3.15: «не пересчитывают закрытые месяцы»).
-- payroll_assert_period_open — точка расширения: таблицы периодов (payroll_periods) появятся в B8 (M7),
-- там функция переопределяется (CREATE OR REPLACE) и бросает исключение для периодов не в статусе DRAFT.
-- Сейчас периодов нет, поэтому функция ничего не запрещает. Триггер вызывает её на вставку версии
-- с valid_from (а для KPI-планов — period) и на любое изменение периода.
-- ============================================================================
CREATE OR REPLACE FUNCTION payroll_assert_period_open(p_organization_id uuid, p_month date) RETURNS void AS $$
BEGIN
  -- B8 (M7): IF EXISTS (SELECT 1 FROM payroll_periods WHERE organization_id = p_organization_id
  --   AND month >= p_month AND status <> 'DRAFT') THEN RAISE EXCEPTION ... USING ERRCODE = '23514'; END IF;
  RETURN;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION payroll_guard_period() RETURNS trigger AS $$
BEGIN
  PERFORM payroll_assert_period_open(NEW."organization_id", (to_jsonb(NEW) ->> TG_ARGV[0])::date);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "payroll_pay_terms_period_trg" BEFORE INSERT ON "payroll_pay_terms"
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_period('valid_from');
CREATE TRIGGER "payroll_rate_versions_period_trg" BEFORE INSERT ON "payroll_rate_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_period('valid_from');
CREATE TRIGGER "payroll_tax_rule_versions_period_trg" BEFORE INSERT ON "payroll_tax_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_period('valid_from');
CREATE TRIGGER "payroll_mtv_period_trg" BEFORE INSERT ON "payroll_motivation_template_versions"
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_period('valid_from');
CREATE TRIGGER "payroll_kpi_plans_period_trg" BEFORE INSERT OR UPDATE ON "payroll_kpi_plans"
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_period('period');
