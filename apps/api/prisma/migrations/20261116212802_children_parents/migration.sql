-- Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6).
-- pg_trgm: индексный поиск по подстроке ФИО (ILIKE '%...%').
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Последовательность человекочитаемого кода ребёнка (формат временный до решения Q-B11).
CREATE SEQUENCE IF NOT EXISTS "child_code_seq" START WITH 1 INCREMENT BY 1;

-- CreateEnum
CREATE TYPE "child_status" AS ENUM ('TRIAL', 'COLD', 'ACTIVE', 'EXPELLED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "parent_relation_type" AS ENUM ('MOTHER', 'FATHER', 'GUARDIAN', 'GRANDPARENT', 'OTHER');

-- CreateEnum
CREATE TYPE "child_document_type" AS ENUM ('MEDICAL_CERTIFICATE', 'MEDICAL_OTHER', 'BIRTH_CERTIFICATE', 'IDENTITY_DOCUMENT', 'CONTRACT', 'CONSENT', 'OTHER');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "consent_type" AS ENUM ('PERSONAL_DATA_PROCESSING', 'COMMUNICATIONS');

-- CreateEnum
CREATE TYPE "consent_action" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "consent_source" AS ENUM ('PAPER', 'ELECTRONIC', 'IMPORT', 'OTHER');

-- CreateEnum
CREATE TYPE "import_batch_status" AS ENUM ('PENDING', 'VALIDATED', 'IMPORTED', 'FAILED');

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "children" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL DEFAULT ('C-'::text || lpad((nextval('child_code_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "last_name" VARCHAR(100) NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "middle_name" VARCHAR(100),
    "birth_date" DATE NOT NULL,
    "iin_encrypted" TEXT,
    "iin_hash" CHAR(64),
    "iin_key_version" SMALLINT,
    "photo_file_id" UUID,
    "status" "child_status" NOT NULL,
    "notes" TEXT,
    "search_name" TEXT NOT NULL,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "children_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_branches" (
    "child_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_branches_pkey" PRIMARY KEY ("child_id","branch_id")
);

-- CreateTable
CREATE TABLE "parents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "home_branch_id" UUID,
    "last_name" VARCHAR(100) NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "middle_name" VARCHAR(100),
    "phone" VARCHAR(20) NOT NULL,
    "whatsapp_phone" VARCHAR(20),
    "email" VARCHAR(320),
    "notes" TEXT,
    "portal_user_id" UUID,
    "search_name" TEXT NOT NULL,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "parents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_parent_relations" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "parent_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "relationship_type" "parent_relation_type" NOT NULL,
    "is_primary_contact" BOOLEAN NOT NULL DEFAULT false,
    "is_legal_representative" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "child_parent_relations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_status_history" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "previous_status" "child_status",
    "new_status" "child_status" NOT NULL,
    "reason" TEXT,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_comments" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "author_id" UUID,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "edited_at" TIMESTAMPTZ(3),

    CONSTRAINT "child_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_documents" (
    "id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "document_type" "child_document_type" NOT NULL,
    "file_id" UUID NOT NULL,
    "title" VARCHAR(255),
    "issued_at" DATE,
    "expires_at" DATE,
    "status" "document_status" NOT NULL DEFAULT 'ACTIVE',
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "child_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parent_consents" (
    "id" UUID NOT NULL,
    "parent_id" UUID NOT NULL,
    "consent_type" "consent_type" NOT NULL,
    "action" "consent_action" NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "text_version" VARCHAR(50) NOT NULL,
    "source" "consent_source" NOT NULL,
    "evidence_file_id" UUID,
    "note" VARCHAR(500),
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parent_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "source" VARCHAR(50) NOT NULL,
    "status" "import_batch_status" NOT NULL DEFAULT 'PENDING',
    "file_name" VARCHAR(255),
    "stats" JSONB,
    "error_report" JSONB,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_references" (
    "id" UUID NOT NULL,
    "source" VARCHAR(50) NOT NULL,
    "entity_type" VARCHAR(50) NOT NULL,
    "external_id" VARCHAR(100) NOT NULL,
    "entity_id" UUID NOT NULL,
    "import_batch_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "files_storage_key_key" ON "files"("storage_key");

-- CreateIndex
CREATE INDEX "files_organization_id_idx" ON "files"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "children_code_key" ON "children"("code");

-- CreateIndex
CREATE INDEX "children_organization_id_status_idx" ON "children"("organization_id", "status");

-- CreateIndex
CREATE INDEX "children_birth_date_idx" ON "children"("birth_date");

-- CreateIndex
CREATE INDEX "children_last_name_first_name_birth_date_idx" ON "children"("last_name", "first_name", "birth_date");

-- CreateIndex
CREATE INDEX "children_search_name_trgm_idx" ON "children" USING GIN ("search_name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "children_id_organization_id_key" ON "children"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "children_organization_id_iin_hash_key" ON "children"("organization_id", "iin_hash");

-- CreateIndex
CREATE INDEX "child_branches_branch_id_idx" ON "child_branches"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "parents_portal_user_id_key" ON "parents"("portal_user_id");

-- CreateIndex
CREATE INDEX "parents_organization_id_idx" ON "parents"("organization_id");

-- CreateIndex
CREATE INDEX "parents_home_branch_id_idx" ON "parents"("home_branch_id");

-- CreateIndex
CREATE INDEX "parents_phone_idx" ON "parents"("phone");

-- CreateIndex
CREATE INDEX "parents_whatsapp_phone_idx" ON "parents"("whatsapp_phone");

-- CreateIndex
CREATE INDEX "parents_search_name_trgm_idx" ON "parents" USING GIN ("search_name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "parents_id_organization_id_key" ON "parents"("id", "organization_id");

-- CreateIndex
CREATE INDEX "child_parent_relations_parent_id_idx" ON "child_parent_relations"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "child_parent_relations_child_id_parent_id_key" ON "child_parent_relations"("child_id", "parent_id");

-- CreateIndex
CREATE INDEX "child_status_history_child_id_changed_at_idx" ON "child_status_history"("child_id", "changed_at");

-- CreateIndex
CREATE INDEX "child_comments_child_id_created_at_idx" ON "child_comments"("child_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "child_documents_file_id_key" ON "child_documents"("file_id");

-- CreateIndex
CREATE INDEX "child_documents_child_id_document_type_idx" ON "child_documents"("child_id", "document_type");

-- CreateIndex
CREATE INDEX "parent_consents_parent_id_consent_type_effective_at_idx" ON "parent_consents"("parent_id", "consent_type", "effective_at");

-- CreateIndex
CREATE INDEX "external_references_entity_type_entity_id_idx" ON "external_references"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_references_source_entity_type_external_id_key" ON "external_references"("source", "entity_type", "external_id");

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "children" ADD CONSTRAINT "children_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "children" ADD CONSTRAINT "children_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "children" ADD CONSTRAINT "children_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "children" ADD CONSTRAINT "children_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_branches" ADD CONSTRAINT "child_branches_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_branches" ADD CONSTRAINT "child_branches_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_branches" ADD CONSTRAINT "child_branches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parents" ADD CONSTRAINT "parents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parents" ADD CONSTRAINT "parents_home_branch_id_organization_id_fkey" FOREIGN KEY ("home_branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parents" ADD CONSTRAINT "parents_portal_user_id_fkey" FOREIGN KEY ("portal_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parents" ADD CONSTRAINT "parents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parents" ADD CONSTRAINT "parents_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_parent_relations" ADD CONSTRAINT "child_parent_relations_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_parent_relations" ADD CONSTRAINT "child_parent_relations_parent_id_organization_id_fkey" FOREIGN KEY ("parent_id", "organization_id") REFERENCES "parents"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_parent_relations" ADD CONSTRAINT "child_parent_relations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_status_history" ADD CONSTRAINT "child_status_history_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_status_history" ADD CONSTRAINT "child_status_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_comments" ADD CONSTRAINT "child_comments_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_comments" ADD CONSTRAINT "child_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parent_consents" ADD CONSTRAINT "parent_consents_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "parents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parent_consents" ADD CONSTRAINT "parent_consents_evidence_file_id_fkey" FOREIGN KEY ("evidence_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parent_consents" ADD CONSTRAINT "parent_consents_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_import_batch_id_fkey" FOREIGN KEY ("import_batch_id") REFERENCES "import_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Ограничения, которые Prisma Schema не выражает декларативно
-- ---------------------------------------------------------------------------
ALTER SEQUENCE "child_code_seq" OWNED BY "children"."code";

ALTER TABLE "children" ADD CONSTRAINT "children_iin_consistency_check" CHECK (
  ("iin_encrypted" IS NULL AND "iin_hash" IS NULL AND "iin_key_version" IS NULL) OR
  ("iin_encrypted" IS NOT NULL AND "iin_hash" IS NOT NULL AND "iin_key_version" IS NOT NULL)
);
ALTER TABLE "children" ADD CONSTRAINT "children_archived_status_check"
  CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL));
ALTER TABLE "children" ADD CONSTRAINT "children_names_not_blank_check"
  CHECK (length(btrim("last_name")) > 0 AND length(btrim("first_name")) > 0);
ALTER TABLE "children" ADD CONSTRAINT "children_birth_date_check"
  CHECK ("birth_date" >= DATE '1990-01-01');

ALTER TABLE "parents" ADD CONSTRAINT "parents_phone_format_check" CHECK ("phone" ~ '^\+[0-9]{10,15}$');
ALTER TABLE "parents" ADD CONSTRAINT "parents_whatsapp_format_check"
  CHECK ("whatsapp_phone" IS NULL OR "whatsapp_phone" ~ '^\+[0-9]{10,15}$');
ALTER TABLE "parents" ADD CONSTRAINT "parents_email_lowercase_check" CHECK ("email" IS NULL OR "email" = lower("email"));
ALTER TABLE "parents" ADD CONSTRAINT "parents_names_not_blank_check"
  CHECK (length(btrim("last_name")) > 0 AND length(btrim("first_name")) > 0);

-- Не более одного основного контакта у ребёнка.
CREATE UNIQUE INDEX "child_parent_relations_one_primary_idx"
  ON "child_parent_relations" ("child_id") WHERE "is_primary_contact";

ALTER TABLE "child_documents" ADD CONSTRAINT "child_documents_dates_check"
  CHECK ("expires_at" IS NULL OR "issued_at" IS NULL OR "expires_at" >= "issued_at");
ALTER TABLE "files" ADD CONSTRAINT "files_size_check" CHECK ("size_bytes" > 0);
ALTER TABLE "child_comments" ADD CONSTRAINT "child_comments_text_check"
  CHECK (length(btrim("text")) > 0 AND length("text") <= 4000);

-- История статусов и согласий — только добавление (используется функция из миграции init).
CREATE TRIGGER "child_status_history_no_update_delete"
  BEFORE UPDATE OR DELETE ON "child_status_history"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "parent_consents_no_update_delete"
  BEFORE UPDATE OR DELETE ON "parent_consents"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
