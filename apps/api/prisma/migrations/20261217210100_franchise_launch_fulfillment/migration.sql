-- CreateEnum
CREATE TYPE "franchise_launch_stage_code" AS ENUM ('CONTRACT_PACKAGE', 'DOCUMENTS', 'PREMISES', 'TRAINING', 'PACKAGE_SUPPLY', 'READINESS_CHECK', 'LAUNCH');

-- CreateEnum
CREATE TYPE "franchise_launch_stage_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'IN_REVIEW', 'AGREED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "franchise_item_kind" AS ENUM ('MATERIAL', 'EQUIPMENT', 'SERVICE', 'DIGITAL_ACCESS');

-- Номер акта передачи (ТЗ 2.5.17)
CREATE SEQUENCE "franchise_act_number_seq";

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "launch_stage_id" UUID,
ALTER COLUMN "branch_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "franchise_launch_stages" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" "franchise_launch_stage_code" NOT NULL,
    "position" SMALLINT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "responsible_user_id" UUID,
    "planned_date" DATE,
    "status" "franchise_launch_stage_status" NOT NULL DEFAULT 'NOT_STARTED',
    "started_at" TIMESTAMPTZ(3),
    "review_requested_at" TIMESTAMPTZ(3),
    "agreed_at" TIMESTAMPTZ(3),
    "agreed_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_launch_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_launch_stage_events" (
    "id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "from_status" "franchise_launch_stage_status",
    "to_status" "franchise_launch_stage_status",
    "comment" TEXT,
    "data" JSONB,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_launch_stage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_launch_stage_files" (
    "id" UUID NOT NULL,
    "stage_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_launch_stage_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_package_items" (
    "id" UUID NOT NULL,
    "package_version_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "kind" "franchise_item_kind" NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "unit" VARCHAR(40) NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "due_offset_days" INTEGER,
    "responsible" VARCHAR(255),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_package_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_entitlement_changes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "delta" DECIMAL(12,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "file_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_entitlement_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "delivered_on" DATE NOT NULL,
    "sender_name" VARCHAR(255) NOT NULL,
    "recipient_name" VARCHAR(255) NOT NULL,
    "basis" TEXT NOT NULL,
    "request_key" VARCHAR(100),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_delivery_confirmations" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "confirmed_by_id" UUID,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_delivery_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_delivery_voids" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "voided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_delivery_voids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_transfer_acts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('PA-'::text || lpad((nextval('franchise_act_number_seq'::regclass))::text, 6, '0'::text)),
    "file_id" UUID NOT NULL,
    "generated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_transfer_acts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_transfer_act_deliveries" (
    "act_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,

    CONSTRAINT "franchise_transfer_act_deliveries_pkey" PRIMARY KEY ("act_id","delivery_id")
);

-- CreateIndex
CREATE INDEX "franchise_launch_stages_responsible_user_id_idx" ON "franchise_launch_stages"("responsible_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_launch_stages_organization_id_code_key" ON "franchise_launch_stages"("organization_id", "code");

-- CreateIndex
CREATE INDEX "franchise_launch_stage_events_stage_id_created_at_idx" ON "franchise_launch_stage_events"("stage_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_launch_stage_files_file_id_key" ON "franchise_launch_stage_files"("file_id");

-- CreateIndex
CREATE INDEX "franchise_launch_stage_files_stage_id_idx" ON "franchise_launch_stage_files"("stage_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_package_items_package_version_id_position_key" ON "franchise_package_items"("package_version_id", "position");

-- CreateIndex
CREATE INDEX "franchise_entitlement_changes_organization_id_item_id_idx" ON "franchise_entitlement_changes"("organization_id", "item_id");

-- CreateIndex
CREATE INDEX "franchise_deliveries_organization_id_item_id_idx" ON "franchise_deliveries"("organization_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_deliveries_organization_id_request_key_key" ON "franchise_deliveries"("organization_id", "request_key");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_delivery_confirmations_delivery_id_key" ON "franchise_delivery_confirmations"("delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_delivery_voids_delivery_id_key" ON "franchise_delivery_voids"("delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_transfer_acts_number_key" ON "franchise_transfer_acts"("number");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_transfer_acts_file_id_key" ON "franchise_transfer_acts"("file_id");

-- CreateIndex
CREATE INDEX "franchise_transfer_acts_organization_id_created_at_idx" ON "franchise_transfer_acts"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "franchise_transfer_act_deliveries_delivery_id_idx" ON "franchise_transfer_act_deliveries"("delivery_id");

-- CreateIndex
CREATE INDEX "tasks_launch_stage_id_idx" ON "tasks"("launch_stage_id");

-- CreateIndex
CREATE INDEX "tasks_organization_id_status_idx" ON "tasks"("organization_id", "status");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_launch_stage_id_fkey" FOREIGN KEY ("launch_stage_id") REFERENCES "franchise_launch_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stages" ADD CONSTRAINT "franchise_launch_stages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stages" ADD CONSTRAINT "franchise_launch_stages_responsible_user_id_fkey" FOREIGN KEY ("responsible_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stages" ADD CONSTRAINT "franchise_launch_stages_agreed_by_id_fkey" FOREIGN KEY ("agreed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stages" ADD CONSTRAINT "franchise_launch_stages_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stage_events" ADD CONSTRAINT "franchise_launch_stage_events_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "franchise_launch_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stage_events" ADD CONSTRAINT "franchise_launch_stage_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stage_files" ADD CONSTRAINT "franchise_launch_stage_files_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "franchise_launch_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stage_files" ADD CONSTRAINT "franchise_launch_stage_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_launch_stage_files" ADD CONSTRAINT "franchise_launch_stage_files_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_package_items" ADD CONSTRAINT "franchise_package_items_package_version_id_fkey" FOREIGN KEY ("package_version_id") REFERENCES "franchise_package_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_entitlement_changes" ADD CONSTRAINT "franchise_entitlement_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_entitlement_changes" ADD CONSTRAINT "franchise_entitlement_changes_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "franchise_package_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_entitlement_changes" ADD CONSTRAINT "franchise_entitlement_changes_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_entitlement_changes" ADD CONSTRAINT "franchise_entitlement_changes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_deliveries" ADD CONSTRAINT "franchise_deliveries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_deliveries" ADD CONSTRAINT "franchise_deliveries_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "franchise_package_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_deliveries" ADD CONSTRAINT "franchise_deliveries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_delivery_confirmations" ADD CONSTRAINT "franchise_delivery_confirmations_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "franchise_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_delivery_confirmations" ADD CONSTRAINT "franchise_delivery_confirmations_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_delivery_voids" ADD CONSTRAINT "franchise_delivery_voids_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "franchise_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_delivery_voids" ADD CONSTRAINT "franchise_delivery_voids_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_transfer_acts" ADD CONSTRAINT "franchise_transfer_acts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_transfer_acts" ADD CONSTRAINT "franchise_transfer_acts_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_transfer_acts" ADD CONSTRAINT "franchise_transfer_acts_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_transfer_act_deliveries" ADD CONSTRAINT "franchise_transfer_act_deliveries_act_id_fkey" FOREIGN KEY ("act_id") REFERENCES "franchise_transfer_acts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_transfer_act_deliveries" ADD CONSTRAINT "franchise_transfer_act_deliveries_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "franchise_deliveries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================================
-- Ручная часть: CHECK, триггеры, инварианты (ТЗ 2.5.17; ADR-069).
-- =============================================================================================

-- Задачи: филиала может не быть только у задачи этапа запуска (kind = FRANCHISE); связь с этапом — только у неё.
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_branch_or_franchise_chk" CHECK ("branch_id" IS NOT NULL OR "kind" = 'FRANCHISE'),
  ADD CONSTRAINT "tasks_launch_stage_kind_chk" CHECK (("kind" = 'FRANCHISE') = ("launch_stage_id" IS NOT NULL));

CREATE FUNCTION "franchise_task_stage_same_org"() RETURNS trigger AS $$
BEGIN
  IF NEW."launch_stage_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "franchise_launch_stages" s WHERE s."id" = NEW."launch_stage_id" AND s."organization_id" = NEW."organization_id"
  ) THEN
    RAISE EXCEPTION 'task organization differs from launch stage organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "tasks_launch_stage_same_org" BEFORE INSERT OR UPDATE OF "launch_stage_id", "organization_id" ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "franchise_task_stage_same_org"();

-- Общий запрет изменения и удаления для неизменяемых таблиц.
CREATE FUNCTION "franchise_fulfillment_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_launch_stage_events_ro" BEFORE UPDATE OR DELETE ON "franchise_launch_stage_events"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_launch_stage_files_ro" BEFORE UPDATE OR DELETE ON "franchise_launch_stage_files"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_package_items_ro" BEFORE UPDATE OR DELETE ON "franchise_package_items"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_entitlement_changes_ro" BEFORE UPDATE OR DELETE ON "franchise_entitlement_changes"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_deliveries_ro" BEFORE UPDATE OR DELETE ON "franchise_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_delivery_confirmations_ro" BEFORE UPDATE OR DELETE ON "franchise_delivery_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_delivery_voids_ro" BEFORE UPDATE OR DELETE ON "franchise_delivery_voids"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_transfer_acts_ro" BEFORE UPDATE OR DELETE ON "franchise_transfer_acts"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();
CREATE TRIGGER "franchise_transfer_act_deliveries_ro" BEFORE UPDATE OR DELETE ON "franchise_transfer_act_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "franchise_fulfillment_append_only"();

-- Этапы: только организация FRANCHISE; последний этап всегда обязательный; завершённый этап неизменяем;
-- «Запуск» нельзя начать, пока не завершены все обязательные этапы.
ALTER TABLE "franchise_launch_stages"
  ADD CONSTRAINT "franchise_launch_stages_position_chk" CHECK ("position" BETWEEN 1 AND 7),
  ADD CONSTRAINT "franchise_launch_stages_launch_mandatory_chk" CHECK ("code" <> 'LAUNCH' OR "mandatory"),
  ADD CONSTRAINT "franchise_launch_stages_completed_chk" CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL));
CREATE TRIGGER "franchise_launch_stages_org_type" BEFORE INSERT ON "franchise_launch_stages"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

CREATE FUNCTION "franchise_launch_stage_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'franchise_launch_stages rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" = 'COMPLETED' THEN
    RAISE EXCEPTION 'completed launch stage is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."organization_id" <> OLD."organization_id" OR NEW."code" <> OLD."code" THEN
    RAISE EXCEPTION 'launch stage identity is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."code" = 'LAUNCH' AND NEW."status" <> 'NOT_STARTED' AND EXISTS (
    SELECT 1 FROM "franchise_launch_stages" o
    WHERE o."organization_id" = NEW."organization_id" AND o."code" <> 'LAUNCH' AND o."mandatory" AND o."status" <> 'COMPLETED'
  ) THEN
    RAISE EXCEPTION 'launch is not available until all mandatory stages are completed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_launch_stages_guard" BEFORE UPDATE OR DELETE ON "franchise_launch_stages"
  FOR EACH ROW EXECUTE FUNCTION "franchise_launch_stage_guard"();

-- Файл этапа — той же организации, что и этап.
CREATE FUNCTION "franchise_launch_file_same_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "franchise_launch_stages" s JOIN "files" f ON f."organization_id" = s."organization_id"
    WHERE s."id" = NEW."stage_id" AND f."id" = NEW."file_id"
  ) THEN
    RAISE EXCEPTION 'launch stage file belongs to another organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_launch_stage_files_same_org" BEFORE INSERT ON "franchise_launch_stage_files"
  FOR EACH ROW EXECUTE FUNCTION "franchise_launch_file_same_org"();

-- Позиции пакета: количество > 0; добавляются только в транзакции создания версии (xmin версии = текущая транзакция).
ALTER TABLE "franchise_package_items"
  ADD CONSTRAINT "franchise_package_items_quantity_chk" CHECK ("quantity" > 0),
  ADD CONSTRAINT "franchise_package_items_due_chk" CHECK ("due_offset_days" IS NULL OR "due_offset_days" BETWEEN 0 AND 3650),
  ADD CONSTRAINT "franchise_package_items_name_chk" CHECK (length(btrim("name")) > 0 AND length(btrim("unit")) > 0);
CREATE FUNCTION "franchise_item_version_is_new"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "franchise_package_versions" v
    WHERE v."id" = NEW."package_version_id" AND v.xmin::text::bigint = (txid_current() & 4294967295)
  ) THEN
    RAISE EXCEPTION 'package items can be added only when the version is created' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_package_items_new_version" BEFORE INSERT ON "franchise_package_items"
  FOR EACH ROW EXECUTE FUNCTION "franchise_item_version_is_new"();

-- Положено = количество позиции + Σ изменений; передано = Σ неаннулированных передач (функции для триггеров).
CREATE FUNCTION "franchise_item_entitled"(p_org uuid, p_item uuid) RETURNS numeric AS $$
  SELECT i."quantity" + COALESCE((SELECT SUM(c."delta") FROM "franchise_entitlement_changes" c
                                  WHERE c."organization_id" = p_org AND c."item_id" = p_item), 0)
  FROM "franchise_package_items" i WHERE i."id" = p_item;
$$ LANGUAGE sql STABLE;

CREATE FUNCTION "franchise_item_delivered"(p_org uuid, p_item uuid) RETURNS numeric AS $$
  SELECT COALESCE(SUM(d."quantity"), 0) FROM "franchise_deliveries" d
  LEFT JOIN "franchise_delivery_voids" v ON v."delivery_id" = d."id"
  WHERE d."organization_id" = p_org AND d."item_id" = p_item AND v."id" IS NULL;
$$ LANGUAGE sql STABLE;

-- Позиция должна принадлежать версии пакета, назначавшейся организации.
CREATE FUNCTION "franchise_item_assigned"(p_org uuid, p_item uuid) RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1 FROM "franchise_package_items" i
    JOIN "franchise_package_assignments" a ON a."package_version_id" = i."package_version_id"
    WHERE i."id" = p_item AND a."organization_id" = p_org
  );
