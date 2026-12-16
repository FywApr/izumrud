-- B7 «Метрики клиентской базы и риск» (ТЗ 2.4.2, 2.4.3). Только добавление: новые таблицы, без DROP/ALTER существующих.

-- CreateTable
CREATE TABLE "organization_analytics_settings" (
    "organization_id" UUID NOT NULL,
    "retention_target_percent" DECIMAL(5,2) NOT NULL DEFAULT 95,
    "low_attendance_risk_enabled" BOOLEAN NOT NULL DEFAULT false,
    "no_medical_clearance_risk_enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_analytics_settings_pkey" PRIMARY KEY ("organization_id"),
    CONSTRAINT "organization_analytics_settings_target_chk"
        CHECK ("retention_target_percent" >= 0 AND "retention_target_percent" <= 100)
);

-- CreateTable
CREATE TABLE "child_risk_snapshots" (
    "child_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "organization_id" UUID NOT NULL,
    "reasons" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_risk_snapshots_pkey" PRIMARY KEY ("child_id","date")
);

-- CreateIndex
CREATE INDEX "child_risk_snapshots_organization_id_date_idx" ON "child_risk_snapshots"("organization_id", "date");

-- AddForeignKey
ALTER TABLE "organization_analytics_settings" ADD CONSTRAINT "organization_analytics_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_risk_snapshots" ADD CONSTRAINT "child_risk_snapshots_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_risk_snapshots" ADD CONSTRAINT "child_risk_snapshots_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
