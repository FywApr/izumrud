-- Доработки 17.12.2026, пакет 4 (С1): основание скидки в профиле ребёнка. Только новая таблица;
-- существующие данные не меняются, основания из прежних абонементов не создаются.
CREATE TABLE "child_discount_bases" (
    "id" UUID NOT NULL,
    "root_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "child_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "discount_type" "discount_type" NOT NULL,
    "percent" DECIMAL(5,2),
    "valid_from" DATE NOT NULL,
    "valid_until" DATE,
    "document_id" UUID,
    "reason" TEXT,
    "comment" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "change_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_discount_bases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "child_discount_bases_root_id_version_key" ON "child_discount_bases"("root_id", "version");
CREATE INDEX "child_discount_bases_child_id_root_id_version_idx" ON "child_discount_bases"("child_id", "root_id", "version");
CREATE INDEX "child_discount_bases_discount_type_valid_until_idx" ON "child_discount_bases"("discount_type", "valid_until");

ALTER TABLE "child_discount_bases"
  ADD CONSTRAINT "child_discount_bases_child_id_organization_id_fkey"
  FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_discount_bases"
  ADD CONSTRAINT "child_discount_bases_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "child_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "child_discount_bases"
  ADD CONSTRAINT "child_discount_bases_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ставки не утверждены (Q-E3): процент вводится вручную, но не вне диапазона; профиль — не «NONE»/разовые виды.
ALTER TABLE "child_discount_bases"
  ADD CONSTRAINT "child_discount_bases_percent_chk" CHECK ("percent" IS NULL OR ("percent" > 0 AND "percent" <= 100)),
  ADD CONSTRAINT "child_discount_bases_type_chk" CHECK ("discount_type" IN ('LARGE_FAMILY', 'OTHER', 'SPECIAL')),
  ADD CONSTRAINT "child_discount_bases_period_chk" CHECK ("valid_until" IS NULL OR "valid_until" >= "valid_from"),
  ADD CONSTRAINT "child_discount_bases_version_chk" CHECK ("version" >= 1);

-- Версии неизменяемы: изменение и архивирование основания — новая версия (append-only).
CREATE OR REPLACE FUNCTION child_discount_bases_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'child_discount_bases неизменяема: создайте новую версию основания';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "child_discount_bases_immutable_trg" BEFORE UPDATE OR DELETE ON "child_discount_bases"
  FOR EACH ROW EXECUTE FUNCTION child_discount_bases_immutable();
