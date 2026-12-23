-- Этап 7, пакет E (ТЗ 2.5.16, 2.5.8; ADR-062, ADR-067): статьи и реестр расходов, снимки периодов,
-- настройка распределения общесетевых расходов. Только аддитивные изменения (CREATE TYPE/TABLE/INDEX/
-- FUNCTION/TRIGGER); данные существующих таблиц не затрагиваются.

-- CreateEnum
CREATE TYPE "analytics_snapshot_kind" AS ENUM ('PNL', 'PNL_REVENUE', 'KPI');

-- CreateEnum
CREATE TYPE "expense_allocation_method" AS ENUM ('EQUAL', 'BY_INCOME');

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(40),
    "name" VARCHAR(120) NOT NULL,
    "is_base" BOOLEAN NOT NULL DEFAULT false,
    "is_payroll" BOOLEAN NOT NULL DEFAULT false,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "sort_order" INTEGER NOT NULL DEFAULT 100,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "category_id" UUID NOT NULL,
    "period" DATE NOT NULL,
    "expense_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "basis" TEXT NOT NULL,
    "file_id" UUID,
    "reverses_id" UUID,
    "is_payroll" BOOLEAN NOT NULL DEFAULT false,
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_period_snapshots" (
    "id" UUID NOT NULL,
    "kind" "analytics_snapshot_kind" NOT NULL,
    "organization_id" UUID,
    "month" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "methodology_version" VARCHAR(40) NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "payload" JSONB NOT NULL,
    "source_refs" JSONB NOT NULL DEFAULT '{}',
    "fixed_at" TIMESTAMPTZ(3) NOT NULL,
    "fixed_by_id" UUID NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,

    CONSTRAINT "analytics_period_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_allocation_settings" (
    "organization_id" UUID NOT NULL,
    "method" "expense_allocation_method",
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_allocation_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateIndex
CREATE INDEX "expense_categories_organization_id_status_idx" ON "expense_categories"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_id_organization_id_key" ON "expense_categories"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_organization_id_code_key" ON "expense_categories"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_file_id_key" ON "expenses"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_reverses_id_key" ON "expenses"("reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_request_key_key" ON "expenses"("request_key");

-- CreateIndex
CREATE INDEX "expenses_organization_id_period_idx" ON "expenses"("organization_id", "period");

-- CreateIndex
CREATE INDEX "expenses_branch_id_period_idx" ON "expenses"("branch_id", "period");

-- CreateIndex
CREATE INDEX "expenses_category_id_idx" ON "expenses"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_period_snapshots_request_key_key" ON "analytics_period_snapshots"("request_key");

-- CreateIndex
CREATE INDEX "analytics_period_snapshots_kind_organization_id_month_fixed_idx" ON "analytics_period_snapshots"("kind", "organization_id", "month", "fixed_at");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_id_organization_id_fkey" FOREIGN KEY ("category_id", "organization_id") REFERENCES "expense_categories"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_period_snapshots" ADD CONSTRAINT "analytics_period_snapshots_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_period_snapshots" ADD CONSTRAINT "analytics_period_snapshots_fixed_by_id_fkey" FOREIGN KEY ("fixed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_allocation_settings" ADD CONSTRAINT "expense_allocation_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_allocation_settings" ADD CONSTRAINT "expense_allocation_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Ограничения целостности (вручную: Prisma их не выражает)
-- ---------------------------------------------------------------------------
ALTER TABLE "expense_categories"
  ADD CONSTRAINT "expense_categories_name_not_blank" CHECK (length(btrim("name")) > 0);
CREATE UNIQUE INDEX "expense_categories_org_name_key" ON "expense_categories" ("organization_id", lower("name"));

ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_period_is_month_start" CHECK ("period" = date_trunc('month', "period")::date),
  -- Обычная запись > 0; сторно (ссылка на исходную) < 0.
  ADD CONSTRAINT "expenses_amount_sign" CHECK (
    ("reverses_id" IS NULL AND "amount" > 0) OR ("reverses_id" IS NOT NULL AND "amount" < 0)
  ),
  -- Основание-файл обязательно для новых записей (ТЗ 2.5.16); у сторно — необязателен.
  ADD CONSTRAINT "expenses_file_required" CHECK ("reverses_id" IS NOT NULL OR "file_id" IS NOT NULL),
  ADD CONSTRAINT "expenses_basis_not_blank" CHECK (length(btrim("basis")) > 0);

ALTER TABLE "analytics_period_snapshots"
  ADD CONSTRAINT "analytics_period_snapshots_month_start" CHECK ("month" = date_trunc('month', "month")::date),
  ADD CONSTRAINT "analytics_period_snapshots_version_positive" CHECK ("version" >= 1);
-- Одна версия на (вид, организация, месяц); сеть (NULL) приводится к нулевому UUID.
CREATE UNIQUE INDEX "analytics_period_snapshots_version_key"
  ON "analytics_period_snapshots" ("kind", COALESCE("organization_id", '00000000-0000-0000-0000-000000000000'::uuid), "month", "version");

ALTER TABLE "expense_allocation_settings"
  ADD CONSTRAINT "expense_allocation_enabled_needs_method" CHECK (NOT "enabled" OR "method" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- Неизменяемость и согласованность (ADR-062, ADR-067)
-- ---------------------------------------------------------------------------
CREATE FUNCTION "pnl_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '%: запись неизменяема (% запрещено); исправление — сторно или новая версия', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "expenses_append_only" BEFORE UPDATE OR DELETE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "pnl_append_only"();
CREATE TRIGGER "analytics_period_snapshots_append_only" BEFORE UPDATE OR DELETE ON "analytics_period_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "pnl_append_only"();

-- Филиал принадлежит организации расхода; сторно — полная противоположная копия исходной записи.
CREATE FUNCTION "expenses_check_consistency"() RETURNS trigger AS $$
DECLARE
  b_org uuid;
  o RECORD;
BEGIN
  IF NEW.branch_id IS NOT NULL THEN
    SELECT organization_id INTO b_org FROM branches WHERE id = NEW.branch_id;
    IF b_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'expenses: филиал не принадлежит организации расхода' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.reverses_id IS NOT NULL THEN
    SELECT organization_id, branch_id, category_id, period, amount, reverses_id INTO o
      FROM expenses WHERE id = NEW.reverses_id;
    IF NOT FOUND
       OR o.organization_id <> NEW.organization_id
       OR o.branch_id IS DISTINCT FROM NEW.branch_id
       OR o.category_id <> NEW.category_id
       OR o.period <> NEW.period
       OR o.reverses_id IS NOT NULL
       OR o.amount <> -NEW.amount THEN
      RAISE EXCEPTION 'expenses: сторно должно полностью зеркалировать исходную запись' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "expenses_consistency" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "expenses_check_consistency"();
