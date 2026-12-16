-- M7 payroll_core (фаза B8, ТЗ 2.3.10–2.3.17; docs/employees-payroll-delta.md §3.4, §5).
-- Только добавление: новые типы, таблицы, индексы, триггеры; существующие данные не затрагиваются.
-- Единственное изменение существующего объекта — CREATE OR REPLACE FUNCTION payroll_assert_period_open /
-- payroll_guard_period (определены в M5 как заглушки «периодов ещё нет»).

-- CreateEnum
CREATE TYPE "payroll_period_status" AS ENUM ('DRAFT', 'ON_APPROVAL', 'APPROVED', 'PAID');

-- CreateEnum
CREATE TYPE "payroll_run_status" AS ENUM ('RUNNING', 'DONE', 'FAILED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "payroll_line_block" AS ENUM ('MAIN_GROUPS', 'INDIVIDUAL', 'ADDITIONAL', 'STAGING', 'SUBSTITUTION_EARNED', 'SUBSTITUTION_LOST', 'SALARY', 'KPI_BONUS', 'PERCENT_BONUS', 'VOUCHER_BONUS', 'EXTRA_PAY', 'DEDUCTION', 'TAX', 'PRIOR_PERIOD', 'CORRECTION');

-- CreateEnum
CREATE TYPE "payroll_line_status" AS ENUM ('OK', 'RATE_MISSING', 'RATE_MODE_UNSUPPORTED', 'SALARY_MISSING', 'NO_PAY_TERMS', 'RULE_NOT_APPROVED', 'METHOD_NOT_APPROVED', 'NO_DATA', 'EXCLUDED', 'CORRECTED');

-- CreateTable
CREATE TABLE "payroll_periods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" "payroll_period_status" NOT NULL DEFAULT 'DRAFT',
    "current_run_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_id" UUID,
    "paid_at" TIMESTAMPTZ(3),
    "paid_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" "payroll_run_status" NOT NULL DEFAULT 'RUNNING',
    "cutoff_at" TIMESTAMPTZ(3) NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "started_by_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "input_digest" VARCHAR(64),
    "prior_stamp" VARCHAR(128),
    "summary" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_statements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "pay_type" "payroll_pay_type",
    "accrued" DECIMAL(14,2) NOT NULL,
    "taxes" DECIMAL(14,2) NOT NULL,
    "net" DECIMAL(14,2) NOT NULL,
    "expected_if_all_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "actual_basis" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "difference" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "unresolved_count" INTEGER NOT NULL DEFAULT 0,
    "snapshot" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_key" VARCHAR(120) NOT NULL,
    "block" "payroll_line_block" NOT NULL,
    "label" VARCHAR(255) NOT NULL,
    "amount" DECIMAL(14,2),
    "quantity" DECIMAL(14,4),
    "rate_percent" DECIMAL(7,4),
    "status" "payroll_line_status" NOT NULL DEFAULT 'OK',
    "note" TEXT,
    "basis" JSONB NOT NULL DEFAULT '{}',
    "source_type" VARCHAR(40),
    "source_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_basis_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "coach_id" UUID,
    "allocation_id" UUID,
    "substitution_id" UUID,
    "charge_id" UUID,
    "child_id" UUID,
    "charge_period" DATE,
    "attributed_amount" DECIMAL(14,2) NOT NULL,
    "rate_percent" DECIMAL(7,4),
    "earned_total" DECIMAL(14,2) NOT NULL,
    "prior_included" DECIMAL(14,2) NOT NULL,
    "earned_amount" DECIMAL(14,2) NOT NULL,
    "deferred_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_basis_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_one_off_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "item_type_id" UUID,
    "kind" "payroll_item_kind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "payroll_one_off_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_adjustments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_id" UUID,
    "line_key" VARCHAR(120) NOT NULL,
    "source_month" DATE NOT NULL,
    "target_month" DATE NOT NULL,
    "field" VARCHAR(40) NOT NULL,
    "old_value" DECIMAL(14,2) NOT NULL,
    "new_value" DECIMAL(14,2) NOT NULL,
    "delta" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_comments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "statement_id" UUID,
    "text" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_period_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "from_status" "payroll_period_status",
    "to_status" "payroll_period_status",
    "run_id" UUID,
    "reason" TEXT,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_period_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_periods_organization_id_month_key" ON "payroll_periods"("organization_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_periods_id_organization_id_key" ON "payroll_periods"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_request_key_key" ON "payroll_runs"("request_key");

-- CreateIndex
CREATE INDEX "payroll_runs_period_id_started_at_idx" ON "payroll_runs"("period_id", "started_at");

-- CreateIndex
CREATE INDEX "payroll_statements_employee_id_month_idx" ON "payroll_statements"("employee_id", "month");

-- CreateIndex
CREATE INDEX "payroll_statements_organization_id_month_idx" ON "payroll_statements"("organization_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_statements_run_id_employee_id_key" ON "payroll_statements"("run_id", "employee_id");

-- CreateIndex
CREATE INDEX "payroll_lines_statement_id_sort_order_idx" ON "payroll_lines"("statement_id", "sort_order");

-- CreateIndex
CREATE INDEX "payroll_basis_items_allocation_id_coach_id_idx" ON "payroll_basis_items"("allocation_id", "coach_id");

-- CreateIndex
CREATE INDEX "payroll_basis_items_substitution_id_idx" ON "payroll_basis_items"("substitution_id");

-- CreateIndex
CREATE INDEX "payroll_basis_items_statement_id_idx" ON "payroll_basis_items"("statement_id");

-- CreateIndex
CREATE INDEX "payroll_basis_items_line_id_idx" ON "payroll_basis_items"("line_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_one_off_items_request_key_key" ON "payroll_one_off_items"("request_key");

-- CreateIndex
CREATE INDEX "payroll_one_off_items_organization_id_month_idx" ON "payroll_one_off_items"("organization_id", "month");

-- CreateIndex
CREATE INDEX "payroll_one_off_items_employee_id_month_idx" ON "payroll_one_off_items"("employee_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_adjustments_request_key_key" ON "payroll_adjustments"("request_key");

-- CreateIndex
CREATE INDEX "payroll_adjustments_employee_id_target_month_idx" ON "payroll_adjustments"("employee_id", "target_month");

-- CreateIndex
CREATE INDEX "payroll_adjustments_employee_id_source_month_line_key_idx" ON "payroll_adjustments"("employee_id", "source_month", "line_key");

-- CreateIndex
CREATE INDEX "payroll_comments_employee_id_month_idx" ON "payroll_comments"("employee_id", "month");

-- CreateIndex
CREATE INDEX "payroll_period_events_period_id_created_at_idx" ON "payroll_period_events"("period_id", "created_at");

-- AddForeignKey
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_period_id_organization_id_fkey" FOREIGN KEY ("period_id", "organization_id") REFERENCES "payroll_periods"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_statements" ADD CONSTRAINT "payroll_statements_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_statements" ADD CONSTRAINT "payroll_statements_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "payroll_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_basis_items" ADD CONSTRAINT "payroll_basis_items_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "payroll_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_basis_items" ADD CONSTRAINT "payroll_basis_items_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "payroll_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_item_type_id_fkey" FOREIGN KEY ("item_type_id") REFERENCES "payroll_item_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "payroll_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_comments" ADD CONSTRAINT "payroll_comments_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "payroll_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_period_events" ADD CONSTRAINT "payroll_period_events_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "payroll_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ============================================================================
-- Ограничения целостности
-- ============================================================================
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_month_first_day_chk"
  CHECK (date_part('day', "month") = 1);
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_month_first_day_chk"
  CHECK (date_part('day', "month") = 1);
ALTER TABLE "payroll_statements" ADD CONSTRAINT "payroll_statements_month_first_day_chk"
  CHECK (date_part('day', "month") = 1);
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_month_first_day_chk"
  CHECK (date_part('day', "month") = 1);
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_amount_pos_chk"
  CHECK ("amount" > 0);
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_reason_chk"
  CHECK (length(btrim("reason")) > 0);
ALTER TABLE "payroll_one_off_items" ADD CONSTRAINT "payroll_one_off_items_cancel_chk"
  CHECK (("cancelled_at" IS NULL) = ("cancelled_by_id" IS NULL));
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_delta_chk"
  CHECK ("delta" = "new_value" - "old_value");
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_reason_chk"
  CHECK (length(btrim("reason")) > 0);
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_months_chk"
  CHECK (date_part('day', "source_month") = 1 AND date_part('day', "target_month") = 1
         AND "target_month" >= "source_month");
ALTER TABLE "payroll_comments" ADD CONSTRAINT "payroll_comments_text_chk"
  CHECK (length(btrim("text")) > 0);
ALTER TABLE "payroll_basis_items" ADD CONSTRAINT "payroll_basis_items_source_chk"
  CHECK (("allocation_id" IS NOT NULL AND "coach_id" IS NOT NULL) OR "substitution_id" IS NOT NULL);
ALTER TABLE "payroll_basis_items" ADD CONSTRAINT "payroll_basis_items_rate_chk"
  CHECK ("rate_percent" IS NULL OR ("rate_percent" >= 0 AND "rate_percent" <= 100));

-- Не более одного выполняющегося запуска на организацию и месяц.
CREATE UNIQUE INDEX "payroll_runs_one_running_uq" ON "payroll_runs"("organization_id", "month")
  WHERE "status" = 'RUNNING';
-- Не более одного актуального (DONE) запуска на период.
CREATE UNIQUE INDEX "payroll_runs_one_done_uq" ON "payroll_runs"("period_id") WHERE "status" = 'DONE';

-- ============================================================================
-- Защита закрытых периодов (ТЗ 2.3.15: «не пересчитывают закрытые месяцы»)
-- ============================================================================

-- Версии условий/ставок/шаблонов/налогов «с месяца» (valid_from): запрещены, если у организации есть период
-- этого или более позднего месяца не в статусе DRAFT (на утверждении, утверждён, выплачен).
CREATE OR REPLACE FUNCTION payroll_assert_period_open(p_organization_id uuid, p_month date) RETURNS void AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_periods
              WHERE organization_id = p_organization_id AND month >= p_month AND status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Период зарплаты утверждён или закрыт: изменение настроек с месяца % невозможно', p_month
      USING ERRCODE = '23514';
  END IF;
END;
$$ LANGUAGE plpgsql;

-- Данные конкретного месяца (разовые, корректировки, KPI-планы): период этого месяца должен быть DRAFT или отсутствовать.
CREATE OR REPLACE FUNCTION payroll_assert_month_draft(p_organization_id uuid, p_month date) RETURNS void AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_periods
              WHERE organization_id = p_organization_id AND month = p_month AND status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Период зарплаты % не в статусе черновика: ввод и изменение запрещены', p_month
      USING ERRCODE = '23514';
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION payroll_guard_period() RETURNS trigger AS $$
DECLARE m date := (to_jsonb(NEW) ->> TG_ARGV[0])::date;
BEGIN
  IF TG_TABLE_NAME = 'payroll_kpi_plans' THEN
    PERFORM payroll_assert_month_draft(NEW."organization_id", m);
  ELSE
    PERFORM payroll_assert_period_open(NEW."organization_id", m);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Триггеры неизменяемости и переходов
-- ============================================================================

-- Период: DELETE запрещён; переходы DRAFT→ON_APPROVAL, ON_APPROVAL→DRAFT (возврат), ON_APPROVAL→APPROVED,
-- APPROVED→PAID. Возврат APPROVED→DRAFT не предусмотрен (Q-PAY-07). Утверждённый период не меняет current_run_id.
CREATE OR REPLACE FUNCTION payroll_periods_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Зарплатные периоды не удаляются' USING ERRCODE = '23514';
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.month <> OLD.month THEN
    RAISE EXCEPTION 'Организация и месяц периода неизменяемы' USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'DRAFT' AND NEW.status = 'ON_APPROVAL')
         OR (OLD.status = 'ON_APPROVAL' AND NEW.status IN ('DRAFT', 'APPROVED'))
         OR (OLD.status = 'APPROVED' AND NEW.status = 'PAID')) THEN
      RAISE EXCEPTION 'Недопустимый переход периода зарплаты % → %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'ON_APPROVAL' AND NEW.current_run_id IS NULL THEN
      RAISE EXCEPTION 'Для передачи на утверждение нужен выполненный расчёт' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status <> 'DRAFT' AND NEW.current_run_id IS DISTINCT FROM OLD.current_run_id THEN
    RAISE EXCEPTION 'Расчёт периода в статусе % изменить нельзя', OLD.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_periods_guard_trg" BEFORE UPDATE OR DELETE ON "payroll_periods"
  FOR EACH ROW EXECUTE FUNCTION payroll_periods_guard();

-- Запуск: DELETE запрещён; RUNNING→DONE|FAILED, DONE→SUPERSEDED (только пока период в DRAFT); иные поля неизменяемы.
CREATE OR REPLACE FUNCTION payroll_runs_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Запуски расчёта не удаляются' USING ERRCODE = '23514';
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.period_id <> OLD.period_id
     OR NEW.month <> OLD.month OR NEW.cutoff_at <> OLD.cutoff_at OR NEW.request_key <> OLD.request_key
     OR NEW.started_by_id <> OLD.started_by_id THEN
    RAISE EXCEPTION 'Параметры запуска расчёта неизменяемы' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = OLD.status THEN
    IF NEW.input_digest IS DISTINCT FROM OLD.input_digest OR NEW.summary IS DISTINCT FROM OLD.summary
       OR NEW.prior_stamp IS DISTINCT FROM OLD.prior_stamp OR NEW.error IS DISTINCT FROM OLD.error
       OR NEW.finished_at IS DISTINCT FROM OLD.finished_at THEN
      IF OLD.status <> 'RUNNING' THEN
        RAISE EXCEPTION 'Завершённый запуск расчёта неизменяем' USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF OLD.status = 'RUNNING' AND NEW.status IN ('DONE', 'FAILED') THEN
    NULL;
  ELSIF OLD.status = 'DONE' AND NEW.status = 'SUPERSEDED' THEN
    IF EXISTS (SELECT 1 FROM payroll_periods WHERE id = OLD.period_id AND status <> 'DRAFT') THEN
      RAISE EXCEPTION 'Расчёт утверждаемого периода заменить нельзя' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Недопустимый переход запуска % → %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_runs_guard_trg" BEFORE UPDATE OR DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();

-- Ведомости, строки, базис пишутся только пока запуск RUNNING; затем только чтение.
CREATE OR REPLACE FUNCTION payroll_assert_run_running() RETURNS trigger AS $$
DECLARE r uuid;
BEGIN
  IF TG_TABLE_NAME = 'payroll_statements' THEN
    r := NEW.run_id;
  ELSE
    SELECT run_id INTO r FROM payroll_statements WHERE id = NEW.statement_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM payroll_runs WHERE id = r AND status = 'RUNNING') THEN
    RAISE EXCEPTION 'Данные ведомости можно добавлять только в выполняющийся запуск' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_statements_run_trg" BEFORE INSERT ON "payroll_statements"
  FOR EACH ROW EXECUTE FUNCTION payroll_assert_run_running();
CREATE TRIGGER "payroll_lines_run_trg" BEFORE INSERT ON "payroll_lines"
  FOR EACH ROW EXECUTE FUNCTION payroll_assert_run_running();
CREATE TRIGGER "payroll_basis_items_run_trg" BEFORE INSERT ON "payroll_basis_items"
  FOR EACH ROW EXECUTE FUNCTION payroll_assert_run_running();

CREATE OR REPLACE FUNCTION payroll_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Таблица % только для добавления: изменение и удаление запрещены (используйте корректировку)', TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_statements_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_statements"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();
CREATE TRIGGER "payroll_lines_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_lines"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();
CREATE TRIGGER "payroll_basis_items_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_basis_items"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();
CREATE TRIGGER "payroll_adjustments_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_adjustments"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();
CREATE TRIGGER "payroll_comments_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_comments"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();
CREATE TRIGGER "payroll_period_events_append_only_trg" BEFORE UPDATE OR DELETE ON "payroll_period_events"
  FOR EACH ROW EXECUTE FUNCTION payroll_append_only();

-- Разовые: ввод и отмена только в открытом (DRAFT) месяце; DELETE запрещён; отмена — единственное допустимое изменение.
CREATE OR REPLACE FUNCTION payroll_one_off_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM payroll_assert_month_draft(NEW.organization_id, NEW.month);
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Разовые начисления не удаляются: используйте отмену с основанием' USING ERRCODE = '23514';
  END IF;
  IF OLD.cancelled_at IS NOT NULL
     OR NEW.cancelled_at IS NULL
     OR NEW.organization_id <> OLD.organization_id OR NEW.employee_id <> OLD.employee_id
     OR NEW.month <> OLD.month OR NEW.kind <> OLD.kind OR NEW.amount <> OLD.amount
     OR NEW.reason <> OLD.reason OR NEW.author_id <> OLD.author_id
     OR NEW.item_type_id IS DISTINCT FROM OLD.item_type_id THEN
    RAISE EXCEPTION 'Разовое начисление можно только отменить один раз' USING ERRCODE = '23514';
  END IF;
  PERFORM payroll_assert_month_draft(OLD.organization_id, OLD.month);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_one_off_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_one_off_items"
  FOR EACH ROW EXECUTE FUNCTION payroll_one_off_guard();

-- Корректировка: месяц применения должен быть открыт (DRAFT или без периода).
CREATE OR REPLACE FUNCTION payroll_adjustment_guard() RETURNS trigger AS $$
BEGIN
  PERFORM payroll_assert_month_draft(NEW.organization_id, NEW.target_month);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_adjustments_period_trg" BEFORE INSERT ON "payroll_adjustments"
  FOR EACH ROW EXECUTE FUNCTION payroll_adjustment_guard();
