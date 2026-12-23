-- Этап 7, пакет C (ТЗ 2.5.1, 2.5.8; ADR-064): шаблоны отчётов, фоновые выгрузки, индексы тяжёлых отчётов.
-- Только аддитивные изменения (CREATE TYPE/TABLE/INDEX); данные существующих таблиц не затрагиваются.

-- CreateEnum
CREATE TYPE "report_visibility" AS ENUM ('PRIVATE', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "report_export_status" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "report_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "dataset" VARCHAR(60) NOT NULL,
    "config" JSONB NOT NULL,
    "visibility" "report_visibility" NOT NULL DEFAULT 'PRIVATE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_exports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "query" JSONB NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "report_export_status" NOT NULL DEFAULT 'QUEUED',
    "row_count" INTEGER,
    "file_id" UUID,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "report_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_templates_organization_id_owner_user_id_archived_at_idx" ON "report_templates"("organization_id", "owner_user_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_file_id_key" ON "report_exports"("file_id");

-- CreateIndex
CREATE INDEX "report_exports_organization_id_created_at_idx" ON "report_exports"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_requested_by_id_request_key_key" ON "report_exports"("requested_by_id", "request_key");

-- CreateIndex
CREATE INDEX "charge_adjustments_organization_id_posting_period_idx" ON "charge_adjustments"("organization_id", "posting_period");

-- CreateIndex
CREATE INDEX "recalculation_requests_organization_id_created_at_idx" ON "recalculation_requests"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "refunds_organization_id_requested_at_idx" ON "refunds"("organization_id", "requested_at");

-- AddForeignKey
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

