-- Роялти франчайзи (ТЗ 2.5.9, 2.5.12; этап 7, пакет G; ADR-065). Аддитивная миграция: три новые таблицы.
-- Отдельный реестр: не связан с charges/payments/лицевыми счетами детей.
-- CreateTable
CREATE TABLE "royalty_accruals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "package_version_id" UUID NOT NULL,
    "model" "royalty_model" NOT NULL,
    "fixed_part" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "percent" DECIMAL(7,4),
    "base_amount" DECIMAL(14,2),
    "percent_part" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(14,2) NOT NULL,
    "due_date" DATE,
    "methodology_version" VARCHAR(40) NOT NULL,
    "calculation" JSONB NOT NULL,
    "source_key" VARCHAR(120) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "royalty_accruals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "royalty_adjustments" (
    "id" UUID NOT NULL,
    "accrual_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "royalty_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "royalty_payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "accrual_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paid_on" DATE NOT NULL,
    "method" VARCHAR(60),
    "comment" TEXT,
    "reason" TEXT,
    "reverses_id" UUID,
    "request_key" VARCHAR(80) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "royalty_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "royalty_accruals_source_key_key" ON "royalty_accruals"("source_key");

-- CreateIndex
CREATE INDEX "royalty_accruals_organization_id_month_idx" ON "royalty_accruals"("organization_id", "month");

-- CreateIndex
CREATE INDEX "royalty_accruals_month_idx" ON "royalty_accruals"("month");

-- CreateIndex
CREATE UNIQUE INDEX "royalty_adjustments_request_key_key" ON "royalty_adjustments"("request_key");

-- CreateIndex
CREATE INDEX "royalty_adjustments_accrual_id_created_at_idx" ON "royalty_adjustments"("accrual_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "royalty_payments_reverses_id_key" ON "royalty_payments"("reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "royalty_payments_request_key_key" ON "royalty_payments"("request_key");

-- CreateIndex
CREATE INDEX "royalty_payments_accrual_id_paid_on_idx" ON "royalty_payments"("accrual_id", "paid_on");

-- CreateIndex
CREATE INDEX "royalty_payments_organization_id_paid_on_idx" ON "royalty_payments"("organization_id", "paid_on");

-- AddForeignKey
ALTER TABLE "royalty_accruals" ADD CONSTRAINT "royalty_accruals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_accruals" ADD CONSTRAINT "royalty_accruals_package_version_id_fkey" FOREIGN KEY ("package_version_id") REFERENCES "franchise_package_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_accruals" ADD CONSTRAINT "royalty_accruals_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_adjustments" ADD CONSTRAINT "royalty_adjustments_accrual_id_fkey" FOREIGN KEY ("accrual_id") REFERENCES "royalty_accruals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_adjustments" ADD CONSTRAINT "royalty_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_payments" ADD CONSTRAINT "royalty_payments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_payments" ADD CONSTRAINT "royalty_payments_accrual_id_fkey" FOREIGN KEY ("accrual_id") REFERENCES "royalty_accruals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_payments" ADD CONSTRAINT "royalty_payments_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "royalty_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "royalty_payments" ADD CONSTRAINT "royalty_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Ограничения и защита неизменяемости (добавлено вручную)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "royalty_accruals"
  ADD CONSTRAINT "royalty_accruals_month_start" CHECK ("month" = date_trunc('month', "month")::date),
  ADD CONSTRAINT "royalty_accruals_model_check" CHECK ("model" <> 'NONE'),
  ADD CONSTRAINT "royalty_accruals_amounts_check" CHECK (
    "fixed_part" >= 0 AND "percent_part" >= 0 AND "amount" >= 0 AND "amount" = "fixed_part" + "percent_part"
    AND ("base_amount" IS NULL OR "base_amount" >= 0)
    AND ("percent" IS NULL OR ("percent" > 0 AND "percent" <= 100))
  );

ALTER TABLE "royalty_adjustments"
  ADD CONSTRAINT "royalty_adjustments_amount_check" CHECK ("amount" <> 0),
  ADD CONSTRAINT "royalty_adjustments_reason_check" CHECK (length(btrim("reason")) > 0);

ALTER TABLE "royalty_payments"
  ADD CONSTRAINT "royalty_payments_kind_check" CHECK (
    ("amount" > 0 AND "reverses_id" IS NULL)
    OR ("amount" < 0 AND "reverses_id" IS NOT NULL AND "reason" IS NOT NULL AND length(btrim("reason")) > 0)
  );

-- Начисление, корректировка и оплата роялти — только добавление (исправления — корректировка и сторно).
CREATE FUNCTION "royalty_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "royalty_accruals_no_update_delete" BEFORE UPDATE OR DELETE ON "royalty_accruals"
  FOR EACH ROW EXECUTE FUNCTION "royalty_append_only"();
CREATE TRIGGER "royalty_adjustments_no_update_delete" BEFORE UPDATE OR DELETE ON "royalty_adjustments"
  FOR EACH ROW EXECUTE FUNCTION "royalty_append_only"();
CREATE TRIGGER "royalty_payments_no_update_delete" BEFORE UPDATE OR DELETE ON "royalty_payments"
  FOR EACH ROW EXECUTE FUNCTION "royalty_append_only"();

-- Роялти бывает только у организации типа FRANCHISE; оплата и начисление — одной организации.
CREATE FUNCTION "royalty_assert_franchise_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = NEW."organization_id" AND "type" = 'FRANCHISE') THEN
    RAISE EXCEPTION 'organization % is not a FRANCHISE organization', NEW."organization_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "royalty_accruals_org_type" BEFORE INSERT ON "royalty_accruals"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

CREATE FUNCTION "royalty_payment_same_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "royalty_accruals" WHERE "id" = NEW."accrual_id" AND "organization_id" = NEW."organization_id") THEN
    RAISE EXCEPTION 'royalty payment organization differs from accrual organization' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reverses_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "royalty_payments" p WHERE p."id" = NEW."reverses_id" AND p."accrual_id" = NEW."accrual_id" AND p."amount" = -NEW."amount"
  ) THEN
    RAISE EXCEPTION 'royalty payment reversal must mirror the reversed payment' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "royalty_payments_same_org" BEFORE INSERT ON "royalty_payments"
  FOR EACH ROW EXECUTE FUNCTION "royalty_payment_same_org"();