$$ LANGUAGE sql STABLE;

-- Передача: только организация FRANCHISE и её позиция; Σ передач ≤ положенного (сериализация advisory-блокировкой).
ALTER TABLE "franchise_deliveries"
  ADD CONSTRAINT "franchise_deliveries_quantity_chk" CHECK ("quantity" > 0),
  ADD CONSTRAINT "franchise_deliveries_text_chk" CHECK (length(btrim("basis")) > 0 AND length(btrim("sender_name")) > 0 AND length(btrim("recipient_name")) > 0);
CREATE TRIGGER "franchise_deliveries_org_type" BEFORE INSERT ON "franchise_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

CREATE FUNCTION "franchise_delivery_limit"() RETURNS trigger AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."organization_id"::text || ':' || NEW."item_id"::text, 0));
  IF NOT "franchise_item_assigned"(NEW."organization_id", NEW."item_id") THEN
    RAISE EXCEPTION 'package item is not assigned to the organization' USING ERRCODE = 'check_violation';
  END IF;
  IF "franchise_item_delivered"(NEW."organization_id", NEW."item_id") + NEW."quantity"
     > "franchise_item_entitled"(NEW."organization_id", NEW."item_id") THEN
    RAISE EXCEPTION 'delivery exceeds the entitled quantity' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_deliveries_limit" BEFORE INSERT ON "franchise_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "franchise_delivery_limit"();

