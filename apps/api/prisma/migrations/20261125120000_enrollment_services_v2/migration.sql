-- CreateEnum
CREATE TYPE "generated_document_stage" AS ENUM ('GENERATED', 'READY_TO_PRINT', 'SIGNED');

-- CreateEnum
CREATE TYPE "expulsion_finance_status" AS ENUM ('PENDING_FINANCE_MODULE', 'PROCESSED');

-- AlterTable
ALTER TABLE "child_services" ADD COLUMN     "expulsion_id" UUID;

-- AlterTable
ALTER TABLE "coaches" ADD COLUMN     "category_id" UUID;

-- AlterTable
ALTER TABLE "generated_documents" ADD COLUMN     "expulsion_id" UUID,
ADD COLUMN     "ready_at" TIMESTAMPTZ(3),
ADD COLUMN     "ready_by_id" UUID,
ADD COLUMN     "signature_note" TEXT,
ADD COLUMN     "signed_at" TIMESTAMPTZ(3),
ADD COLUMN     "signed_by_id" UUID,
ADD COLUMN     "stage" "generated_document_stage" NOT NULL DEFAULT 'GENERATED';

-- AlterTable
ALTER TABLE "groups" ADD COLUMN     "additional_levels" "training_level"[] DEFAULT ARRAY[]::"training_level"[];

-- AlterTable
ALTER TABLE "service_sales" ADD COLUMN     "branch_id" UUID,
ADD COLUMN     "responsible_admin_id" UUID,
ADD COLUMN     "responsible_assignment_id" UUID;

-- AlterTable
ALTER TABLE "service_transfers" ADD COLUMN     "request_key" VARCHAR(64);

-- AlterTable
ALTER TABLE "tariff_price_versions" ADD COLUMN     "coach_category_id" UUID;

-- AlterTable
ALTER TABLE "tariffs" ADD COLUMN     "price_by_coach_category" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "coach_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coach_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_expulsions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "expelled_on" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "finance_status" "expulsion_finance_status" NOT NULL DEFAULT 'PENDING_FINANCE_MODULE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_expulsions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coach_categories_name_key" ON "coach_categories"("name");

-- CreateIndex
CREATE INDEX "child_expulsions_child_id_created_at_idx" ON "child_expulsions"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "child_expulsions_organization_id_expelled_on_idx" ON "child_expulsions"("organization_id", "expelled_on");

-- CreateIndex
CREATE INDEX "service_sales_responsible_admin_id_sold_at_idx" ON "service_sales"("responsible_admin_id", "sold_at");

-- CreateIndex
CREATE UNIQUE INDEX "service_transfers_service_id_request_key_key" ON "service_transfers"("service_id", "request_key");

-- AddForeignKey
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "coach_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_price_versions" ADD CONSTRAINT "tariff_price_versions_coach_category_id_fkey" FOREIGN KEY ("coach_category_id") REFERENCES "coach_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_services" ADD CONSTRAINT "child_services_expulsion_id_fkey" FOREIGN KEY ("expulsion_id") REFERENCES "child_expulsions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_responsible_admin_id_fkey" FOREIGN KEY ("responsible_admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_responsible_assignment_id_fkey" FOREIGN KEY ("responsible_assignment_id") REFERENCES "child_responsible_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_ready_by_id_fkey" FOREIGN KEY ("ready_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_signed_by_id_fkey" FOREIGN KEY ("signed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_expulsion_id_fkey" FOREIGN KEY ("expulsion_id") REFERENCES "child_expulsions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_expulsions" ADD CONSTRAINT "child_expulsions_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_expulsions" ADD CONSTRAINT "child_expulsions_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_expulsions" ADD CONSTRAINT "child_expulsions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===========================================================================
-- Ручные ограничения (docs/database-conventions.md). Существующие данные не меняются:
-- новые поля исторических продаж/переводов остаются NULL (атрибуция до ред. 1.1 неизвестна).
-- ===========================================================================

-- Один автоматически сформированный документ каждого типа на одно отчисление (ТЗ 2.1.8).
CREATE UNIQUE INDEX "generated_documents_expulsion_type_uniq"
  ON "generated_documents" ("expulsion_id", "type") WHERE "expulsion_id" IS NOT NULL;

-- Этапы документа: подпись подтверждается сотрудником и только после «Готов к печати».
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_stage_check" CHECK (
  ("stage" = 'GENERATED' AND "ready_at" IS NULL AND "signed_at" IS NULL) OR
  ("stage" = 'READY_TO_PRINT' AND "ready_at" IS NOT NULL AND "signed_at" IS NULL) OR
  ("stage" = 'SIGNED' AND "ready_at" IS NOT NULL AND "signed_at" IS NOT NULL AND "signature_note" IS NOT NULL)
);

-- Содержимое сформированного документа по-прежнему неизменяемо; разрешены статус архива и
-- продвижение этапа вперёд (без отката «Подписан»).
CREATE OR REPLACE FUNCTION "generated_documents_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'generated_documents: удаление запрещено' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'stage', 'ready_at', 'ready_by_id', 'signed_at', 'signed_by_id', 'signature_note'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'stage', 'ready_at', 'ready_by_id', 'signed_at', 'signed_by_id', 'signature_note']) THEN
    RAISE EXCEPTION 'generated_documents: содержимое сформированного документа неизменяемо' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."stage" = 'SIGNED' AND (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'generated_documents: отметка подписи неизменяема' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."stage" = 'READY_TO_PRINT' AND NEW."stage" = 'GENERATED' THEN
    RAISE EXCEPTION 'generated_documents: этап документа не откатывается' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Отчисление неизменяемо, кроме отметки обработки модулем «Финансы»; удаление запрещено.
CREATE FUNCTION "child_expulsions_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'child_expulsions: удаление запрещено' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'finance_status') IS DISTINCT FROM (to_jsonb(OLD) - 'finance_status') THEN
    RAISE EXCEPTION 'child_expulsions: запись об отчислении неизменяема' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "child_expulsions_guard_trg" BEFORE UPDATE OR DELETE ON "child_expulsions"
  FOR EACH ROW EXECUTE FUNCTION "child_expulsions_guard"();

-- Ключ запроса перевода — непустой.
ALTER TABLE "service_transfers" ADD CONSTRAINT "service_transfers_request_key_check"
  CHECK ("request_key" IS NULL OR length("request_key") BETWEEN 8 AND 64);

-- Версия цены по категории тренера.
CREATE INDEX "tariff_price_versions_coach_category_idx" ON "tariff_price_versions" ("coach_category_id")
  WHERE "coach_category_id" IS NOT NULL;
