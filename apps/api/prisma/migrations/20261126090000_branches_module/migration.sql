-- CreateEnum
CREATE TYPE "branch_profile_status" AS ENUM ('DRAFT', 'COMPLETED');

-- CreateEnum
CREATE TYPE "area_target" AS ENUM ('BRANCH_TOTAL', 'HALL');

-- CreateEnum
CREATE TYPE "area_change_kind" AS ENUM ('INITIAL', 'ACTUAL_CHANGE', 'CORRECTION');

-- CreateEnum
CREATE TYPE "equipment_kind" AS ENUM ('UNIT', 'BATCH');

-- CreateEnum
CREATE TYPE "equipment_condition" AS ENUM ('NEW', 'GOOD', 'SATISFACTORY', 'NEEDS_REPAIR', 'UNUSABLE');

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "administrator_id" UUID,
ADD COLUMN     "comment" TEXT,
ADD COLUMN     "contact_person" VARCHAR(255),
ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "email" VARCHAR(255),
ADD COLUMN     "latitude" DECIMAL(9,6),
ADD COLUMN     "longitude" DECIMAL(9,6),
ADD COLUMN     "phone" VARCHAR(20),
ADD COLUMN     "updated_by_id" UUID,
ADD COLUMN     "working_hours" JSONB;

-- AlterTable
ALTER TABLE "halls" ADD COLUMN     "area_sqm" DECIMAL(9,2),
ADD COLUMN     "availability" JSONB,
ADD COLUMN     "comment" TEXT,
ADD COLUMN     "purpose" VARCHAR(255),
ADD COLUMN     "used_from" DATE,
ADD COLUMN     "used_to" DATE;

-- CreateTable
CREATE TABLE "branch_profiles" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "status" "branch_profile_status" NOT NULL DEFAULT 'DRAFT',
    "current_step" SMALLINT NOT NULL DEFAULT 1,
    "schema_version" SMALLINT NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL DEFAULT '{}',
    "total_area_sqm" DECIMAL(10,2),
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branch_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_area_changes" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "target" "area_target" NOT NULL,
    "hall_id" UUID,
    "kind" "area_change_kind" NOT NULL,
    "old_value" DECIMAL(10,2),
    "new_value" DECIMAL(10,2),
    "effective_from" DATE NOT NULL,
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_area_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_profile_photos" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "section" SMALLINT NOT NULL,
    "file_id" UUID NOT NULL,
    "caption" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "branch_profile_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "equipment_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "hall_id" UUID,
    "category_id" UUID NOT NULL,
    "kind" "equipment_kind" NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "inventory_number" VARCHAR(64),
    "quantity" INTEGER NOT NULL,
    "unit" VARCHAR(20) NOT NULL DEFAULT 'шт.',
    "condition" "equipment_condition" NOT NULL DEFAULT 'GOOD',
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "received_on" DATE,
    "comment" TEXT,
    "photo_file_id" UUID,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "equipment_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_movements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_item_id" UUID NOT NULL,
    "target_item_id" UUID NOT NULL,
    "from_branch_id" UUID NOT NULL,
    "to_branch_id" UUID NOT NULL,
    "from_hall_id" UUID,
    "to_hall_id" UUID,
    "quantity" INTEGER NOT NULL,
    "moved_on" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "comment" TEXT,
    "request_key" VARCHAR(64) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_profiles_branch_id_key" ON "branch_profiles"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_profiles_branch_id_organization_id_key" ON "branch_profiles"("branch_id", "organization_id");

-- CreateIndex
CREATE INDEX "branch_area_changes_branch_id_created_at_idx" ON "branch_area_changes"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "branch_profile_photos_file_id_key" ON "branch_profile_photos"("file_id");

-- CreateIndex
CREATE INDEX "branch_profile_photos_branch_id_section_idx" ON "branch_profile_photos"("branch_id", "section");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_categories_name_key" ON "equipment_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_items_photo_file_id_key" ON "equipment_items"("photo_file_id");

-- CreateIndex
CREATE INDEX "equipment_items_branch_id_status_idx" ON "equipment_items"("branch_id", "status");

-- CreateIndex
CREATE INDEX "equipment_items_organization_id_inventory_number_idx" ON "equipment_items"("organization_id", "inventory_number");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_movements_request_key_key" ON "equipment_movements"("request_key");

-- CreateIndex
CREATE INDEX "equipment_movements_source_item_id_created_at_idx" ON "equipment_movements"("source_item_id", "created_at");

