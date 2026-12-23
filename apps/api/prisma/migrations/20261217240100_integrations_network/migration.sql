-- Пакет L (этап 7; ТЗ 2.5.10, 2.5.12, 2.5.13): API-клиенты франчайзи, рекомендации ГО, обращения, вложения. Аддитивная.
CREATE SEQUENCE "franchise_recommendation_seq";
CREATE SEQUENCE "franchise_appeal_seq";

-- CreateEnum
CREATE TYPE "franchise_recommendation_status" AS ENUM ('NOT_ANSWERED', 'ACCEPTED', 'REJECTED', 'ACCEPTED_WITH_CHANGES');

-- CreateEnum
CREATE TYPE "franchise_appeal_status" AS ENUM ('NEW', 'IN_PROGRESS', 'ANSWERED', 'CLOSED');

-- CreateEnum
CREATE TYPE "franchise_attachment_owner" AS ENUM ('RECOMMENDATION', 'APPEAL', 'TERRITORY');

-- CreateTable
CREATE TABLE "api_clients" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "key_prefix" CHAR(8) NOT NULL,
    "secret_hash" CHAR(64) NOT NULL,
    "scopes" TEXT[],
    "expires_at" TIMESTAMPTZ(3),
    "last_used_at" TIMESTAMPTZ(3),
    "rotated_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_recommendations" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('RC-'::text || lpad((nextval('franchise_recommendation_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "status" "franchise_recommendation_status" NOT NULL DEFAULT 'NOT_ANSWERED',
    "due_at" TIMESTAMPTZ(3),
    "responded_at" TIMESTAMPTZ(3),
    "withdrawn_at" TIMESTAMPTZ(3),
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_recommendation_events" (
    "id" UUID NOT NULL,
    "recommendation_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "status" "franchise_recommendation_status",
    "comment" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_recommendation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_appeals" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('AP-'::text || lpad((nextval('franchise_appeal_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "subject" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "status" "franchise_appeal_status" NOT NULL DEFAULT 'NEW',
    "answered_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "franchise_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_appeal_messages" (
    "id" UUID NOT NULL,
    "appeal_id" UUID NOT NULL,
    "side" VARCHAR(12) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "body" TEXT,
    "status_to" "franchise_appeal_status",
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_appeal_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "franchise_attachments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_type" "franchise_attachment_owner" NOT NULL,
    "owner_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_clients_key_prefix_key" ON "api_clients"("key_prefix");

-- CreateIndex
CREATE INDEX "api_clients_organization_id_idx" ON "api_clients"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_recommendations_number_key" ON "franchise_recommendations"("number");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_recommendations_request_key_key" ON "franchise_recommendations"("request_key");

-- CreateIndex
CREATE INDEX "franchise_recommendations_organization_id_status_idx" ON "franchise_recommendations"("organization_id", "status");

-- CreateIndex
CREATE INDEX "franchise_recommendation_events_recommendation_id_created_a_idx" ON "franchise_recommendation_events"("recommendation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_appeals_number_key" ON "franchise_appeals"("number");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_appeals_request_key_key" ON "franchise_appeals"("request_key");

-- CreateIndex
CREATE INDEX "franchise_appeals_organization_id_status_idx" ON "franchise_appeals"("organization_id", "status");

-- CreateIndex
CREATE INDEX "franchise_appeal_messages_appeal_id_created_at_idx" ON "franchise_appeal_messages"("appeal_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "franchise_attachments_file_id_key" ON "franchise_attachments"("file_id");

-- CreateIndex
CREATE INDEX "franchise_attachments_owner_type_owner_id_idx" ON "franchise_attachments"("owner_type", "owner_id");

-- AddForeignKey
ALTER TABLE "api_clients" ADD CONSTRAINT "api_clients_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_recommendations" ADD CONSTRAINT "franchise_recommendations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_recommendation_events" ADD CONSTRAINT "franchise_recommendation_events_recommendation_id_fkey" FOREIGN KEY ("recommendation_id") REFERENCES "franchise_recommendations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_appeals" ADD CONSTRAINT "franchise_appeals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_appeal_messages" ADD CONSTRAINT "franchise_appeal_messages_appeal_id_fkey" FOREIGN KEY ("appeal_id") REFERENCES "franchise_appeals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_attachments" ADD CONSTRAINT "franchise_attachments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "franchise_attachments" ADD CONSTRAINT "franchise_attachments_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Ограничения: права API — только известные области; токен не может быть пустым.
ALTER TABLE "api_clients" ADD CONSTRAINT "api_clients_scopes_chk"
  CHECK (cardinality("scopes") > 0 AND "scopes" <@ ARRAY['children.read','contacts.read','trials.read','payments.read','changes.read']::text[]);
ALTER TABLE "franchise_appeal_messages" ADD CONSTRAINT "franchise_appeal_messages_side_chk" CHECK ("side" IN ('FRANCHISEE', 'HQ'));
ALTER TABLE "franchise_appeal_messages" ADD CONSTRAINT "franchise_appeal_messages_kind_chk" CHECK ("kind" IN ('MESSAGE', 'STATUS'));
ALTER TABLE "franchise_recommendation_events" ADD CONSTRAINT "franchise_recommendation_events_kind_chk" CHECK ("kind" IN ('CREATED', 'RESPONDED', 'WITHDRAWN'));

-- История рекомендаций и переписка по обращениям — только добавление.
CREATE FUNCTION "franchise_network_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_recommendation_events_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_recommendation_events"
  FOR EACH ROW EXECUTE FUNCTION "franchise_network_append_only"();
CREATE TRIGGER "franchise_appeal_messages_no_update_delete" BEFORE UPDATE OR DELETE ON "franchise_appeal_messages"
  FOR EACH ROW EXECUTE FUNCTION "franchise_network_append_only"();

-- Рекомендация и обращение — только у организации типа FRANCHISE (функция из миграции роялти).
CREATE TRIGGER "franchise_recommendations_org_type" BEFORE INSERT ON "franchise_recommendations"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();
CREATE TRIGGER "franchise_appeals_org_type" BEFORE INSERT ON "franchise_appeals"
  FOR EACH ROW EXECUTE FUNCTION "royalty_assert_franchise_org"();

-- Вложение: организация владельца и файла совпадают, владелец существует (рекомендация/обращение/территория).
CREATE FUNCTION "franchise_attachment_guard"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "files" f WHERE f."id" = NEW."file_id" AND f."organization_id" = NEW."organization_id") THEN
    RAISE EXCEPTION 'attachment file belongs to another organization' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."owner_type" = 'RECOMMENDATION' AND NOT EXISTS (
    SELECT 1 FROM "franchise_recommendations" r WHERE r."id" = NEW."owner_id" AND r."organization_id" = NEW."organization_id") THEN
    RAISE EXCEPTION 'attachment owner mismatch' USING ERRCODE = 'check_violation';
  ELSIF NEW."owner_type" = 'APPEAL' AND NOT EXISTS (
    SELECT 1 FROM "franchise_appeals" a WHERE a."id" = NEW."owner_id" AND a."organization_id" = NEW."organization_id") THEN
    RAISE EXCEPTION 'attachment owner mismatch' USING ERRCODE = 'check_violation';
  ELSIF NEW."owner_type" = 'TERRITORY' AND NEW."owner_id" <> NEW."organization_id" THEN
    RAISE EXCEPTION 'territory attachment owner must be the organization' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "franchise_attachments_guard" BEFORE INSERT ON "franchise_attachments"
  FOR EACH ROW EXECUTE FUNCTION "franchise_attachment_guard"();
