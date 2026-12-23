-- CreateEnum
CREATE TYPE "franchise_legal_form" AS ENUM ('TOO', 'IP');

-- CreateEnum
CREATE TYPE "franchise_status" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "franchise_registration_status" AS ENUM ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "royalty_model" AS ENUM ('NONE', 'FIXED', 'PERCENT_OF_PAID_MAIN_REVENUE', 'FIXED_PLUS_PERCENT');

-- CreateTable
CREATE TABLE "franchise_registrations" (
    "id" UUID NOT NULL,
    "status" "franchise_registration_status" NOT NULL DEFAULT 'DRAFT',
    "organization_id" UUID,
    "legal_form" "franchise_legal_form",
    "legal_name" VARCHAR(255),
    "bin" CHAR(12),
    "city" VARCHAR(120),
    "address" VARCHAR(500),
    "phone" VARCHAR(20),
    "head" JSONB,
    "contacts" JSONB NOT NULL DEFAULT '[]',
    "branches" JSONB NOT NULL DEFAULT '[]',
    "bank" JSONB,
    "licenses" JSONB NOT NULL DEFAULT '[]',
    "package_version_id" UUID,
    "contract_number" VARCHAR(100),
    "contract_date" DATE,
    "created_by_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by_id" UUID,
    "review_started_at" TIMESTAMPTZ(3),
    "review_started_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_registration_documents" (
    "id" UUID NOT NULL,
    "registration_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_registration_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_profiles" (
    "organization_id" UUID NOT NULL,
    "registration_id" UUID,
    "legal_form" "franchise_legal_form" NOT NULL,
    "legal_name" VARCHAR(255) NOT NULL,
    "bin" CHAR(12) NOT NULL,
    "city" VARCHAR(120),
    "address" VARCHAR(500),
    "phone" VARCHAR(20),
    "contract_number" VARCHAR(100),
    "contract_date" DATE,
    "territory" TEXT,
    "exclusive_zone" BOOLEAN NOT NULL DEFAULT false,
    "responsible_admin_user_id" UUID,
    "logo_file_id" UUID,
    "bank_details" JSONB,
    "license_info" JSONB,
    "status" "franchise_status" NOT NULL DEFAULT 'ACTIVE',
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_profiles_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "franchise_status_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "from_status" "franchise_status",
    "to_status" "franchise_status" NOT NULL,
    "reason" TEXT,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_packages" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_package_versions" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "features" TEXT[],
    "royalty_model" "royalty_model" NOT NULL DEFAULT 'NONE',
    "fixed_amount" DECIMAL(14,2),
    "percent" DECIMAL(7,4),
    "royalty_start_date" DATE,
    "payment_term_days" INTEGER,
    "comment" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_package_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_package_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "package_version_id" UUID NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_package_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "franchise_registrations_organization_id_key" ON "franchise_registrations"("organization_id");

-- CreateIndex
CREATE INDEX "franchise_registrations_status_created_at_idx" ON "franchise_registrations"("status", "created_at");

-- CreateIndex
CREATE INDEX "franchise_registrations_bin_idx" ON "franchise_registrations"("bin");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_registration_documents_storage_key_key" ON "franchise_registration_documents"("storage_key");

-- CreateIndex
CREATE INDEX "franchise_registration_documents_registration_id_idx" ON "franchise_registration_documents"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_profiles_registration_id_key" ON "franchise_profiles"("registration_id");

-- CreateIndex
CREATE INDEX "franchise_profiles_status_idx" ON "franchise_profiles"("status");

-- CreateIndex
CREATE INDEX "franchise_status_history_organization_id_changed_at_idx" ON "franchise_status_history"("organization_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_packages_code_key" ON "franchise_packages"("code");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_package_versions_package_id_version_key" ON "franchise_package_versions"("package_id", "version");

-- CreateIndex
CREATE INDEX "franchise_package_assignments_organization_id_valid_from_idx" ON "franchise_package_assignments"("organization_id", "valid_from");

-- CreateIndex
CREATE INDEX "franchise_package_assignments_package_version_id_idx" ON "franchise_package_assignments"("package_version_id");

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_package_version_id_fkey" FOREIGN KEY ("package_version_id") REFERENCES "franchise_package_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_review_started_by_id_fkey" FOREIGN KEY ("review_started_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registrations" ADD CONSTRAINT "franchise_registrations_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registration_documents" ADD CONSTRAINT "franchise_registration_documents_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "franchise_registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_registration_documents" ADD CONSTRAINT "franchise_registration_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_profiles" ADD CONSTRAINT "franchise_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_profiles" ADD CONSTRAINT "franchise_profiles_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "franchise_registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_profiles" ADD CONSTRAINT "franchise_profiles_responsible_admin_user_id_fkey" FOREIGN KEY ("responsible_admin_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_profiles" ADD CONSTRAINT "franchise_profiles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_profiles" ADD CONSTRAINT "franchise_profiles_logo_file_id_fkey" FOREIGN KEY ("logo_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_status_history" ADD CONSTRAINT "franchise_status_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_status_history" ADD CONSTRAINT "franchise_status_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_packages" ADD CONSTRAINT "franchise_packages_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_versions" ADD CONSTRAINT "franchise_package_versions_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "franchise_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_versions" ADD CONSTRAINT "franchise_package_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_assignments" ADD CONSTRAINT "franchise_package_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_assignments" ADD CONSTRAINT "franchise_package_assignments_package_version_id_fkey" FOREIGN KEY ("package_version_id") REFERENCES "franchise_package_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_assignments" ADD CONSTRAINT "franchise_package_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------
-- Ручные ограничения (этап 7, пакет F; ТЗ 2.5.9, ADR-061, ADR-065). Миграция аддитивная.
-- ---------------------------------------------------------------------------------------------

-- Заявка: формат БИН, структуры jsonb, согласованность статуса с датами/организацией.
ALTER TABLE "franchise_registrations"
  ADD CONSTRAINT "franchise_registrations_bin_format_check" CHECK ("bin" IS NULL OR "bin" ~ '^[0-9]{12}$'),
  ADD CONSTRAINT "franchise_registrations_json_shape_check" CHECK (
    jsonb_typeof("contacts") = 'array' AND jsonb_typeof("branches") = 'array' AND jsonb_typeof("licenses") = 'array'
  ),
  ADD CONSTRAINT "franchise_registrations_approved_org_check" CHECK (("status" = 'APPROVED') = ("organization_id" IS NOT NULL)),
  ADD CONSTRAINT "franchise_registrations_submitted_check" CHECK ("status" = 'DRAFT' OR "submitted_at" IS NOT NULL),
  ADD CONSTRAINT "franchise_registrations_decision_check" CHECK (
    ("status" NOT IN ('APPROVED', 'REJECTED') OR ("decided_at" IS NOT NULL AND "decided_by_id" IS NOT NULL))
    AND ("status" <> 'REJECTED' OR length(btrim(coalesce("decision_comment", ''))) > 0)
  );

ALTER TABLE "franchise_registration_documents"
  ADD CONSTRAINT "franchise_registration_documents_size_check" CHECK ("size_bytes" > 0);

-- Карточка: БИН 12 цифр; уникален среди не архивных франчайзи (дубли юрлица, Q-FR-08).
ALTER TABLE "franchise_profiles"
  ADD CONSTRAINT "franchise_profiles_bin_format_check" CHECK ("bin" ~ '^[0-9]{12}$');
CREATE UNIQUE INDEX "franchise_profiles_bin_active_key" ON "franchise_profiles" ("bin") WHERE "status" <> 'ARCHIVED';

-- Профиль и назначение пакета возможны только для организации типа FRANCHISE.
CREATE FUNCTION "franchise_assert_franchise_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = NEW."organization_id" AND "type" = 'FRANCHISE') THEN
    RAISE EXCEPTION 'organization % is not a FRANCHISE organization', NEW."organization_id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "franchise_profiles_org_type" BEFORE INSERT ON "franchise_profiles"
  FOR EACH ROW EXECUTE FUNCTION "franchise_assert_franchise_org"();
CREATE TRIGGER "franchise_package_assignments_org_type" BEFORE INSERT ON "franchise_package_assignments"
  FOR EACH ROW EXECUTE FUNCTION "franchise_assert_franchise_org"();

-- История статусов — только добавление.
CREATE FUNCTION "franchise_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "franchise_status_history_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_status_history"
  FOR EACH ROW EXECUTE FUNCTION "franchise_append_only"();

-- Версия пакета: корректность модели роялти; ставок по умолчанию нет; версия неизменяема (ADR-022-подход).
ALTER TABLE "franchise_package_versions"
  ADD CONSTRAINT "franchise_package_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "franchise_package_versions_term_check" CHECK ("payment_term_days" IS NULL OR "payment_term_days" BETWEEN 0 AND 365),
  ADD CONSTRAINT "franchise_package_versions_royalty_check" CHECK (
    ("royalty_model" = 'NONE' AND "fixed_amount" IS NULL AND "percent" IS NULL)
    OR ("royalty_model" = 'FIXED' AND "fixed_amount" > 0 AND "percent" IS NULL)
    OR ("royalty_model" = 'PERCENT_OF_PAID_MAIN_REVENUE' AND "percent" > 0 AND "percent" <= 100 AND "fixed_amount" IS NULL)
    OR ("royalty_model" = 'FIXED_PLUS_PERCENT' AND "fixed_amount" > 0 AND "percent" > 0 AND "percent" <= 100)
  );
CREATE TRIGGER "franchise_package_versions_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_package_versions"
  FOR EACH ROW EXECUTE FUNCTION "franchise_append_only"();

-- Назначение: одно действующее на организацию; закрытие (valid_to) — единственное допустимое изменение.
ALTER TABLE "franchise_package_assignments"
  ADD CONSTRAINT "franchise_package_assignments_period_check" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");
CREATE UNIQUE INDEX "franchise_package_assignments_one_open_key"
  ON "franchise_package_assignments" ("organization_id") WHERE "valid_to" IS NULL;

CREATE FUNCTION "franchise_assignments_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'franchise_package_assignments history cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."valid_to" IS NOT NULL
     OR NEW."organization_id" <> OLD."organization_id"
     OR NEW."package_version_id" <> OLD."package_version_id"
     OR NEW."valid_from" <> OLD."valid_from"
     OR NEW."reason" IS DISTINCT FROM OLD."reason"
     OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id" THEN
    RAISE EXCEPTION 'franchise_package_assignments: only closing (valid_to) of an open assignment is allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_package_assignments_guard" BEFORE UPDATE OR DELETE ON "franchise_package_assignments"
  FOR EACH ROW EXECUTE FUNCTION "franchise_assignments_guard"();