-- Изменение пакета: ненулевая дельта; положенное не может стать меньше уже переданного или отрицательным.
ALTER TABLE "franchise_entitlement_changes"
  ADD CONSTRAINT "franchise_entitlement_changes_delta_chk" CHECK ("delta" <> 0),
  ADD CONSTRAINT "franchise_entitlement_changes_reason_chk" CHECK (length(btrim("reason")) > 0);
CREATE TRIGGER "franchise_entitlement_changes_org_type" BEFORE INSERT ON "franchise_entitlement_changes"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

CREATE FUNCTION "franchise_entitlement_guard"() RETURNS trigger AS $$
DECLARE entitled numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."organization_id"::text || ':' || NEW."item_id"::text, 0));
  IF NOT "franchise_item_assigned"(NEW."organization_id", NEW."item_id") THEN
    RAISE EXCEPTION 'package item is not assigned to the organization' USING ERRCODE = 'check_violation';
  END IF;
  entitled := "franchise_item_entitled"(NEW."organization_id", NEW."item_id") + NEW."delta";
  IF entitled < 0 OR entitled < "franchise_item_delivered"(NEW."organization_id", NEW."item_id") THEN
    RAISE EXCEPTION 'entitlement cannot be lower than the delivered quantity' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."file_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "files" f WHERE f."id" = NEW."file_id" AND f."organization_id" = NEW."organization_id"
  ) THEN
    RAISE EXCEPTION 'entitlement change file belongs to another organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_entitlement_changes_guard" BEFORE INSERT ON "franchise_entitlement_changes"
  FOR EACH ROW EXECUTE FUNCTION "franchise_entitlement_guard"();