-- CreateIndex
CREATE INDEX "equipment_movements_target_item_id_created_at_idx" ON "equipment_movements"("target_item_id", "created_at");

-- CreateIndex
CREATE INDEX "equipment_movements_from_branch_id_created_at_idx" ON "equipment_movements"("from_branch_id", "created_at");

-- CreateIndex
CREATE INDEX "equipment_movements_to_branch_id_created_at_idx" ON "equipment_movements"("to_branch_id", "created_at");

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_administrator_id_fkey" FOREIGN KEY ("administrator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_area_changes" ADD CONSTRAINT "branch_area_changes_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_area_changes" ADD CONSTRAINT "branch_area_changes_hall_id_fkey" FOREIGN KEY ("hall_id") REFERENCES "halls"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_area_changes" ADD CONSTRAINT "branch_area_changes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profile_photos" ADD CONSTRAINT "branch_profile_photos_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profile_photos" ADD CONSTRAINT "branch_profile_photos_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_profile_photos" ADD CONSTRAINT "branch_profile_photos_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_hall_id_fkey" FOREIGN KEY ("hall_id") REFERENCES "halls"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "equipment_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_source_item_id_fkey" FOREIGN KEY ("source_item_id") REFERENCES "equipment_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_target_item_id_fkey" FOREIGN KEY ("target_item_id") REFERENCES "equipment_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_from_branch_id_fkey" FOREIGN KEY ("from_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_to_branch_id_fkey" FOREIGN KEY ("to_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===========================================================================
-- Ручные ограничения модуля «Филиалы». Существующие филиалы и залы не меняются:
-- все новые поля необязательные, тип филиала берётся из организации.
-- ===========================================================================
ALTER TABLE "branches" ADD CONSTRAINT "branches_coordinates_check" CHECK (
  ("latitude" IS NULL) = ("longitude" IS NULL) AND
  ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
);
ALTER TABLE "halls" ADD CONSTRAINT "halls_area_check" CHECK ("area_sqm" IS NULL OR "area_sqm" > 0);
ALTER TABLE "halls" ADD CONSTRAINT "halls_usage_period_check"
  CHECK ("used_to" IS NULL OR "used_from" IS NULL OR "used_to" >= "used_from");
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_area_check"
  CHECK ("total_area_sqm" IS NULL OR "total_area_sqm" > 0);
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_step_check" CHECK ("current_step" BETWEEN 1 AND 6);
ALTER TABLE "branch_profiles" ADD CONSTRAINT "branch_profiles_completed_check"
  CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL));
ALTER TABLE "branch_area_changes" ADD CONSTRAINT "branch_area_changes_target_check"
  CHECK (("target" = 'HALL') = ("hall_id" IS NOT NULL));
ALTER TABLE "branch_area_changes" ADD CONSTRAINT "branch_area_changes_values_check"
  CHECK (("new_value" IS NULL OR "new_value" > 0) AND ("old_value" IS NULL OR "old_value" > 0));
ALTER TABLE "branch_profile_photos" ADD CONSTRAINT "branch_profile_photos_section_check"
  CHECK ("section" BETWEEN 1 AND 6);

-- Оснащение: остаток не отрицательный; единица — ровно одна и с инвентарным номером.
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_quantity_check" CHECK (
  "quantity" >= 0 AND ("kind" = 'BATCH' OR ("quantity" = 1 AND "inventory_number" IS NOT NULL))
);
CREATE UNIQUE INDEX "equipment_items_unit_number_uniq"
  ON "equipment_items" ("organization_id", lower("inventory_number")) WHERE "kind" = 'UNIT';
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "equipment_movements" ADD CONSTRAINT "equipment_movements_place_check" CHECK (
  "from_branch_id" <> "to_branch_id" OR "from_hall_id" IS DISTINCT FROM "to_hall_id"
);

-- История неизменяема; физическое удаление позиций, фото и анкет запрещено.
CREATE TRIGGER "branch_area_changes_no_update_delete" BEFORE UPDATE OR DELETE ON "branch_area_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "equipment_movements_no_update_delete" BEFORE UPDATE OR DELETE ON "equipment_movements"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "equipment_items_no_delete" BEFORE DELETE ON "equipment_items"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "branch_profiles_no_delete" BEFORE DELETE ON "branch_profiles"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "branch_profile_photos_no_delete" BEFORE DELETE ON "branch_profile_photos"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "halls_no_delete" BEFORE DELETE ON "halls"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "branches_no_delete" BEFORE DELETE ON "branches"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
