-- M9 crm_integration (B12, ТЗ 2.4.4, 2.4.5). Только добавление: новые типы и таблицы, без DROP/ALTER существующих.

-- CreateEnum
CREATE TYPE "integration_provider" AS ENUM ('AMOCRM', 'BITRIX24');

-- CreateEnum
CREATE TYPE "integration_connection_status" AS ENUM ('NOT_CONNECTED', 'CONFIGURED', 'CONNECTED', 'ERROR', 'DISABLED');

-- CreateEnum
CREATE TYPE "integration_event_status" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED_RETRY', 'FAILED', 'NOT_CONNECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "integration_connections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider" "integration_provider" NOT NULL,
    "status" "integration_connection_status" NOT NULL DEFAULT 'NOT_CONNECTED',
    "base_url" VARCHAR(255),
    "credentials_encrypted" TEXT,
    "credentials_key_version" SMALLINT,
    "webhook_secret_hash" CHAR(64),
    "settings" JSONB,
    "last_checked_at" TIMESTAMPTZ(3),
    "last_success_at" TIMESTAMPTZ(3),
    "last_error_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(1000),
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_outbox_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "provider" "integration_provider" NOT NULL DEFAULT 'AMOCRM',
    "kind" VARCHAR(40) NOT NULL,
    "entity_type" VARCHAR(50) NOT NULL,
    "entity_id" UUID,
    "child_id" UUID,
    "payload" JSONB NOT NULL,
    "dedupe_key" VARCHAR(200) NOT NULL,
    "status" "integration_event_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "locked_until" TIMESTAMPTZ(3),
    "external_id" VARCHAR(100),
    "last_error" VARCHAR(1000),
    "requested_by_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integration_outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_inbound_events" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider" "integration_provider" NOT NULL,
    "external_event_id" VARCHAR(200) NOT NULL,
    "event_type" VARCHAR(60) NOT NULL,
    "lead_external_id" VARCHAR(100),
    "payload_digest" CHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
    "error" VARCHAR(1000),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "integration_inbound_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_log" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "provider" "integration_provider",
    "action" VARCHAR(60) NOT NULL,
    "kind" VARCHAR(40),
    "external_id" VARCHAR(100),
    "status" VARCHAR(30) NOT NULL,
    "error" VARCHAR(1000),
    "actor_id" UUID,
    "outbox_event_id" UUID,
    "inbound_event_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_connections_organization_id_provider_key" ON "integration_connections"("organization_id", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "integration_outbox_events_dedupe_key_key" ON "integration_outbox_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "integration_outbox_events_status_next_attempt_at_idx" ON "integration_outbox_events"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "integration_outbox_events_organization_id_created_at_idx" ON "integration_outbox_events"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_outbox_events_child_id_created_at_idx" ON "integration_outbox_events"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_inbound_events_organization_id_received_at_idx" ON "integration_inbound_events"("organization_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "integration_inbound_events_connection_id_external_event_id_key" ON "integration_inbound_events"("connection_id", "external_event_id");

-- CreateIndex
CREATE INDEX "integration_log_organization_id_created_at_idx" ON "integration_log"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_log_outbox_event_id_idx" ON "integration_log"("outbox_event_id");

-- AddForeignKey
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_outbox_events" ADD CONSTRAINT "integration_outbox_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_inbound_events" ADD CONSTRAINT "integration_inbound_events_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_log" ADD CONSTRAINT "integration_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Ограничения, которых нет в Prisma-схеме
-- ---------------------------------------------------------------------------
ALTER TABLE "integration_outbox_events"
  ADD CONSTRAINT "integration_outbox_events_attempts_chk" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "integration_outbox_events_kind_chk" CHECK ("kind" ~ '^[A-Z_]{3,40}$');

ALTER TABLE "integration_inbound_events"
  ADD CONSTRAINT "integration_inbound_events_status_chk"
    CHECK ("status" IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED'));

-- Секреты задаются только вместе с версией ключа.
ALTER TABLE "integration_connections"
  ADD CONSTRAINT "integration_connections_credentials_chk"
    CHECK (("credentials_encrypted" IS NULL) = ("credentials_key_version" IS NULL));

-- Журнал интеграции (ТЗ 2.4.5) — только добавление.
CREATE OR REPLACE FUNCTION "integration_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'integration_log: журнал интеграции неизменяем (% запрещено)', TG_OP
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "integration_log_append_only_trg" BEFORE UPDATE OR DELETE ON "integration_log"
  FOR EACH ROW EXECUTE FUNCTION "integration_log_append_only"();
