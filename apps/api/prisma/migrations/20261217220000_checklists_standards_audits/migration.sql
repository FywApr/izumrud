-- CreateEnum
CREATE TYPE "ChecklistPurpose" AS ENUM ('GENERAL', 'AUDIT');

-- CreateEnum
CREATE TYPE "ChecklistVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "ChecklistAnswerType" AS ENUM ('CHECKBOX', 'PHOTO', 'COMMENT', 'SIGNATURE', 'DATE', 'TEXT', 'SELECT');

-- CreateEnum
CREATE TYPE "ChecklistAssignmentTarget" AS ENUM ('ORGANIZATION', 'BRANCH', 'ROLE', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "ChecklistRunStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ChecklistVerdict" AS ENUM ('PASS', 'FAIL', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('MINOR', 'MAJOR', 'CRITICAL');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'FIXED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "ChecklistFileKind" AS ENUM ('PHOTO', 'SIGNATURE', 'ATTACHMENT');

-- CreateEnum
CREATE TYPE "SignatureKind" AS ENUM ('DRAWN_IMAGE', 'ACKNOWLEDGEMENT');

-- CreateTable
CREATE TABLE "standards" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "standards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "standard_versions" (
    "id" UUID NOT NULL,
    "standard_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "change_note" TEXT,
    "effective_from" DATE,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by_id" UUID NOT NULL,

    CONSTRAINT "standard_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "purpose" "ChecklistPurpose" NOT NULL,
    "standard_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_template_versions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ChecklistVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,

    CONSTRAINT "checklist_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_sections" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" VARCHAR(255) NOT NULL,

    CONSTRAINT "checklist_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_items" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "description" TEXT,
    "answer_type" "ChecklistAnswerType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "options" JSONB,
    "weight" DECIMAL(6,2),

    CONSTRAINT "checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_assignments" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "target_type" "ChecklistAssignmentTarget" NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "role_id" UUID,
    "user_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "checklist_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_runs" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "purpose" "ChecklistPurpose" NOT NULL,
    "standard_version_id" UUID,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "executor_id" UUID NOT NULL,
    "status" "ChecklistRunStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "performed_on" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "checklist_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_answers" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "value_bool" BOOLEAN,
    "value_text" TEXT,
    "value_date" DATE,
    "value_option" VARCHAR(255),
    "comment" TEXT,
    "verdict" "ChecklistVerdict",
    "answered_by_id" UUID NOT NULL,
    "answered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signature_kind" "SignatureKind",
    "signed_by_id" UUID,
    "signed_at" TIMESTAMPTZ(3),
    "is_qualified_esignature" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "checklist_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_files" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "answer_id" UUID,
    "finding_id" UUID,
    "file_id" UUID NOT NULL,
    "kind" "ChecklistFileKind" NOT NULL,
    "added_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklist_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_findings" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "item_id" UUID,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "severity" "FindingSeverity" NOT NULL,
    "description" TEXT NOT NULL,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "task_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "resolution_comment" TEXT,

    CONSTRAINT "checklist_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_run_events" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "data" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklist_run_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "standards_code_key" ON "standards"("code");

-- CreateIndex
CREATE UNIQUE INDEX "standard_versions_standard_id_version_key" ON "standard_versions"("standard_id", "version");

-- CreateIndex
CREATE INDEX "checklist_templates_organization_id_purpose_idx" ON "checklist_templates"("organization_id", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_template_versions_template_id_version_key" ON "checklist_template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_sections_version_id_position_key" ON "checklist_sections"("version_id", "position");

-- CreateIndex
CREATE INDEX "checklist_items_version_id_idx" ON "checklist_items"("version_id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_items_section_id_position_key" ON "checklist_items"("section_id", "position");

-- CreateIndex
CREATE INDEX "checklist_assignments_template_id_revoked_at_idx" ON "checklist_assignments"("template_id", "revoked_at");

-- CreateIndex
CREATE INDEX "checklist_assignments_organization_id_idx" ON "checklist_assignments"("organization_id");

-- CreateIndex
CREATE INDEX "checklist_runs_organization_id_branch_id_purpose_status_idx" ON "checklist_runs"("organization_id", "branch_id", "purpose", "status");

-- CreateIndex
CREATE INDEX "checklist_runs_executor_id_status_idx" ON "checklist_runs"("executor_id", "status");

-- CreateIndex
CREATE INDEX "checklist_runs_template_id_idx" ON "checklist_runs"("template_id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_answers_run_id_item_id_key" ON "checklist_answers"("run_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_files_file_id_key" ON "checklist_files"("file_id");

-- CreateIndex
CREATE INDEX "checklist_files_run_id_idx" ON "checklist_files"("run_id");

-- CreateIndex
CREATE INDEX "checklist_files_answer_id_idx" ON "checklist_files"("answer_id");

-- CreateIndex
CREATE INDEX "checklist_files_finding_id_idx" ON "checklist_files"("finding_id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_findings_task_id_key" ON "checklist_findings"("task_id");

-- CreateIndex
CREATE INDEX "checklist_findings_run_id_idx" ON "checklist_findings"("run_id");

-- CreateIndex
CREATE INDEX "checklist_findings_organization_id_branch_id_severity_statu_idx" ON "checklist_findings"("organization_id", "branch_id", "severity", "status");

-- CreateIndex
CREATE INDEX "checklist_run_events_run_id_created_at_idx" ON "checklist_run_events"("run_id", "created_at");

-- AddForeignKey
ALTER TABLE "standards" ADD CONSTRAINT "standards_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "standard_versions" ADD CONSTRAINT "standard_versions_standard_id_fkey" FOREIGN KEY ("standard_id") REFERENCES "standards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "standard_versions" ADD CONSTRAINT "standard_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_standard_id_fkey" FOREIGN KEY ("standard_id") REFERENCES "standards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_sections" ADD CONSTRAINT "checklist_sections_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "checklist_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "checklist_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "checklist_sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_assignments" ADD CONSTRAINT "checklist_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "checklist_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "checklist_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_standard_version_id_fkey" FOREIGN KEY ("standard_version_id") REFERENCES "standard_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_answers" ADD CONSTRAINT "checklist_answers_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "checklist_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_answers" ADD CONSTRAINT "checklist_answers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "checklist_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_answers" ADD CONSTRAINT "checklist_answers_answered_by_id_fkey" FOREIGN KEY ("answered_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_answers" ADD CONSTRAINT "checklist_answers_signed_by_id_fkey" FOREIGN KEY ("signed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_files" ADD CONSTRAINT "checklist_files_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "checklist_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_files" ADD CONSTRAINT "checklist_files_answer_id_fkey" FOREIGN KEY ("answer_id") REFERENCES "checklist_answers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_files" ADD CONSTRAINT "checklist_files_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "checklist_findings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_files" ADD CONSTRAINT "checklist_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_files" ADD CONSTRAINT "checklist_files_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "checklist_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "checklist_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_findings" ADD CONSTRAINT "checklist_findings_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_run_events" ADD CONSTRAINT "checklist_run_events_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "checklist_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_run_events" ADD CONSTRAINT "checklist_run_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================================
-- Ручная часть: CHECK, триггеры, инварианты (ТЗ 2.5.8, 2.5.12; ADR-070).
-- =============================================================================================

ALTER TABLE "checklist_templates"
  ADD CONSTRAINT "checklist_templates_standard_audit_chk" CHECK ("standard_id" IS NULL OR "purpose" = 'AUDIT');

-- Не более одного черновика на шаблон.
CREATE UNIQUE INDEX "checklist_template_versions_one_draft_uq" ON "checklist_template_versions" ("template_id") WHERE "status" = 'DRAFT';
ALTER TABLE "checklist_template_versions"
  ADD CONSTRAINT "checklist_template_versions_pub_chk" CHECK (("status" = 'PUBLISHED') = ("published_at" IS NOT NULL)),
  ADD CONSTRAINT "checklist_template_versions_version_chk" CHECK ("version" >= 1);

ALTER TABLE "checklist_items"
  ADD CONSTRAINT "checklist_items_select_options_chk" CHECK (
    ("answer_type" = 'SELECT') = ("options" IS NOT NULL AND jsonb_typeof("options") = 'array' AND jsonb_array_length("options") >= 2)
  ),
  ADD CONSTRAINT "checklist_items_weight_chk" CHECK ("weight" IS NULL OR "weight" > 0),
  ADD CONSTRAINT "checklist_items_position_chk" CHECK ("position" >= 0);
ALTER TABLE "checklist_sections" ADD CONSTRAINT "checklist_sections_position_chk" CHECK ("position" >= 0);

ALTER TABLE "checklist_assignments"
  ADD CONSTRAINT "checklist_assignments_target_chk" CHECK (
    ("target_type" = 'ORGANIZATION' AND "branch_id" IS NULL AND "role_id" IS NULL AND "user_id" IS NULL)
    OR ("target_type" = 'BRANCH' AND "branch_id" IS NOT NULL AND "role_id" IS NULL AND "user_id" IS NULL)
    OR ("target_type" = 'ROLE' AND "role_id" IS NOT NULL AND "user_id" IS NULL)
    OR ("target_type" = 'EMPLOYEE' AND "user_id" IS NOT NULL AND "role_id" IS NULL AND "branch_id" IS NULL)
  );

ALTER TABLE "checklist_runs"
  ADD CONSTRAINT "checklist_runs_status_chk" CHECK (
    ("status" = 'COMPLETED') = ("completed_at" IS NOT NULL)
    AND ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
  );

ALTER TABLE "checklist_answers"
  -- Подпись чек-листа никогда не является квалифицированной ЭЦП (ТЗ 2.5.8; ADR-029, ADR-070).
  ADD CONSTRAINT "checklist_answers_not_qualified_esignature_chk" CHECK ("is_qualified_esignature" = false),
  ADD CONSTRAINT "checklist_answers_signature_chk" CHECK (
    ("signature_kind" IS NULL) = ("signed_at" IS NULL) AND ("signed_at" IS NULL) = ("signed_by_id" IS NULL)
  );

ALTER TABLE "checklist_files"
  ADD CONSTRAINT "checklist_files_target_chk" CHECK ("answer_id" IS NULL OR "finding_id" IS NULL),
  ADD CONSTRAINT "checklist_files_signature_answer_chk" CHECK ("kind" <> 'SIGNATURE' OR "answer_id" IS NOT NULL);

ALTER TABLE "checklist_findings"
  ADD CONSTRAINT "checklist_findings_resolved_chk" CHECK (("status" = 'OPEN') = ("resolved_at" IS NULL));

-- Общий запрет изменения и удаления (история, версии стандартов).
CREATE FUNCTION "checklists_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_run_events_ro" BEFORE UPDATE OR DELETE ON "checklist_run_events"
  FOR EACH ROW EXECUTE FUNCTION "checklists_append_only"();
CREATE TRIGGER "standard_versions_ro" BEFORE UPDATE OR DELETE ON "standard_versions"
  FOR EACH ROW EXECUTE FUNCTION "checklists_append_only"();

-- Версия шаблона: опубликованная неизменяема и неудаляема; DRAFT -> PUBLISHED допустим один раз.
CREATE FUNCTION "checklist_version_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'published checklist version is immutable' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'PUBLISHED' THEN
    RAISE EXCEPTION 'published checklist version is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."template_id" <> OLD."template_id" OR NEW."version" <> OLD."version" THEN
    RAISE EXCEPTION 'checklist version identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_template_versions_guard" BEFORE UPDATE OR DELETE ON "checklist_template_versions"
  FOR EACH ROW EXECUTE FUNCTION "checklist_version_guard"();

-- Разделы и пункты: менять можно только в черновике; пункт принадлежит той же версии, что и раздел.
CREATE FUNCTION "checklist_structure_guard"() RETURNS trigger AS $$
DECLARE v_id uuid; v_status "ChecklistVersionStatus";
BEGIN
  IF TG_OP = 'INSERT' THEN v_id := NEW."version_id"; ELSE v_id := OLD."version_id"; END IF;
  SELECT "status" INTO v_status FROM "checklist_template_versions" WHERE "id" = v_id;
  IF v_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'checklist structure of a published version is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'checklist_items' AND TG_OP <> 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "checklist_sections" s WHERE s."id" = NEW."section_id" AND s."version_id" = NEW."version_id") THEN
      RAISE EXCEPTION 'checklist item section belongs to another version' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_sections_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_sections"
  FOR EACH ROW EXECUTE FUNCTION "checklist_structure_guard"();
CREATE TRIGGER "checklist_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_items"
  FOR EACH ROW EXECUTE FUNCTION "checklist_structure_guard"();

-- Назначение: организация шаблона организации совпадает; менять можно только закрытие.
CREATE FUNCTION "checklist_assignment_guard"() RETURNS trigger AS $$
DECLARE t_org uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'checklist assignments are closed, not deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "organization_id" INTO t_org FROM "checklist_templates" WHERE "id" = NEW."template_id";
    IF t_org IS NOT NULL AND t_org <> NEW."organization_id" THEN
      RAISE EXCEPTION 'assignment organization differs from template organization' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."template_id" <> OLD."template_id" OR NEW."target_type" <> OLD."target_type"
     OR NEW."organization_id" <> OLD."organization_id"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id" OR NEW."role_id" IS DISTINCT FROM OLD."role_id"
     OR NEW."user_id" IS DISTINCT FROM OLD."user_id" OR OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'checklist assignment may only be closed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_assignments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_assignments"
  FOR EACH ROW EXECUTE FUNCTION "checklist_assignment_guard"();

-- Прохождение: только опубликованная версия своего шаблона; шаблон сети либо той же организации; конечные статусы неизменяемы.
CREATE FUNCTION "checklist_run_guard"() RETURNS trigger AS $$
DECLARE v_status "ChecklistVersionStatus"; v_template uuid; t_org uuid; t_purpose "ChecklistPurpose";
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'checklist runs are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status", "template_id" INTO v_status, v_template FROM "checklist_template_versions" WHERE "id" = NEW."version_id";
    IF v_status IS DISTINCT FROM 'PUBLISHED' OR v_template IS DISTINCT FROM NEW."template_id" THEN
      RAISE EXCEPTION 'checklist run requires a published version of its template' USING ERRCODE = 'check_violation';
    END IF;
    SELECT "organization_id", "purpose" INTO t_org, t_purpose FROM "checklist_templates" WHERE "id" = NEW."template_id";
    IF t_org IS NOT NULL AND t_org <> NEW."organization_id" THEN
      RAISE EXCEPTION 'checklist run organization differs from template organization' USING ERRCODE = 'check_violation';
    END IF;
    IF t_purpose <> NEW."purpose" THEN
      RAISE EXCEPTION 'checklist run purpose differs from template purpose' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'finished checklist run is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."template_id" <> OLD."template_id" OR NEW."version_id" <> OLD."version_id" OR NEW."purpose" <> OLD."purpose"
     OR NEW."organization_id" <> OLD."organization_id" OR NEW."branch_id" <> OLD."branch_id"
     OR NEW."executor_id" <> OLD."executor_id" OR NEW."standard_version_id" IS DISTINCT FROM OLD."standard_version_id" THEN
    RAISE EXCEPTION 'checklist run identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_runs_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_runs"
  FOR EACH ROW EXECUTE FUNCTION "checklist_run_guard"();

-- Ответы: только пока прохождение IN_PROGRESS; пункт той же версии; вердикт — только в аудитах.
CREATE FUNCTION "checklist_answer_guard"() RETURNS trigger AS $$
DECLARE r_status "ChecklistRunStatus"; r_version uuid; r_purpose "ChecklistPurpose"; r_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN r_id := OLD."run_id"; ELSE r_id := NEW."run_id"; END IF;
  SELECT "status", "version_id", "purpose" INTO r_status, r_version, r_purpose FROM "checklist_runs" WHERE "id" = r_id;
  IF r_status IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'answers of a finished checklist run are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM "checklist_items" i WHERE i."id" = NEW."item_id" AND i."version_id" = r_version) THEN
    RAISE EXCEPTION 'answer item does not belong to the run version' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."verdict" IS NOT NULL AND r_purpose <> 'AUDIT' THEN
    RAISE EXCEPTION 'verdict is allowed only in audits' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_answers_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_answers"
  FOR EACH ROW EXECUTE FUNCTION "checklist_answer_guard"();

-- Файлы: только пока IN_PROGRESS; владелец файла = организация прохождения; ответ/замечание того же прохождения.
CREATE FUNCTION "checklist_file_guard"() RETURNS trigger AS $$
DECLARE r_status "ChecklistRunStatus"; r_org uuid; r_id uuid; f_org uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'checklist files are not updatable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN r_id := OLD."run_id"; ELSE r_id := NEW."run_id"; END IF;
  SELECT "status", "organization_id" INTO r_status, r_org FROM "checklist_runs" WHERE "id" = r_id;
  IF r_status IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'files of a finished checklist run are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT "organization_id" INTO f_org FROM "files" WHERE "id" = NEW."file_id";
  IF f_org IS DISTINCT FROM r_org THEN
    RAISE EXCEPTION 'file organization differs from checklist run organization' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."answer_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "checklist_answers" a WHERE a."id" = NEW."answer_id" AND a."run_id" = NEW."run_id") THEN
    RAISE EXCEPTION 'file answer belongs to another run' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."finding_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "checklist_findings" x WHERE x."id" = NEW."finding_id" AND x."run_id" = NEW."run_id") THEN
    RAISE EXCEPTION 'file finding belongs to another run' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_files_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_files"
  FOR EACH ROW EXECUTE FUNCTION "checklist_file_guard"();

-- Замечания: только в аудитах и пока IN_PROGRESS; содержание после завершения неизменяемо, меняется только статус исправления.
CREATE FUNCTION "checklist_finding_guard"() RETURNS trigger AS $$
DECLARE r_status "ChecklistRunStatus"; r_purpose "ChecklistPurpose"; r_version uuid; r_org uuid; r_branch uuid; t_org uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT "status" INTO r_status FROM "checklist_runs" WHERE "id" = OLD."run_id";
    IF r_status IS DISTINCT FROM 'IN_PROGRESS' THEN
      RAISE EXCEPTION 'findings of a finished audit are not deletable' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  SELECT "status", "purpose", "version_id", "organization_id", "branch_id" INTO r_status, r_purpose, r_version, r_org, r_branch
    FROM "checklist_runs" WHERE "id" = NEW."run_id";
  IF NEW."organization_id" <> r_org OR NEW."branch_id" <> r_branch THEN
    RAISE EXCEPTION 'finding scope differs from audit scope' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."task_id" IS NOT NULL THEN
    SELECT "organization_id" INTO t_org FROM "tasks" WHERE "id" = NEW."task_id";
    IF t_org IS DISTINCT FROM NEW."organization_id" THEN
      RAISE EXCEPTION 'corrective task belongs to another organization' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF r_purpose <> 'AUDIT' OR r_status <> 'IN_PROGRESS' THEN
      RAISE EXCEPTION 'findings can be added only to an audit in progress' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."item_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "checklist_items" i WHERE i."id" = NEW."item_id" AND i."version_id" = r_version) THEN
      RAISE EXCEPTION 'finding item does not belong to the audit version' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."run_id" <> OLD."run_id" OR NEW."item_id" IS DISTINCT FROM OLD."item_id" OR NEW."created_by_id" <> OLD."created_by_id" THEN
    RAISE EXCEPTION 'finding identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r_status <> 'IN_PROGRESS' AND (NEW."severity" <> OLD."severity" OR NEW."description" <> OLD."description") THEN
    RAISE EXCEPTION 'finding content of a finished audit is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "checklist_findings_guard" BEFORE INSERT OR UPDATE OR DELETE ON "checklist_findings"
  FOR EACH ROW EXECUTE FUNCTION "checklist_finding_guard"();
