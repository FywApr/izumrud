-- Закрытие пробелов модуля «Франчайзинг» (docs/franchise-completion-audit.md). Только аддитивные изменения.

-- B2: руководитель и контакты карточки франчайзи (заявка остаётся неизменяемой записью).
ALTER TABLE "franchise_profiles" ADD COLUMN "head" JSONB;
ALTER TABLE "franchise_profiles" ADD COLUMN "contacts" JSONB NOT NULL DEFAULT '[]';
-- Для уже подтверждённых заявок данные копируются из заявки (только чтение заявки).
UPDATE "franchise_profiles" p
   SET "head" = r."head", "contacts" = COALESCE(r."contacts", '[]'::jsonb)
  FROM "franchise_registrations" r
 WHERE r."id" = p."registration_id";

-- B3: документы организации после подтверждения.
ALTER TYPE "franchise_attachment_owner" ADD VALUE IF NOT EXISTS 'PROFILE_DOCUMENT';

-- B4: шаблон акта передачи.
ALTER TYPE "document_template_type" ADD VALUE IF NOT EXISTS 'FRANCHISE_TRANSFER_ACT';
ALTER TABLE "franchise_transfer_acts" ADD COLUMN "template_version_id" UUID;
ALTER TABLE "franchise_transfer_acts"
  ADD CONSTRAINT "franchise_transfer_acts_template_version_id_fkey"
  FOREIGN KEY ("template_version_id") REFERENCES "document_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "franchise_transfer_acts_template_version_id_idx" ON "franchise_transfer_acts"("template_version_id");

-- B5: сетевые настройки обязательности этапов пути запуска (нет строки = обязательный).
CREATE TABLE "franchise_launch_stage_defaults" (
    "code" "franchise_launch_stage_code" NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "franchise_launch_stage_defaults_pkey" PRIMARY KEY ("code"),
    CONSTRAINT "franchise_launch_stage_defaults_launch_mandatory_chk" CHECK ("code" <> 'LAUNCH' OR "mandatory")
);
ALTER TABLE "franchise_launch_stage_defaults"
  ADD CONSTRAINT "franchise_launch_stage_defaults_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- B8: срок и аудитор назначения проверки.
ALTER TABLE "checklist_assignments" ADD COLUMN "due_on" DATE;
ALTER TABLE "checklist_assignments" ADD COLUMN "auditor_user_id" UUID;
ALTER TABLE "checklist_assignments"
  ADD CONSTRAINT "checklist_assignments_auditor_user_id_fkey"
  FOREIGN KEY ("auditor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "checklist_assignments_due_on_idx" ON "checklist_assignments"("due_on");

-- B9: методики аудит-рейтинга (append-only; утверждение — единственное допустимое изменение).
CREATE TABLE "audit_rating_methodologies" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "formula" VARCHAR(40) NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "thresholds" JSONB NOT NULL DEFAULT '[]',
    "comment" TEXT,
    "is_approved" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    CONSTRAINT "audit_rating_methodologies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "audit_rating_methodologies_approval_chk"
      CHECK (NOT "is_approved" OR ("approved_by_id" IS NOT NULL AND "approved_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "audit_rating_methodologies_version_key" ON "audit_rating_methodologies"("version");
ALTER TABLE "audit_rating_methodologies"
  ADD CONSTRAINT "audit_rating_methodologies_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_rating_methodologies"
  ADD CONSTRAINT "audit_rating_methodologies_approved_by_id_fkey"
  FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION audit_rating_methodologies_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit_rating_methodologies: удаление запрещено (append-only)';
  END IF;
  IF OLD.is_approved OR NOT NEW.is_approved
     OR NEW.id IS DISTINCT FROM OLD.id OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.name IS DISTINCT FROM OLD.name OR NEW.formula IS DISTINCT FROM OLD.formula
     OR NEW.params IS DISTINCT FROM OLD.params OR NEW.thresholds IS DISTINCT FROM OLD.thresholds
     OR NEW.comment IS DISTINCT FROM OLD.comment
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'audit_rating_methodologies: допустимо только утверждение (is_approved false -> true)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "audit_rating_methodologies_guard" BEFORE UPDATE OR DELETE ON "audit_rating_methodologies"
  FOR EACH ROW EXECUTE FUNCTION audit_rating_methodologies_guard();
