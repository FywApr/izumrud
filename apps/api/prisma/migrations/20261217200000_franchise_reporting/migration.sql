-- CreateEnum
CREATE TYPE "franchise_report_periodicity" AS ENUM ('MONTHLY', 'QUARTERLY', 'ONE_TIME');

-- CreateEnum
CREATE TYPE "franchise_report_status" AS ENUM ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'NEEDS_REVISION', 'ACCEPTED');

-- AlterTable
ALTER TABLE "franchise_profiles" ADD COLUMN     "working_hours" VARCHAR(255);

-- CreateTable
CREATE TABLE "franchise_report_types" (
    "id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "periodicity" "franchise_report_periodicity" NOT NULL,
    "due_day" SMALLINT,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "min_files" SMALLINT NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_report_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_reports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "responsible_user_id" UUID,
    "status" "franchise_report_status" NOT NULL DEFAULT 'DRAFT',
    "mandatory" BOOLEAN NOT NULL,
    "min_files" SMALLINT NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "deadline_set_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "review_due_at" TIMESTAMPTZ(3),
    "hq_escalation_due_at" TIMESTAMPTZ(3),
    "review_started_at" TIMESTAMPTZ(3),
    "reviewer_user_id" UUID,
    "returned_at" TIMESTAMPTZ(3),
    "accepted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_report_files" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_report_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_report_events" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "from_status" "franchise_report_status",
    "to_status" "franchise_report_status",
    "comment" TEXT,
    "due_at" TIMESTAMPTZ(3),
    "data" JSONB,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_report_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_report_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "default_monthly_due_day" SMALLINT NOT NULL DEFAULT 5,
    "revision_working_days" SMALLINT NOT NULL DEFAULT 2,
    "hq_answer_working_days" SMALLINT NOT NULL DEFAULT 2,
    "hq_escalation_working_days" SMALLINT NOT NULL DEFAULT 1,
    "reminder_days_before" INTEGER[] DEFAULT ARRAY[3, 1]::INTEGER[],
    "hq_default_responsible_user_id" UUID,
    "hq_escalation_user_id" UUID,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_report_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_restriction_overrides" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "valid_until" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,
    "revoke_reason" TEXT,

    CONSTRAINT "franchise_restriction_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_restriction_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "report_id" UUID,
    "override_id" UUID,
    "reason" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_restriction_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "franchise_report_types_name_key" ON "franchise_report_types"("name");

-- CreateIndex
CREATE INDEX "franchise_reports_status_due_at_idx" ON "franchise_reports"("status", "due_at");

-- CreateIndex
CREATE INDEX "franchise_reports_organization_id_status_idx" ON "franchise_reports"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_reports_organization_id_type_id_period_start_key" ON "franchise_reports"("organization_id", "type_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_report_files_file_id_key" ON "franchise_report_files"("file_id");

-- CreateIndex
CREATE INDEX "franchise_report_files_report_id_idx" ON "franchise_report_files"("report_id");

-- CreateIndex
CREATE INDEX "franchise_report_events_report_id_created_at_idx" ON "franchise_report_events"("report_id", "created_at");

-- CreateIndex
CREATE INDEX "franchise_restriction_overrides_organization_id_valid_until_idx" ON "franchise_restriction_overrides"("organization_id", "valid_until");

-- CreateIndex
CREATE INDEX "franchise_restriction_events_organization_id_created_at_idx" ON "franchise_restriction_events"("organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "franchise_reports" ADD CONSTRAINT "franchise_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_reports" ADD CONSTRAINT "franchise_reports_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "franchise_report_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_reports" ADD CONSTRAINT "franchise_reports_responsible_user_id_fkey" FOREIGN KEY ("responsible_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_reports" ADD CONSTRAINT "franchise_reports_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_files" ADD CONSTRAINT "franchise_report_files_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "franchise_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_files" ADD CONSTRAINT "franchise_report_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_files" ADD CONSTRAINT "franchise_report_files_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_events" ADD CONSTRAINT "franchise_report_events_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "franchise_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_events" ADD CONSTRAINT "franchise_report_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_settings" ADD CONSTRAINT "franchise_report_settings_hq_default_responsible_user_id_fkey" FOREIGN KEY ("hq_default_responsible_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_report_settings" ADD CONSTRAINT "franchise_report_settings_hq_escalation_user_id_fkey" FOREIGN KEY ("hq_escalation_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_restriction_overrides" ADD CONSTRAINT "franchise_restriction_overrides_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_restriction_overrides" ADD CONSTRAINT "franchise_restriction_overrides_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_restriction_overrides" ADD CONSTRAINT "franchise_restriction_overrides_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_restriction_events" ADD CONSTRAINT "franchise_restriction_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_restriction_events" ADD CONSTRAINT "franchise_restriction_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- Ограничения целостности (ручные, ТЗ 2.5.12, 2.5.18; ADR-068). Миграция аддитивная.
-- ===========================================================================

ALTER TABLE "franchise_report_types"
  ADD CONSTRAINT "franchise_report_types_due_day_chk" CHECK (
    ("periodicity" = 'ONE_TIME' AND "due_day" IS NULL)
    OR ("periodicity" <> 'ONE_TIME' AND "due_day" BETWEEN 1 AND 28)
  ),
  ADD CONSTRAINT "franchise_report_types_min_files_chk" CHECK ("min_files" BETWEEN 0 AND 30);

ALTER TABLE "franchise_reports"
  ADD CONSTRAINT "franchise_reports_period_chk" CHECK ("period_end" >= "period_start"),
  ADD CONSTRAINT "franchise_reports_submitted_chk" CHECK (
    "status" = 'DRAFT' OR "status" = 'NEEDS_REVISION' OR "submitted_at" IS NOT NULL
  ),
  ADD CONSTRAINT "franchise_reports_accepted_chk" CHECK (("status" = 'ACCEPTED') = ("accepted_at" IS NOT NULL));

ALTER TABLE "franchise_report_settings"
  ADD CONSTRAINT "franchise_report_settings_singleton_chk" CHECK ("id" = 1),
  ADD CONSTRAINT "franchise_report_settings_ranges_chk" CHECK (
    "default_monthly_due_day" BETWEEN 1 AND 28
    AND "revision_working_days" BETWEEN 1 AND 30
    AND "hq_answer_working_days" BETWEEN 1 AND 30
    AND "hq_escalation_working_days" BETWEEN 1 AND 30
  );

ALTER TABLE "franchise_restriction_overrides"
  ADD CONSTRAINT "franchise_restriction_overrides_reason_chk" CHECK (length(btrim("reason")) > 0),
  ADD CONSTRAINT "franchise_restriction_overrides_until_chk" CHECK ("valid_until" > "created_at"),
  ADD CONSTRAINT "franchise_restriction_overrides_revoke_chk" CHECK (
    "revoked_at" IS NOT NULL OR ("revoked_by_id" IS NULL AND "revoke_reason" IS NULL)
  );

-- История отчёта и журнал ограничения — только добавление.
CREATE FUNCTION "franchise_reporting_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_report_events_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_report_events"
  FOR EACH ROW EXECUTE FUNCTION "franchise_reporting_append_only"();
CREATE TRIGGER "franchise_restriction_events_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_restriction_events"
  FOR EACH ROW EXECUTE FUNCTION "franchise_reporting_append_only"();

-- Ручное снятие: единственное допустимое изменение — отзыв (revoked_*); удаление запрещено.
CREATE FUNCTION "franchise_override_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'franchise_restriction_overrides rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."revoked_at" IS NOT NULL
     OR NEW."organization_id" <> OLD."organization_id" OR NEW."reason" <> OLD."reason"
     OR NEW."valid_until" <> OLD."valid_until" OR NEW."created_at" <> OLD."created_at"
     OR NEW."created_by_id" IS DISTINCT FROM OLD."created_by_id" THEN
    RAISE EXCEPTION 'only revocation of an active override is allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_restriction_overrides_guard" BEFORE UPDATE OR DELETE ON "franchise_restriction_overrides"
  FOR EACH ROW EXECUTE FUNCTION "franchise_override_guard"();

-- Отчёт — только у организации типа FRANCHISE (функция из миграции роялти); файл отчёта — той же организации.
CREATE TRIGGER "franchise_reports_org_type" BEFORE INSERT ON "franchise_reports"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

CREATE FUNCTION "franchise_report_file_same_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "franchise_reports" r JOIN "files" f ON f."organization_id" = r."organization_id"
    WHERE r."id" = NEW."report_id" AND f."id" = NEW."file_id"
  ) THEN
    RAISE EXCEPTION 'report file belongs to another organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_report_files_same_org" BEFORE INSERT ON "franchise_report_files"
  FOR EACH ROW EXECUTE FUNCTION "franchise_report_file_same_org"();

-- Начальная строка настроек (значения по умолчанию из ТЗ 2.5.18); повторное применение безопасно.
INSERT INTO "franchise_report_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
