-- Библиотека, академия и тайм-трекер (ТЗ 2.5.6, 2.5.12; этап 7, пакет K; ADR-071…ADR-073). Аддитивная миграция.
-- Номер сертификата.
CREATE SEQUENCE IF NOT EXISTS "academy_certificate_seq";

-- CreateEnum
CREATE TYPE "library_material_kind" AS ENUM ('BRANDBOOK', 'SERVICE_STANDARD', 'REGULATION', 'INSTRUCTION', 'TEMPLATE', 'MARKETING', 'METHODICAL', 'SCENARIO', 'VIDEO', 'PRESENTATION', 'PDF');
-- CreateEnum
CREATE TYPE "library_audience" AS ENUM ('COACHES', 'ADMINS', 'SALES', 'MANAGERS', 'FRANCHISEES');
-- CreateEnum
CREATE TYPE "academy_course_status" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
-- CreateEnum
CREATE TYPE "academy_question_kind" AS ENUM ('SINGLE', 'MULTI');
-- CreateEnum
CREATE TYPE "academy_assignment_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');
-- CreateEnum
CREATE TYPE "academy_assignment_source" AS ENUM ('EMPLOYEE', 'ROLE', 'BRANCH', 'ORGANIZATION');
-- CreateEnum
CREATE TYPE "attestation_result" AS ENUM ('PASSED', 'FAILED');
-- CreateEnum
CREATE TYPE "time_entry_status" AS ENUM ('OPEN', 'CLOSED', 'CORRECTED');
-- CreateEnum
CREATE TYPE "time_entry_source" AS ENUM ('SELF', 'MANAGER');
-- CreateTable
CREATE TABLE "library_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "title" VARCHAR(255) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "library_categories_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "library_materials" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "category_id" UUID,
    "kind" "library_material_kind" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" VARCHAR(2000),
    "audiences" "library_audience"[] DEFAULT ARRAY[]::"library_audience"[],
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_materials_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "library_material_versions" (
    "id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "file_id" UUID,
    "external_url" VARCHAR(1000),
    "change_note" VARCHAR(1000),
    "published_by_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "library_material_versions_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_courses" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "title" VARCHAR(255) NOT NULL,
    "description" VARCHAR(2000),
    "status" "academy_course_status" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "copied_from_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "academy_courses_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_course_items" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "academy_course_items_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_tests" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "passing_percent" SMALLINT,
    "max_attempts" SMALLINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_tests_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_test_questions" (
    "id" UUID NOT NULL,
    "test_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "kind" "academy_question_kind" NOT NULL,
    CONSTRAINT "academy_test_questions_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_test_options" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "is_correct" BOOLEAN NOT NULL,
    CONSTRAINT "academy_test_options_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_assignments" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "employee_id" UUID NOT NULL,
    "source" "academy_assignment_source" NOT NULL,
    "status" "academy_assignment_status" NOT NULL DEFAULT 'NOT_STARTED',
    "due_at" TIMESTAMPTZ(3),
    "assigned_by_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "academy_assignments_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_item_completions" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "material_version_id" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_item_completions_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_test_attempts" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "test_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correct_count" INTEGER NOT NULL,
    "total_count" INTEGER NOT NULL,
    "score_percent" DECIMAL(5,2) NOT NULL,
    "passed" BOOLEAN,
    CONSTRAINT "academy_test_attempts_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_attempt_answers" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "option_ids" UUID[],
    "is_correct" BOOLEAN NOT NULL,
    CONSTRAINT "academy_attempt_answers_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_certificates" (
    "id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL DEFAULT ('C-'::text || lpad((nextval('academy_certificate_seq'::regclass))::text, 6, '0'::text)),
    "assignment_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "course_title" VARCHAR(255) NOT NULL,
    "employee_name" VARCHAR(300) NOT NULL,
    "completed_at" TIMESTAMPTZ(3) NOT NULL,
    "score_percent" DECIMAL(5,2),
    "passed" BOOLEAN,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_certificates_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "academy_attestations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "course_id" UUID,
    "result" "attestation_result" NOT NULL,
    "comment" VARCHAR(2000),
    "attested_on" DATE NOT NULL,
    "recorded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "academy_attestations_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "time_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "status" "time_entry_status" NOT NULL DEFAULT 'OPEN',
    "source" "time_entry_source" NOT NULL,
    "created_reason" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "time_entries_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "time_entry_corrections" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "prev_started_at" TIMESTAMPTZ(3) NOT NULL,
    "prev_ended_at" TIMESTAMPTZ(3),
    "new_started_at" TIMESTAMPTZ(3) NOT NULL,
    "new_ended_at" TIMESTAMPTZ(3),
    "reason" VARCHAR(500) NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "time_entry_corrections_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "library_categories_organization_id_idx" ON "library_categories"("organization_id");
-- CreateIndex
CREATE INDEX "library_materials_organization_id_archived_at_idx" ON "library_materials"("organization_id", "archived_at");
-- CreateIndex
CREATE INDEX "library_materials_category_id_idx" ON "library_materials"("category_id");
-- CreateIndex
CREATE UNIQUE INDEX "library_material_versions_file_id_key" ON "library_material_versions"("file_id");
-- CreateIndex
CREATE UNIQUE INDEX "library_material_versions_material_id_version_key" ON "library_material_versions"("material_id", "version");
-- CreateIndex
CREATE INDEX "academy_courses_organization_id_status_idx" ON "academy_courses"("organization_id", "status");
-- CreateIndex
CREATE INDEX "academy_course_items_course_id_position_idx" ON "academy_course_items"("course_id", "position");
-- CreateIndex
CREATE UNIQUE INDEX "academy_course_items_course_id_material_id_key" ON "academy_course_items"("course_id", "material_id");
-- CreateIndex
CREATE UNIQUE INDEX "academy_tests_course_id_key" ON "academy_tests"("course_id");
-- CreateIndex
CREATE INDEX "academy_test_questions_test_id_position_idx" ON "academy_test_questions"("test_id", "position");
-- CreateIndex
CREATE INDEX "academy_test_options_question_id_position_idx" ON "academy_test_options"("question_id", "position");
-- CreateIndex
CREATE INDEX "academy_assignments_organization_id_status_idx" ON "academy_assignments"("organization_id", "status");
-- CreateIndex
CREATE INDEX "academy_assignments_employee_id_status_idx" ON "academy_assignments"("employee_id", "status");
-- CreateIndex
CREATE INDEX "academy_assignments_branch_id_idx" ON "academy_assignments"("branch_id");
-- CreateIndex
CREATE INDEX "academy_assignments_course_id_idx" ON "academy_assignments"("course_id");
-- CreateIndex
CREATE UNIQUE INDEX "academy_item_completions_assignment_id_item_id_key" ON "academy_item_completions"("assignment_id", "item_id");
-- CreateIndex
CREATE UNIQUE INDEX "academy_test_attempts_assignment_id_attempt_no_key" ON "academy_test_attempts"("assignment_id", "attempt_no");
-- CreateIndex
CREATE UNIQUE INDEX "academy_attempt_answers_attempt_id_question_id_key" ON "academy_attempt_answers"("attempt_id", "question_id");
-- CreateIndex
CREATE UNIQUE INDEX "academy_certificates_assignment_id_key" ON "academy_certificates"("assignment_id");
-- CreateIndex
CREATE INDEX "academy_certificates_employee_id_idx" ON "academy_certificates"("employee_id");
-- CreateIndex
CREATE UNIQUE INDEX "academy_certificates_number_key" ON "academy_certificates"("number");
-- CreateIndex
CREATE INDEX "academy_attestations_employee_id_attested_on_idx" ON "academy_attestations"("employee_id", "attested_on");
-- CreateIndex
CREATE INDEX "academy_attestations_organization_id_idx" ON "academy_attestations"("organization_id");
-- CreateIndex
CREATE INDEX "time_entries_employee_id_started_at_idx" ON "time_entries"("employee_id", "started_at");
-- CreateIndex
CREATE INDEX "time_entries_branch_id_work_date_idx" ON "time_entries"("branch_id", "work_date");
-- CreateIndex
CREATE INDEX "time_entries_organization_id_work_date_idx" ON "time_entries"("organization_id", "work_date");
-- CreateIndex
CREATE UNIQUE INDEX "time_entry_corrections_entry_id_seq_key" ON "time_entry_corrections"("entry_id", "seq");
-- AddForeignKey
ALTER TABLE "library_categories" ADD CONSTRAINT "library_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_categories" ADD CONSTRAINT "library_categories_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_materials" ADD CONSTRAINT "library_materials_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_materials" ADD CONSTRAINT "library_materials_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "library_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_materials" ADD CONSTRAINT "library_materials_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_material_versions" ADD CONSTRAINT "library_material_versions_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "library_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_material_versions" ADD CONSTRAINT "library_material_versions_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "library_material_versions" ADD CONSTRAINT "library_material_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_copied_from_id_fkey" FOREIGN KEY ("copied_from_id") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_course_items" ADD CONSTRAINT "academy_course_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "academy_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_course_items" ADD CONSTRAINT "academy_course_items_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "library_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_tests" ADD CONSTRAINT "academy_tests_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "academy_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_test_questions" ADD CONSTRAINT "academy_test_questions_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "academy_tests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_test_options" ADD CONSTRAINT "academy_test_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "academy_test_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_assignments" ADD CONSTRAINT "academy_assignments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_assignments" ADD CONSTRAINT "academy_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_assignments" ADD CONSTRAINT "academy_assignments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_assignments" ADD CONSTRAINT "academy_assignments_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_assignments" ADD CONSTRAINT "academy_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_item_completions" ADD CONSTRAINT "academy_item_completions_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "academy_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_item_completions" ADD CONSTRAINT "academy_item_completions_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "academy_course_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_item_completions" ADD CONSTRAINT "academy_item_completions_material_version_id_fkey" FOREIGN KEY ("material_version_id") REFERENCES "library_material_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_test_attempts" ADD CONSTRAINT "academy_test_attempts_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "academy_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_test_attempts" ADD CONSTRAINT "academy_test_attempts_test_id_fkey" FOREIGN KEY ("test_id") REFERENCES "academy_tests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attempt_answers" ADD CONSTRAINT "academy_attempt_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "academy_test_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attempt_answers" ADD CONSTRAINT "academy_attempt_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "academy_test_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_certificates" ADD CONSTRAINT "academy_certificates_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "academy_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_certificates" ADD CONSTRAINT "academy_certificates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_certificates" ADD CONSTRAINT "academy_certificates_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_certificates" ADD CONSTRAINT "academy_certificates_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attestations" ADD CONSTRAINT "academy_attestations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attestations" ADD CONSTRAINT "academy_attestations_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attestations" ADD CONSTRAINT "academy_attestations_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "academy_attestations" ADD CONSTRAINT "academy_attestations_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_employee_id_organization_id_fkey" FOREIGN KEY ("employee_id", "organization_id") REFERENCES "employees"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "time_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "time_entry_corrections" ADD CONSTRAINT "time_entry_corrections_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Ограничения и триггеры (вручную; ADR-071…ADR-073)
-- =============================================================================

CREATE FUNCTION "knowledge_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- Библиотека
CREATE UNIQUE INDEX "library_categories_title_uq"
  ON "library_categories" (COALESCE("organization_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("title"))
  WHERE "archived_at" IS NULL;

ALTER TABLE "library_material_versions"
  ADD CONSTRAINT "library_versions_content_chk"
    CHECK ((("file_id" IS NOT NULL)::int + ("external_url" IS NOT NULL)::int) = 1),
  ADD CONSTRAINT "library_versions_url_chk"
    CHECK ("external_url" IS NULL OR "external_url" ~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$'),
  ADD CONSTRAINT "library_versions_number_chk" CHECK ("version" >= 1);

-- Организация и вид материала неизменяемы; сетевой ресурс не становится ресурсом организации и наоборот.
CREATE FUNCTION "library_material_guard"() RETURNS trigger AS $$
BEGIN
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id" THEN
    RAISE EXCEPTION 'library material organization is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "library_materials_guard" BEFORE UPDATE ON "library_materials"
  FOR EACH ROW EXECUTE FUNCTION "library_material_guard"();

-- Файл версии: категория library; владелец файла = организация материала (сетевой ресурс — организация ГО, тип OWN).
CREATE FUNCTION "library_version_guard"() RETURNS trigger AS $$
DECLARE
  m_org uuid;
  f_org uuid;
  f_cat text;
  o_type "organization_type";
BEGIN
  IF NEW."file_id" IS NULL THEN RETURN NEW; END IF;
  SELECT "organization_id" INTO m_org FROM "library_materials" WHERE "id" = NEW."material_id";
  SELECT "organization_id", "category" INTO f_org, f_cat FROM "files" WHERE "id" = NEW."file_id";
  IF f_cat IS DISTINCT FROM 'library' THEN
    RAISE EXCEPTION 'library file must have category library' USING ERRCODE = 'check_violation';
  END IF;
  IF m_org IS NULL THEN
    SELECT "type" INTO o_type FROM "organizations" WHERE "id" = f_org;
    IF o_type IS DISTINCT FROM 'OWN' THEN
      RAISE EXCEPTION 'network library file must belong to the head organization' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF f_org IS DISTINCT FROM m_org THEN
    RAISE EXCEPTION 'library file must belong to the material organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "library_versions_guard" BEFORE INSERT ON "library_material_versions"
  FOR EACH ROW EXECUTE FUNCTION "library_version_guard"();
CREATE TRIGGER "library_versions_ro" BEFORE UPDATE OR DELETE ON "library_material_versions"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();

-- ---------------------------------------------------------------- Академия: курсы
ALTER TABLE "academy_courses"
  ADD CONSTRAINT "academy_courses_published_chk" CHECK ("status" = 'DRAFT' OR "published_at" IS NOT NULL);
ALTER TABLE "academy_tests"
  ADD CONSTRAINT "academy_tests_passing_chk" CHECK ("passing_percent" IS NULL OR ("passing_percent" BETWEEN 1 AND 100)),
  ADD CONSTRAINT "academy_tests_attempts_chk" CHECK ("max_attempts" IS NULL OR "max_attempts" >= 1);

-- Курс: организация неизменяема; опубликованный курс не меняется (только архивация); удалять можно только черновик.
CREATE FUNCTION "academy_course_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'only draft course can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id" THEN
    RAISE EXCEPTION 'course organization is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'ARCHIVED' THEN
    RAISE EXCEPTION 'archived course is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'PUBLISHED' THEN
    IF NEW."status" <> 'ARCHIVED' OR NEW."title" <> OLD."title"
       OR NEW."description" IS DISTINCT FROM OLD."description" THEN
      RAISE EXCEPTION 'published course is immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "academy_courses_guard" BEFORE UPDATE OR DELETE ON "academy_courses"
  FOR EACH ROW EXECUTE FUNCTION "academy_course_guard"();

-- Состав курса (материалы, тест, вопросы, варианты) меняется только пока курс — DRAFT.
CREATE FUNCTION "academy_structure_guard"() RETURNS trigger AS $$
DECLARE
  cid uuid;
  st "academy_course_status";
  c_org uuid;
  m_org uuid;
  row_new record;
BEGIN
  IF TG_OP = 'DELETE' THEN row_new := OLD; ELSE row_new := NEW; END IF;
  IF TG_TABLE_NAME = 'academy_course_items' THEN
    cid := row_new."course_id";
  ELSIF TG_TABLE_NAME = 'academy_tests' THEN
    cid := row_new."course_id";
  ELSIF TG_TABLE_NAME = 'academy_test_questions' THEN
    SELECT "course_id" INTO cid FROM "academy_tests" WHERE "id" = row_new."test_id";
  ELSE
    SELECT t."course_id" INTO cid FROM "academy_test_questions" q JOIN "academy_tests" t ON t."id" = q."test_id"
      WHERE q."id" = row_new."question_id";
  END IF;
  -- Курс уже удалён каскадом (черновик) — проверять нечего.
  SELECT "status", "organization_id" INTO st, c_org FROM "academy_courses" WHERE "id" = cid;
  IF NOT FOUND THEN RETURN row_new; END IF;
  IF st <> 'DRAFT' THEN
    RAISE EXCEPTION 'course content can be changed only in draft' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'academy_course_items' AND TG_OP <> 'DELETE' THEN
    SELECT "organization_id" INTO m_org FROM "library_materials" WHERE "id" = NEW."material_id";
    IF m_org IS NOT NULL AND m_org IS DISTINCT FROM c_org THEN
      RAISE EXCEPTION 'course material must be a network material or belong to the course organization' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN row_new;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "academy_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "academy_course_items"
  FOR EACH ROW EXECUTE FUNCTION "academy_structure_guard"();
CREATE TRIGGER "academy_tests_guard" BEFORE INSERT OR UPDATE OR DELETE ON "academy_tests"
  FOR EACH ROW EXECUTE FUNCTION "academy_structure_guard"();
CREATE TRIGGER "academy_questions_guard" BEFORE INSERT OR UPDATE OR DELETE ON "academy_test_questions"
  FOR EACH ROW EXECUTE FUNCTION "academy_structure_guard"();
CREATE TRIGGER "academy_options_guard" BEFORE INSERT OR UPDATE OR DELETE ON "academy_test_options"
  FOR EACH ROW EXECUTE FUNCTION "academy_structure_guard"();

-- ---------------------------------------------------------------- Академия: назначения и прогресс
ALTER TABLE "academy_assignments"
  ADD CONSTRAINT "academy_assignments_completed_chk" CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL));
CREATE UNIQUE INDEX "academy_assignments_active_uq"
  ON "academy_assignments" ("course_id", "employee_id") WHERE "cancelled_at" IS NULL;

CREATE FUNCTION "academy_assignment_guard"() RETURNS trigger AS $$
DECLARE
  c record;
  b_org uuid;
  items_total int;
  items_done int;
  t_id uuid;
  t_pass int;
  attempts_total int;
  attempts_passed int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'academy assignment cannot be deleted (cancel it)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status", "organization_id" INTO c FROM "academy_courses" WHERE "id" = NEW."course_id";
    IF c."status" IS DISTINCT FROM 'PUBLISHED' THEN
      RAISE EXCEPTION 'only published course can be assigned' USING ERRCODE = 'check_violation';
    END IF;
    IF c."organization_id" IS NOT NULL AND c."organization_id" <> NEW."organization_id" THEN
      RAISE EXCEPTION 'organization course can be assigned only inside the organization' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."branch_id" IS NOT NULL THEN
      SELECT "organization_id" INTO b_org FROM "branches" WHERE "id" = NEW."branch_id";
      IF b_org IS DISTINCT FROM NEW."organization_id" THEN
        RAISE EXCEPTION 'assignment branch must belong to the organization' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW."status" <> 'NOT_STARTED' THEN
      RAISE EXCEPTION 'assignment must start as NOT_STARTED' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW."course_id" <> OLD."course_id" OR NEW."employee_id" <> OLD."employee_id"
     OR NEW."organization_id" <> OLD."organization_id" THEN
    RAISE EXCEPTION 'assignment target is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'COMPLETED' THEN
    RAISE EXCEPTION 'completed assignment is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."cancelled_at" IS NOT NULL AND NEW."cancelled_at" IS NULL THEN
    RAISE EXCEPTION 'cancelled assignment cannot be restored' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" <> OLD."status" THEN
    IF NOT ((OLD."status" = 'NOT_STARTED' AND NEW."status" IN ('IN_PROGRESS', 'COMPLETED'))
         OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" = 'COMPLETED')) THEN
      RAISE EXCEPTION 'invalid assignment status transition % -> %', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'COMPLETED' THEN
    IF NEW."cancelled_at" IS NOT NULL THEN
      RAISE EXCEPTION 'cancelled assignment cannot be completed' USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO items_total FROM "academy_course_items" WHERE "course_id" = NEW."course_id";
    SELECT count(*) INTO items_done FROM "academy_item_completions" WHERE "assignment_id" = NEW."id";
    IF items_done < items_total THEN
      RAISE EXCEPTION 'not all course materials are completed' USING ERRCODE = 'check_violation';
    END IF;
    SELECT "id", "passing_percent" INTO t_id, t_pass FROM "academy_tests" WHERE "course_id" = NEW."course_id";
    IF t_id IS NOT NULL THEN
      SELECT count(*), count(*) FILTER (WHERE "passed" IS TRUE) INTO attempts_total, attempts_passed
        FROM "academy_test_attempts" WHERE "assignment_id" = NEW."id";
      IF attempts_total = 0 THEN
        RAISE EXCEPTION 'course test has not been taken' USING ERRCODE = 'check_violation';
      END IF;
      IF t_pass IS NOT NULL AND attempts_passed = 0 THEN
        RAISE EXCEPTION 'course test has not been passed' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "academy_assignments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "academy_assignments"
  FOR EACH ROW EXECUTE FUNCTION "academy_assignment_guard"();

CREATE FUNCTION "academy_progress_guard"() RETURNS trigger AS $$
DECLARE
  a record;
  v_course uuid;
  v_material uuid;
  i_material uuid;
  t record;
BEGIN
  SELECT "course_id", "status", "cancelled_at" INTO a FROM "academy_assignments" WHERE "id" = NEW."assignment_id";
  IF a."status" = 'COMPLETED' OR a."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'assignment is closed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'academy_item_completions' THEN
    SELECT "course_id", "material_id" INTO v_course, i_material FROM "academy_course_items" WHERE "id" = NEW."item_id";
    IF v_course IS DISTINCT FROM a."course_id" THEN
      RAISE EXCEPTION 'item does not belong to the assignment course' USING ERRCODE = 'check_violation';
    END IF;
    SELECT "material_id" INTO v_material FROM "library_material_versions" WHERE "id" = NEW."material_version_id";
    IF v_material IS DISTINCT FROM i_material THEN
      RAISE EXCEPTION 'material version does not belong to the item material' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT "course_id", "passing_percent", "max_attempts" INTO t FROM "academy_tests" WHERE "id" = NEW."test_id";
    IF t."course_id" IS DISTINCT FROM a."course_id" THEN
      RAISE EXCEPTION 'test does not belong to the assignment course' USING ERRCODE = 'check_violation';
    END IF;
    IF t."max_attempts" IS NOT NULL AND NEW."attempt_no" > t."max_attempts" THEN
      RAISE EXCEPTION 'attempt limit exceeded' USING ERRCODE = 'check_violation';
    END IF;
    IF t."passing_percent" IS NULL AND NEW."passed" IS NOT NULL THEN
      RAISE EXCEPTION 'pass/fail is not allowed without configured threshold' USING ERRCODE = 'check_violation';
    END IF;
    IF t."passing_percent" IS NOT NULL AND NEW."passed" IS DISTINCT FROM (NEW."score_percent" >= t."passing_percent") THEN
      RAISE EXCEPTION 'attempt result does not match the threshold' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "academy_completions_guard" BEFORE INSERT ON "academy_item_completions"
  FOR EACH ROW EXECUTE FUNCTION "academy_progress_guard"();
CREATE TRIGGER "academy_attempts_guard" BEFORE INSERT ON "academy_test_attempts"
  FOR EACH ROW EXECUTE FUNCTION "academy_progress_guard"();
CREATE TRIGGER "academy_completions_ro" BEFORE UPDATE OR DELETE ON "academy_item_completions"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();
CREATE TRIGGER "academy_attempts_ro" BEFORE UPDATE OR DELETE ON "academy_test_attempts"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();
CREATE TRIGGER "academy_answers_ro" BEFORE UPDATE OR DELETE ON "academy_attempt_answers"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();

ALTER TABLE "academy_test_attempts"
  ADD CONSTRAINT "academy_attempts_score_chk"
    CHECK ("total_count" > 0 AND "correct_count" BETWEEN 0 AND "total_count" AND "score_percent" BETWEEN 0 AND 100);

-- Сертификат выдаётся только за фактически завершённое назначение.
CREATE FUNCTION "academy_certificate_guard"() RETURNS trigger AS $$
DECLARE a record;
BEGIN
  SELECT "status", "cancelled_at", "course_id", "employee_id", "organization_id" INTO a
    FROM "academy_assignments" WHERE "id" = NEW."assignment_id";
  IF a."status" IS DISTINCT FROM 'COMPLETED' OR a."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'certificate can be issued only for a completed assignment' USING ERRCODE = 'check_violation';
  END IF;
  IF a."course_id" <> NEW."course_id" OR a."employee_id" <> NEW."employee_id"
     OR a."organization_id" <> NEW."organization_id" THEN
    RAISE EXCEPTION 'certificate does not match the assignment' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "academy_certificates_guard" BEFORE INSERT ON "academy_certificates"
  FOR EACH ROW EXECUTE FUNCTION "academy_certificate_guard"();
CREATE TRIGGER "academy_certificates_ro" BEFORE UPDATE OR DELETE ON "academy_certificates"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();
CREATE TRIGGER "academy_attestations_ro" BEFORE UPDATE OR DELETE ON "academy_attestations"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();

-- ---------------------------------------------------------------- Тайм-трекер
ALTER TABLE "time_entries"
  ADD CONSTRAINT "time_entries_interval_chk" CHECK ("ended_at" IS NULL OR "ended_at" > "started_at"),
  ADD CONSTRAINT "time_entries_status_chk" CHECK (("status" = 'OPEN') = ("ended_at" IS NULL)),
  ADD CONSTRAINT "time_entries_manual_reason_chk"
    CHECK ("source" <> 'MANAGER' OR length(btrim(COALESCE("created_reason", ''))) > 0),
  ADD CONSTRAINT "time_entries_no_overlap"
    EXCLUDE USING gist ("employee_id" WITH =, tstzrange("started_at", "ended_at", '[)') WITH &&);
CREATE UNIQUE INDEX "time_entries_one_open_uq" ON "time_entries" ("employee_id") WHERE "ended_at" IS NULL;

ALTER TABLE "time_entry_corrections"
  ADD CONSTRAINT "time_corrections_reason_chk" CHECK (length(btrim("reason")) > 0),
  ADD CONSTRAINT "time_corrections_interval_chk" CHECK ("new_ended_at" IS NULL OR "new_ended_at" > "new_started_at");

-- Рабочая дата — по часовому поясу филиала (единственный источник правды).
CREATE FUNCTION "time_entry_work_date"(ts timestamptz, b_id uuid) RETURNS date AS $$
  SELECT (ts AT TIME ZONE COALESCE((SELECT "time_zone" FROM "branches" WHERE "id" = b_id), 'Asia/Almaty'))::date;
$$ LANGUAGE sql STABLE;

CREATE FUNCTION "time_entry_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'time entry cannot be deleted (use a correction)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."work_date" := "time_entry_work_date"(NEW."started_at", NEW."branch_id");
    RETURN NEW;
  END IF;
  IF NEW."organization_id" <> OLD."organization_id" OR NEW."branch_id" <> OLD."branch_id"
     OR NEW."employee_id" <> OLD."employee_id" OR NEW."source" <> OLD."source"
     OR NEW."created_by_id" <> OLD."created_by_id" THEN
    RAISE EXCEPTION 'time entry identity is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."started_at" <> OLD."started_at" OR NEW."ended_at" IS DISTINCT FROM OLD."ended_at" THEN
    -- Закрытие открытой записи (отметка «уход») допустимо без исправления; любое иное изменение времени — только через corrections.
    IF NOT (OLD."ended_at" IS NULL AND NEW."ended_at" IS NOT NULL AND NEW."started_at" = OLD."started_at" AND NEW."status" = 'CLOSED')
       AND COALESCE(current_setting('izumrud.time_correction', true), '') <> '1' THEN
      RAISE EXCEPTION 'time entry can be changed only through a correction' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "time_entries_guard" BEFORE INSERT OR UPDATE OR DELETE ON "time_entries"
  FOR EACH ROW EXECUTE FUNCTION "time_entry_guard"();

-- Исправление: проверяет прежние значения и порядковый номер, затем применяет значения к записи (единственный путь).
CREATE FUNCTION "time_correction_apply"() RETURNS trigger AS $$
DECLARE e record; last_seq int;
BEGIN
  SELECT * INTO e FROM "time_entries" WHERE "id" = NEW."entry_id" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'time entry not found' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW."prev_started_at" <> e."started_at" OR NEW."prev_ended_at" IS DISTINCT FROM e."ended_at" THEN
    RAISE EXCEPTION 'correction does not match the current entry values' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(max("seq"), 0) INTO last_seq FROM "time_entry_corrections" WHERE "entry_id" = NEW."entry_id";
  IF NEW."seq" <> last_seq + 1 THEN
    RAISE EXCEPTION 'correction sequence mismatch' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('izumrud.time_correction', '1', true);
  UPDATE "time_entries" SET
    "started_at" = NEW."new_started_at",
    "ended_at" = NEW."new_ended_at",
    "status" = CASE WHEN NEW."new_ended_at" IS NULL THEN 'OPEN'::"time_entry_status" ELSE 'CORRECTED'::"time_entry_status" END,
    "work_date" = "time_entry_work_date"(NEW."new_started_at", e."branch_id"),
    "updated_at" = CURRENT_TIMESTAMP
  WHERE "id" = NEW."entry_id";
  PERFORM set_config('izumrud.time_correction', '', true);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "time_corrections_apply" BEFORE INSERT ON "time_entry_corrections"
  FOR EACH ROW EXECUTE FUNCTION "time_correction_apply"();
CREATE TRIGGER "time_corrections_ro" BEFORE UPDATE OR DELETE ON "time_entry_corrections"
  FOR EACH ROW EXECUTE FUNCTION "knowledge_append_only"();