-- Подтверждение и аннулирование взаимоисключающи (строка передачи блокируется FOR UPDATE).
CREATE FUNCTION "franchise_delivery_confirm_guard"() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM "franchise_deliveries" WHERE "id" = NEW."delivery_id" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "franchise_delivery_voids" WHERE "delivery_id" = NEW."delivery_id") THEN
    RAISE EXCEPTION 'voided delivery cannot be confirmed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_delivery_confirmations_guard" BEFORE INSERT ON "franchise_delivery_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "franchise_delivery_confirm_guard"();

CREATE FUNCTION "franchise_delivery_void_guard"() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM "franchise_deliveries" WHERE "id" = NEW."delivery_id" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "franchise_delivery_confirmations" WHERE "delivery_id" = NEW."delivery_id") THEN
    RAISE EXCEPTION 'confirmed delivery cannot be voided' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_delivery_voids_guard" BEFORE INSERT ON "franchise_delivery_voids"
  FOR EACH ROW EXECUTE FUNCTION "franchise_delivery_void_guard"();
ALTER TABLE "franchise_delivery_voids"
  ADD CONSTRAINT "franchise_delivery_voids_reason_chk" CHECK (length(btrim("reason")) > 0);

-- Акт: файл и передачи — той же организации.
CREATE FUNCTION "franchise_act_same_org"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "franchise_transfer_acts" a JOIN "franchise_deliveries" d ON d."organization_id" = a."organization_id"
    WHERE a."id" = NEW."act_id" AND d."id" = NEW."delivery_id"
  ) THEN
    RAISE EXCEPTION 'act delivery belongs to another organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_transfer_act_deliveries_same_org" BEFORE INSERT ON "franchise_transfer_act_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "franchise_act_same_org"();
