-- Номер задачи (Z-000001): последовательность создаётся до таблицы, использующей её в DEFAULT.
CREATE SEQUENCE IF NOT EXISTS "task_number_seq";

-- CreateEnum
CREATE TYPE "document_verification_status" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('IN_APP', 'PARENT_EXTERNAL');

-- CreateEnum
CREATE TYPE "notification_delivery" AS ENUM ('DELIVERED', 'PENDING_CHANNEL', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "task_kind" AS ENUM ('GENERAL', 'ACCOUNTING_REQUEST', 'MEMO');

-- CreateEnum
CREATE TYPE "accounting_request_type" AS ENUM ('SICK_RECALC', 'VACATION_RECALC', 'INDIVIDUAL_RECALC', 'PAYMENT_CHECK', 'REFUND', 'DEBT_WRITE_OFF', 'CHARGE_CORRECTION');

-- CreateEnum
CREATE TYPE "task_status" AS ENUM ('DRAFT', 'SUBMITTED', 'IN_PROGRESS', 'NEEDS_INFO', 'ON_APPROVAL', 'DONE', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "task_attachment_kind" AS ENUM ('SUPPORTING_DOCUMENT', 'RECEIPT', 'APPLICATION', 'DECISION', 'OTHER');

-- CreateEnum
CREATE TYPE "document_template_type" AS ENUM ('APPLICATION', 'EXPULSION_ORDER', 'DETACHMENT_SHEET', 'MEMO');

-- CreateEnum
CREATE TYPE "work_status" AS ENUM ('NEED_CONTACT', 'IN_PROGRESS', 'WAITING_CLIENT', 'ACCOUNTING_REQUEST', 'RESOLVED');

-- CreateEnum
CREATE TYPE "contact_type" AS ENUM ('CALL', 'MESSAGE', 'MEETING', 'OTHER');

-- AlterEnum
ALTER TYPE "child_document_type" ADD VALUE 'SICK_NOTE';

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "address" VARCHAR(500);

-- AlterTable
ALTER TABLE "child_documents" ADD COLUMN     "comment" TEXT,
ADD COLUMN     "exemption_from" DATE,
ADD COLUMN     "exemption_to" DATE,
ADD COLUMN     "valid_from" DATE,
ADD COLUMN     "verification_comment" TEXT,
ADD COLUMN     "verification_status" "document_verification_status",
ADD COLUMN     "verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_by_id" UUID;

-- CreateTable
CREATE TABLE "child_medical_suspensions" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lifted_at" TIMESTAMPTZ(3),
    "lifted_by_id" UUID,
    "lift_reason" TEXT,

    CONSTRAINT "child_medical_suspensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "channel" "notification_channel" NOT NULL,
    "delivery" "notification_delivery" NOT NULL,
    "recipient_user_id" UUID,
    "recipient_parent_id" UUID,
    "kind" VARCHAR(64) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "entity_type" VARCHAR(64),
    "entity_id" UUID,
    "child_id" UUID,
    "link" VARCHAR(255),
    "dedupe_key" VARCHAR(255) NOT NULL,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('Z-'::text || lpad((nextval('task_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" "task_kind" NOT NULL,
    "request_type" "accounting_request_type",
    "child_id" UUID,
    "service_id" UUID,
    "title" VARCHAR(255) NOT NULL,
    "basis" TEXT NOT NULL,
    "description" TEXT,
    "author_id" UUID,
    "assignee_id" UUID,
    "status" "task_status" NOT NULL DEFAULT 'DRAFT',
    "due_at" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "paused_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "period_from" DATE,
    "period_to" DATE,
    "amount" DECIMAL(14,2),
    "payment_ref" VARCHAR(100),
    "debt_ref" VARCHAR(100),
    "financial_operation_ref" VARCHAR(100),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_events" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "from_status" "task_status",
    "to_status" "task_status",
    "comment" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_attachments" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "kind" "task_attachment_kind" NOT NULL,
    "file_id" UUID,
    "child_document_id" UUID,
    "generated_document_id" UUID,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounting_request_type_configs" (
    "request_type" "accounting_request_type" NOT NULL,
    "required_fields" TEXT[],
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounting_request_type_configs_pkey" PRIMARY KEY ("request_type")
);

-- CreateTable
CREATE TABLE "organization_task_settings" (
    "organization_id" UUID NOT NULL,
    "due_business_days" SMALLINT NOT NULL DEFAULT 2,
    "needs_info_reminder_business_days" SMALLINT NOT NULL DEFAULT 2,
    "head_escalation_business_days" SMALLINT NOT NULL DEFAULT 1,
    "supervisor_user_id" UUID,
    "accounting_head_user_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_task_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "work_calendar_days" (
    "organization_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "is_working_day" BOOLEAN NOT NULL,
    "note" VARCHAR(255),

    CONSTRAINT "work_calendar_days_pkey" PRIMARY KEY ("organization_id","date")
);

-- CreateTable
CREATE TABLE "document_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "type" "document_template_type" NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "is_official" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_template_versions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "signature_label" VARCHAR(255),
    "stamp_file_id" UUID,
    "comment" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "template_version_id" UUID NOT NULL,
    "template_version" INTEGER NOT NULL,
    "type" "document_template_type" NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID,
    "related_task_id" UUID,
    "related_service_id" UUID,
    "related_operation_ref" VARCHAR(100),
    "basis" TEXT,
    "rendered_content" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "file_id" UUID NOT NULL,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "generated_by_id" UUID,
    "generated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_responsible_admins" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ(3),
    "reason" TEXT,
    "assigned_by_id" UUID,

    CONSTRAINT "child_responsible_admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_work_statuses" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID,
    "status" "work_status" NOT NULL,
    "task_id" UUID,
    "comment" TEXT,
    "set_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_work_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_contacts" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "branch_id" UUID,
    "admin_user_id" UUID,
    "contacted_at" TIMESTAMPTZ(3) NOT NULL,
    "type" "contact_type" NOT NULL,
    "result" VARCHAR(500) NOT NULL,
    "comment" TEXT,
    "next_action" VARCHAR(500),
    "next_action_at" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_risk_settings" (
    "organization_id" UUID NOT NULL,
    "attendance_threshold_percent" SMALLINT NOT NULL DEFAULT 70,
    "attendance_window_days" SMALLINT NOT NULL DEFAULT 30,
    "unpaid_check_day_of_month" SMALLINT NOT NULL DEFAULT 16,
    "clearance_expiring_days" SMALLINT NOT NULL DEFAULT 14,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_risk_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateIndex
CREATE INDEX "child_medical_suspensions_child_id_starts_on_idx" ON "child_medical_suspensions"("child_id", "starts_on");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_recipient_user_id_read_at_created_at_idx" ON "notifications"("recipient_user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_child_id_created_at_idx" ON "notifications"("child_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_number_key" ON "tasks"("number");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_financial_operation_ref_key" ON "tasks"("financial_operation_ref");

-- CreateIndex
CREATE INDEX "tasks_child_id_status_idx" ON "tasks"("child_id", "status");

-- CreateIndex
CREATE INDEX "tasks_branch_id_status_idx" ON "tasks"("branch_id", "status");

-- CreateIndex
CREATE INDEX "tasks_assignee_id_status_idx" ON "tasks"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "tasks_status_due_at_idx" ON "tasks"("status", "due_at");

-- CreateIndex
CREATE INDEX "task_events_task_id_created_at_idx" ON "task_events"("task_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "task_attachments_file_id_key" ON "task_attachments"("file_id");

-- CreateIndex
CREATE INDEX "task_attachments_task_id_idx" ON "task_attachments"("task_id");

-- CreateIndex
CREATE INDEX "document_templates_type_status_idx" ON "document_templates"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "document_template_versions_template_id_version_key" ON "document_template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "generated_documents_file_id_key" ON "generated_documents"("file_id");

-- CreateIndex
CREATE INDEX "generated_documents_child_id_generated_at_idx" ON "generated_documents"("child_id", "generated_at");

-- CreateIndex
CREATE INDEX "child_responsible_admins_child_id_branch_id_idx" ON "child_responsible_admins"("child_id", "branch_id");

-- CreateIndex
CREATE INDEX "child_responsible_admins_user_id_valid_to_idx" ON "child_responsible_admins"("user_id", "valid_to");

-- CreateIndex
CREATE INDEX "child_work_statuses_child_id_created_at_idx" ON "child_work_statuses"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "child_contacts_child_id_contacted_at_idx" ON "child_contacts"("child_id", "contacted_at");

-- CreateIndex
CREATE INDEX "child_documents_document_type_status_expires_at_idx" ON "child_documents"("document_type", "status", "expires_at");

-- AddForeignKey
ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_medical_suspensions" ADD CONSTRAINT "child_medical_suspensions_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_medical_suspensions" ADD CONSTRAINT "child_medical_suspensions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_medical_suspensions" ADD CONSTRAINT "child_medical_suspensions_lifted_by_id_fkey" FOREIGN KEY ("lifted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_child_document_id_fkey" FOREIGN KEY ("child_document_id") REFERENCES "child_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_generated_document_id_fkey" FOREIGN KEY ("generated_document_id") REFERENCES "generated_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_template_versions" ADD CONSTRAINT "document_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "document_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_template_versions" ADD CONSTRAINT "document_template_versions_stamp_file_id_fkey" FOREIGN KEY ("stamp_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_template_versions" ADD CONSTRAINT "document_template_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "document_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_template_version_id_fkey" FOREIGN KEY ("template_version_id") REFERENCES "document_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_related_task_id_fkey" FOREIGN KEY ("related_task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_responsible_admins" ADD CONSTRAINT "child_responsible_admins_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_responsible_admins" ADD CONSTRAINT "child_responsible_admins_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_responsible_admins" ADD CONSTRAINT "child_responsible_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_responsible_admins" ADD CONSTRAINT "child_responsible_admins_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_work_statuses" ADD CONSTRAINT "child_work_statuses_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_work_statuses" ADD CONSTRAINT "child_work_statuses_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_work_statuses" ADD CONSTRAINT "child_work_statuses_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_contacts" ADD CONSTRAINT "child_contacts_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_contacts" ADD CONSTRAINT "child_contacts_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- Ограничения и данные, которые Prisma не выражает
-- ===========================================================================

-- Существующие медицинские документы получают статус проверки «Ожидает проверки» (данные не теряются).
UPDATE "child_documents" SET "verification_status" = 'PENDING'
  WHERE "document_type" IN ('MEDICAL_CERTIFICATE', 'MEDICAL_OTHER') AND "verification_status" IS NULL;

ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_exemption_check"
  CHECK ("exemption_from" IS NULL OR "exemption_to" IS NULL OR "exemption_to" >= "exemption_from");
ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_valid_from_check"
  CHECK ("valid_from" IS NULL OR "expires_at" IS NULL OR "expires_at" >= "valid_from");

ALTER TABLE "child_medical_suspensions" ADD CONSTRAINT "child_medical_suspensions_period_check"
  CHECK ("ends_on" IS NULL OR "ends_on" >= "starts_on");

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_check" CHECK (
  ("channel" = 'IN_APP' AND "recipient_user_id" IS NOT NULL AND "recipient_parent_id" IS NULL) OR
  ("channel" = 'PARENT_EXTERNAL' AND "recipient_parent_id" IS NOT NULL AND "recipient_user_id" IS NULL)
);

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_request_type_check"
  CHECK (("kind" = 'ACCOUNTING_REQUEST') = ("request_type" IS NOT NULL));
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_amount_check" CHECK ("amount" IS NULL OR "amount" > 0);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_period_check"
  CHECK ("period_from" IS NULL OR "period_to" IS NULL OR "period_to" >= "period_from");
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_done_operation_check"
  CHECK ("status" <> 'DONE' OR "kind" <> 'ACCOUNTING_REQUEST' OR "financial_operation_ref" IS NOT NULL);

ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_source_check" CHECK (
  (("file_id" IS NOT NULL)::int + ("child_document_id" IS NOT NULL)::int + ("generated_document_id" IS NOT NULL)::int) = 1
);

ALTER TABLE "organization_task_settings" ADD CONSTRAINT "organization_task_settings_days_check" CHECK (
  "due_business_days" BETWEEN 1 AND 30 AND "needs_info_reminder_business_days" BETWEEN 1 AND 30 AND
  "head_escalation_business_days" BETWEEN 1 AND 30
);
ALTER TABLE "organization_risk_settings" ADD CONSTRAINT "organization_risk_settings_check" CHECK (
  "attendance_threshold_percent" BETWEEN 1 AND 100 AND "attendance_window_days" BETWEEN 1 AND 365 AND
  "unpaid_check_day_of_month" BETWEEN 1 AND 28 AND "clearance_expiring_days" BETWEEN 1 AND 90
);

ALTER TABLE "document_template_versions" ADD CONSTRAINT "document_template_versions_version_check" CHECK ("version" >= 1);

-- Один действующий ответственный администратор ребёнка в филиале.
CREATE UNIQUE INDEX "child_responsible_admins_current_uniq"
  ON "child_responsible_admins" ("child_id", "branch_id") WHERE "valid_to" IS NULL;
ALTER TABLE "child_responsible_admins" ADD CONSTRAINT "child_responsible_admins_period_check"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- История неизменяема (append-only).
CREATE TRIGGER "task_events_no_update_delete" BEFORE UPDATE OR DELETE ON "task_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "task_attachments_no_update_delete" BEFORE UPDATE OR DELETE ON "task_attachments"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "document_template_versions_no_update_delete" BEFORE UPDATE OR DELETE ON "document_template_versions"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "child_work_statuses_no_update_delete" BEFORE UPDATE OR DELETE ON "child_work_statuses"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "tasks_no_delete" BEFORE DELETE ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "child_medical_suspensions_no_delete" BEFORE DELETE ON "child_medical_suspensions"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "child_contacts_no_delete" BEFORE DELETE ON "child_contacts"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();

-- Сформированный документ: меняется только статус (ACTIVE/ARCHIVED), содержимое и файл — нет.
CREATE FUNCTION "generated_documents_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'generated_documents: удаление запрещено' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'generated_documents: содержимое сформированного документа неизменяемо' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "generated_documents_guard_trg" BEFORE UPDATE OR DELETE ON "generated_documents"
  FOR EACH ROW EXECUTE FUNCTION "generated_documents_guard"();
