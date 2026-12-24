-- CreateEnum
CREATE TYPE "primary_crm_provider" AS ENUM ('AMOCRM', 'BITRIX24', 'NONE');

-- AlterTable
ALTER TABLE "integration_inbound_events" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "child_id" UUID,
ADD COLUMN     "entity_type" VARCHAR(20),
ADD COLUMN     "last_attempt_at" TIMESTAMPTZ(3),
ADD COLUMN     "result_action" VARCHAR(20);

-- CreateTable
CREATE TABLE "organization_integration_settings" (
    "organization_id" UUID NOT NULL,
    "primary_crm_provider" "primary_crm_provider" NOT NULL DEFAULT 'AMOCRM',
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_integration_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "integration_external_links" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider" "integration_provider" NOT NULL,
    "entity_type" VARCHAR(20) NOT NULL,
    "external_id" VARCHAR(100) NOT NULL,
    "child_id" UUID NOT NULL,
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integration_external_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "integration_external_links_child_id_idx" ON "integration_external_links"("child_id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_external_links_organization_id_provider_entity__key" ON "integration_external_links"("organization_id", "provider", "entity_type", "external_id");

-- CreateIndex
CREATE INDEX "integration_inbound_events_organization_id_status_idx" ON "integration_inbound_events"("organization_id", "status");

-- AddForeignKey
ALTER TABLE "organization_integration_settings" ADD CONSTRAINT "organization_integration_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_external_links" ADD CONSTRAINT "integration_external_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_external_links" ADD CONSTRAINT "integration_external_links_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK: допустимые типы сущностей CRM для связи (Б2).
ALTER TABLE "integration_external_links"
  ADD CONSTRAINT "integration_external_links_entity_type_check"
  CHECK ("entity_type" IN ('LEAD', 'DEAL', 'CONTACT'));
