-- Модуль «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21).
-- Только добавление таблиц, типов и столбцов: существующие данные не изменяются и не удаляются.
-- Финансовая история не создаётся: начисления появляются только работой модуля после запуска.

-- Номера документов
CREATE SEQUENCE IF NOT EXISTS "charge_number_seq";
CREATE SEQUENCE IF NOT EXISTS "adjustment_number_seq";
CREATE SEQUENCE IF NOT EXISTS "payment_number_seq";
CREATE SEQUENCE IF NOT EXISTS "account_adjustment_number_seq";
CREATE SEQUENCE IF NOT EXISTS "refund_number_seq";
CREATE SEQUENCE IF NOT EXISTS "recalc_number_seq";
CREATE SEQUENCE IF NOT EXISTS "invoice_number_seq";

-- CreateEnum
CREATE TYPE "finance_period_status" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "charge_kind" AS ENUM ('MONTHLY', 'ONE_TIME', 'MANUAL');

-- CreateEnum
CREATE TYPE "adjustment_kind" AS ENUM ('RECALC_SICK', 'RECALC_VACATION', 'RECALC_INDIVIDUAL', 'RECALC_TRANSFER', 'CORRECTION', 'WRITE_OFF');

-- CreateEnum
CREATE TYPE "payment_source" AS ENUM ('MANUAL', 'BANK');

-- CreateEnum
CREATE TYPE "allocation_source" AS ENUM ('PAYMENT', 'BALANCE');

-- CreateEnum
CREATE TYPE "refund_basis" AS ENUM ('EXPULSION', 'RECALCULATION', 'ERRONEOUS_PAYMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "refund_status" AS ENUM ('PENDING', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "recalc_kind" AS ENUM ('SICK', 'VACATION', 'INDIVIDUAL', 'TRANSFER');

-- CreateEnum
CREATE TYPE "recalc_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "recalc_basis_type" AS ENUM ('APPLICATION', 'MEMO');

-- CreateEnum
CREATE TYPE "bank_operation_status" AS ENUM ('UNMATCHED', 'MATCHED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "match_basis" AS ENUM ('INVOICE', 'CHILD_CODE', 'CHILD_IIN', 'PARENT_IIN', 'MANUAL');

-- AlterEnum
ALTER TYPE "task_kind" ADD VALUE 'PAYMENT_PROMISE';

-- AlterTable
ALTER TABLE "child_contacts" ADD COLUMN     "promised_payment_on" DATE;

-- CreateTable
CREATE TABLE "organization_finance_settings" (
    "organization_id" UUID NOT NULL,
    "accrual_start_month" DATE,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_finance_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "finance_periods" (
    "organization_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" "finance_period_status" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "close_report" JSONB,

    CONSTRAINT "finance_periods_pkey" PRIMARY KEY ("organization_id","month")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "channel" VARCHAR(200),
    "status" "record_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "charges" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('CH-'::text || lpad((nextval('charge_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "condition_id" UUID NOT NULL,
    "tariff_id" UUID NOT NULL,
    "price_version_id" UUID NOT NULL,
    "category" "tariff_category" NOT NULL,
    "kind" "charge_kind" NOT NULL,
    "period" DATE NOT NULL,
    "accrual_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "voucher_funding_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'KZT',
    "calculation" JSONB NOT NULL,
    "reason" TEXT,
    "source_key" VARCHAR(160) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "charge_adjustments" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('AD-'::text || lpad((nextval('adjustment_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "kind" "adjustment_kind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "net_before" DECIMAL(14,2) NOT NULL,
    "net_after" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "posting_period" DATE NOT NULL,
    "prior_period" BOOLEAN NOT NULL DEFAULT false,
    "recalculation_id" UUID,
    "task_id" UUID,
    "source_key" VARCHAR(160) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charge_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('PM-'::text || lpad((nextval('payment_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "method_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'KZT',
    "paid_on" DATE NOT NULL,
    "purpose" TEXT,
    "comment" TEXT,
    "source" "payment_source" NOT NULL DEFAULT 'MANUAL',
    "receipt_file_id" UUID,
    "seller_id" UUID,
    "bank_operation_id" UUID,
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "payment_id" UUID,
    "source" "allocation_source" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "explicit" BOOLEAN NOT NULL DEFAULT false,
    "operation_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,
    "revoke_reason" TEXT,
    "revoke_operation_id" UUID,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_adjustments" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('AA-'::text || lpad((nextval('account_adjustment_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "child_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('RF-'::text || lpad((nextval('refund_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "child_id" UUID,
    "bank_operation_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "basis" "refund_basis" NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "refund_status" NOT NULL DEFAULT 'PENDING',
    "source_payment_id" UUID,
    "source_charge_id" UUID,
    "application_file_id" UUID,
    "request_key" VARCHAR(80),
    "task_id" UUID,
    "requested_by_id" UUID,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "completion_note" TEXT,
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recalculation_requests" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('RC-'::text || lpad((nextval('recalc_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "charge_id" UUID,
    "kind" "recalc_kind" NOT NULL,
    "status" "recalc_status" NOT NULL DEFAULT 'PENDING',
    "period_from" DATE NOT NULL,
    "period_to" DATE NOT NULL,
    "days" SMALLINT NOT NULL,
    "basis" TEXT NOT NULL,
    "basis_type" "recalc_basis_type",
    "child_document_id" UUID,
    "requested_amount" DECIMAL(14,2),
    "estimate" JSONB,
    "warnings" JSONB NOT NULL,
    "transfer_id" UUID,
    "approved_amount" DECIMAL(14,2),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_comment" TEXT,
    "task_id" UUID,
    "request_key" VARCHAR(80),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recalculation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "debt_snapshots" (
    "child_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "debt" DECIMAL(14,2) NOT NULL,
    "oldest_charge_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "debt_snapshots_pkey" PRIMARY KEY ("child_id","month")
);

-- CreateTable
CREATE TABLE "payment_invoices" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL DEFAULT ('INV-'::text || lpad((nextval('invoice_number_seq'::regclass))::text, 6, '0'::text)),
    "organization_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "lines" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_operations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "external_id" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "operation_date" DATE NOT NULL,
    "purpose" TEXT,
    "payer_name" VARCHAR(255),
    "payer_iin_hash" CHAR(64),
    "invoice_number" VARCHAR(40),
    "method_id" UUID,
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "status" "bank_operation_status" NOT NULL DEFAULT 'UNMATCHED',
    "suggested_child_id" UUID,
    "child_id" UUID,
    "match_basis" "match_basis",
    "match_note" TEXT,
    "processed_by_id" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bank_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_operation_events" (
    "id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "comment" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_operation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tariff_mass_recalculations" (
    "id" UUID NOT NULL,
    "tariff_id" UUID NOT NULL,
    "price_version_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "services" INTEGER NOT NULL,
    "children" INTEGER NOT NULL,
    "details" JSONB NOT NULL,
    "request_key" VARCHAR(80) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tariff_mass_recalculations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_methods_organization_id_status_idx" ON "payment_methods"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "charges_number_key" ON "charges"("number");

-- CreateIndex
CREATE UNIQUE INDEX "charges_source_key_key" ON "charges"("source_key");

-- CreateIndex
CREATE INDEX "charges_child_id_period_idx" ON "charges"("child_id", "period");

-- CreateIndex
CREATE INDEX "charges_branch_id_period_idx" ON "charges"("branch_id", "period");

-- CreateIndex
CREATE INDEX "charges_organization_id_period_idx" ON "charges"("organization_id", "period");

-- CreateIndex
CREATE INDEX "charges_service_id_period_idx" ON "charges"("service_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "charge_adjustments_number_key" ON "charge_adjustments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "charge_adjustments_recalculation_id_key" ON "charge_adjustments"("recalculation_id");

-- CreateIndex
CREATE UNIQUE INDEX "charge_adjustments_source_key_key" ON "charge_adjustments"("source_key");

-- CreateIndex
CREATE INDEX "charge_adjustments_charge_id_idx" ON "charge_adjustments"("charge_id");

-- CreateIndex
CREATE INDEX "charge_adjustments_child_id_created_at_idx" ON "charge_adjustments"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "charge_adjustments_organization_id_created_at_idx" ON "charge_adjustments"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_number_key" ON "payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payments_receipt_file_id_key" ON "payments"("receipt_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_bank_operation_id_key" ON "payments"("bank_operation_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_request_key_key" ON "payments"("request_key");

-- CreateIndex
CREATE INDEX "payments_child_id_paid_on_idx" ON "payments"("child_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_branch_id_paid_on_idx" ON "payments"("branch_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_organization_id_paid_on_idx" ON "payments"("organization_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_method_id_idx" ON "payments"("method_id");

-- CreateIndex
CREATE INDEX "payment_allocations_charge_id_idx" ON "payment_allocations"("charge_id");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_child_id_created_at_idx" ON "payment_allocations"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_allocations_operation_id_idx" ON "payment_allocations"("operation_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_adjustments_number_key" ON "account_adjustments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "account_adjustments_request_key_key" ON "account_adjustments"("request_key");

-- CreateIndex
CREATE INDEX "account_adjustments_child_id_created_at_idx" ON "account_adjustments"("child_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_number_key" ON "refunds"("number");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_bank_operation_id_key" ON "refunds"("bank_operation_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_application_file_id_key" ON "refunds"("application_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_request_key_key" ON "refunds"("request_key");

-- CreateIndex
CREATE INDEX "refunds_child_id_status_idx" ON "refunds"("child_id", "status");

-- CreateIndex
CREATE INDEX "refunds_organization_id_status_idx" ON "refunds"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recalculation_requests_number_key" ON "recalculation_requests"("number");

-- CreateIndex
CREATE UNIQUE INDEX "recalculation_requests_task_id_key" ON "recalculation_requests"("task_id");

-- CreateIndex
CREATE UNIQUE INDEX "recalculation_requests_request_key_key" ON "recalculation_requests"("request_key");

-- CreateIndex
CREATE INDEX "recalculation_requests_child_id_kind_status_idx" ON "recalculation_requests"("child_id", "kind", "status");

-- CreateIndex
CREATE INDEX "recalculation_requests_organization_id_status_idx" ON "recalculation_requests"("organization_id", "status");

-- CreateIndex
CREATE INDEX "debt_snapshots_organization_id_month_idx" ON "debt_snapshots"("organization_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payment_invoices_number_key" ON "payment_invoices"("number");

-- CreateIndex
CREATE INDEX "payment_invoices_child_id_created_at_idx" ON "payment_invoices"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "bank_operations_organization_id_status_idx" ON "bank_operations"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_operations_source_external_id_key" ON "bank_operations"("source", "external_id");

-- CreateIndex
CREATE INDEX "bank_operation_events_operation_id_created_at_idx" ON "bank_operation_events"("operation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tariff_mass_recalculations_request_key_key" ON "tariff_mass_recalculations"("request_key");

-- CreateIndex
CREATE INDEX "tariff_mass_recalculations_tariff_id_created_at_idx" ON "tariff_mass_recalculations"("tariff_id", "created_at");

-- AddForeignKey
ALTER TABLE "organization_finance_settings" ADD CONSTRAINT "organization_finance_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_finance_settings" ADD CONSTRAINT "organization_finance_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_periods" ADD CONSTRAINT "finance_periods_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_periods" ADD CONSTRAINT "finance_periods_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_condition_id_fkey" FOREIGN KEY ("condition_id") REFERENCES "child_service_conditions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_price_version_id_fkey" FOREIGN KEY ("price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_recalculation_id_fkey" FOREIGN KEY ("recalculation_id") REFERENCES "recalculation_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_id_fkey" FOREIGN KEY ("method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_receipt_file_id_fkey" FOREIGN KEY ("receipt_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_bank_operation_id_fkey" FOREIGN KEY ("bank_operation_id") REFERENCES "bank_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_source_payment_id_fkey" FOREIGN KEY ("source_payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_source_charge_id_fkey" FOREIGN KEY ("source_charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_bank_operation_id_fkey" FOREIGN KEY ("bank_operation_id") REFERENCES "bank_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_application_file_id_fkey" FOREIGN KEY ("application_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "child_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_child_document_id_fkey" FOREIGN KEY ("child_document_id") REFERENCES "child_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "service_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debt_snapshots" ADD CONSTRAINT "debt_snapshots_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_invoices" ADD CONSTRAINT "payment_invoices_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_invoices" ADD CONSTRAINT "payment_invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_method_id_fkey" FOREIGN KEY ("method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_suggested_child_id_fkey" FOREIGN KEY ("suggested_child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_processed_by_id_fkey" FOREIGN KEY ("processed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operation_events" ADD CONSTRAINT "bank_operation_events_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "bank_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_operation_events" ADD CONSTRAINT "bank_operation_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_mass_recalculations" ADD CONSTRAINT "tariff_mass_recalculations_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_mass_recalculations" ADD CONSTRAINT "tariff_mass_recalculations_price_version_id_fkey" FOREIGN KEY ("price_version_id") REFERENCES "tariff_price_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tariff_mass_recalculations" ADD CONSTRAINT "tariff_mass_recalculations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===========================================================================
-- Ручная часть: ограничения, неизменяемость и инварианты денег (ТЗ 2.2.4, 2.2.10–2.2.12, 2.2.18)
-- ===========================================================================

-- Расчётный период — первое число месяца
ALTER TABLE "finance_periods" ADD CONSTRAINT "finance_periods_month_chk" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "organization_finance_settings" ADD CONSTRAINT "finance_settings_month_chk"
  CHECK ("accrual_start_month" IS NULL OR EXTRACT(DAY FROM "accrual_start_month") = 1);

-- Способ оплаты: уникальное название в организации без учёта регистра
CREATE UNIQUE INDEX "payment_methods_org_name_key" ON "payment_methods" ("organization_id", lower("name"));

-- Начисление
ALTER TABLE "charges" ADD CONSTRAINT "charges_amount_chk" CHECK ("amount" >= 0 AND "voucher_funding_amount" >= 0);
ALTER TABLE "charges" ADD CONSTRAINT "charges_period_chk" CHECK (EXTRACT(DAY FROM "period") = 1);

-- Корректировка: ненулевая, итог не отрицателен и согласован
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_amount_chk"
  CHECK ("amount" <> 0 AND "net_after" >= 0 AND "net_after" = "net_before" + "amount");
ALTER TABLE "charge_adjustments" ADD CONSTRAINT "charge_adjustments_posting_chk" CHECK (EXTRACT(DAY FROM "posting_period") = 1);

-- Платёж
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_chk" CHECK ("amount" > 0);

-- Распределение
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_source_chk"
  CHECK (("source" = 'PAYMENT') = ("payment_id" IS NOT NULL));
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_revoke_chk"
  CHECK (("revoked_at" IS NULL) = ("revoke_reason" IS NULL) AND ("revoked_at" IS NULL) = ("revoke_operation_id" IS NULL));

-- Корректировка лицевого счёта
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_amount_chk" CHECK ("amount" <> 0);

-- Возврат: связь с исходной операцией обязательна (ТЗ 2.2.18)
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_owner_chk" CHECK ("child_id" IS NOT NULL OR "bank_operation_id" IS NOT NULL);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_source_chk"
  CHECK ("source_payment_id" IS NOT NULL OR "source_charge_id" IS NOT NULL OR "bank_operation_id" IS NOT NULL);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_status_chk" CHECK (
  ("status" = 'DONE') = ("completed_at" IS NOT NULL) AND ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
);

-- Заявление на перерасчёт
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_period_chk"
  CHECK ("period_to" >= "period_from" AND "days" > 0);
ALTER TABLE "recalculation_requests" ADD CONSTRAINT "recalculation_requests_amount_chk"
  CHECK (("requested_amount" IS NULL OR "requested_amount" > 0) AND ("approved_amount" IS NULL OR "approved_amount" > 0));
-- Перевод: одно действующее заявление на перерасчёт (повтор не проводит сумму дважды)
CREATE UNIQUE INDEX "recalculation_requests_transfer_active_key" ON "recalculation_requests" ("transfer_id")
  WHERE "transfer_id" IS NOT NULL AND "status" IN ('PENDING', 'APPROVED');

-- Срез и банк
ALTER TABLE "debt_snapshots" ADD CONSTRAINT "debt_snapshots_debt_chk" CHECK ("debt" >= 0 AND EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "bank_operations" ADD CONSTRAINT "bank_operations_match_chk"
  CHECK (("status" = 'MATCHED') = ("child_id" IS NOT NULL AND "match_basis" IS NOT NULL));
ALTER TABLE "payment_invoices" ADD CONSTRAINT "payment_invoices_amount_chk" CHECK ("amount" >= 0);

-- ---------------------------------------------------------------------------
-- Неизменяемость (исправления — отдельными операциями)
-- ---------------------------------------------------------------------------
CREATE FUNCTION "finance_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '%: финансовая запись неизменяема (% запрещено), исправление — отдельной операцией',
    TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "charges_append_only" BEFORE UPDATE OR DELETE ON "charges"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "charge_adjustments_append_only" BEFORE UPDATE OR DELETE ON "charge_adjustments"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "payments_append_only" BEFORE UPDATE OR DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "account_adjustments_append_only" BEFORE UPDATE OR DELETE ON "account_adjustments"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "debt_snapshots_append_only" BEFORE UPDATE OR DELETE ON "debt_snapshots"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "payment_invoices_append_only" BEFORE UPDATE OR DELETE ON "payment_invoices"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "bank_operation_events_append_only" BEFORE UPDATE OR DELETE ON "bank_operation_events"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();
CREATE TRIGGER "tariff_mass_recalculations_append_only" BEFORE UPDATE OR DELETE ON "tariff_mass_recalculations"
  FOR EACH ROW EXECUTE FUNCTION "finance_append_only"();

CREATE TRIGGER "payment_methods_no_delete" BEFORE DELETE ON "payment_methods"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "finance_periods_no_delete" BEFORE DELETE ON "finance_periods"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "recalculation_requests_no_delete" BEFORE DELETE ON "recalculation_requests"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "bank_operations_no_delete" BEFORE DELETE ON "bank_operations"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();

-- Распределение: меняется только отзыв, один раз
CREATE FUNCTION "payment_allocations_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_allocations: удаление запрещено, используйте отзыв с причиной' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'payment_allocations: отозванное распределение неизменяемо' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'revoked_at' - 'revoked_by_id' - 'revoke_reason' - 'revoke_operation_id')
     IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at' - 'revoked_by_id' - 'revoke_reason' - 'revoke_operation_id') THEN
    RAISE EXCEPTION 'payment_allocations: изменение суммы или связи запрещено' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payment_allocations_guard_trg" BEFORE UPDATE OR DELETE ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION "payment_allocations_guard"();

-- Возврат: PENDING → DONE | CANCELLED; сумма, основание и связи неизменяемы
CREATE FUNCTION "refunds_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds: удаление запрещено' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'refunds: завершённый возврат неизменяем' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'completed_by_id' - 'completed_at' - 'completion_note' - 'cancelled_by_id'
        - 'cancelled_at' - 'cancel_reason' - 'task_id')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'completed_by_id' - 'completed_at' - 'completion_note'
        - 'cancelled_by_id' - 'cancelled_at' - 'cancel_reason' - 'task_id') THEN
    RAISE EXCEPTION 'refunds: сумма и основание возврата неизменяемы' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "refunds_guard_trg" BEFORE UPDATE OR DELETE ON "refunds"
  FOR EACH ROW EXECUTE FUNCTION "refunds_guard"();

-- Закрытый период не открывается повторно (процедура переоткрытия не утверждена, Q-FIN-01)
CREATE FUNCTION "finance_periods_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'finance_periods: закрытый период неизменяем' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "finance_periods_guard_trg" BEFORE UPDATE ON "finance_periods"
  FOR EACH ROW EXECUTE FUNCTION "finance_periods_guard"();

-- ---------------------------------------------------------------------------
-- Инварианты денег ребёнка — проверка при фиксации транзакции (последний рубеж после блокировки
-- строки ребёнка в приложении): нет двойного зачёта, нет расхода зарезервированного остатка.
-- ---------------------------------------------------------------------------
CREATE FUNCTION "finance_check_child"(p_child uuid) RETURNS void AS $$
DECLARE
  v_bad text;
  v_balance numeric;
  v_reserved numeric;
BEGIN
  IF p_child IS NULL THEN RETURN; END IF;
  -- Распределено по начислению не больше его итога (с перерасчётами)
  SELECT c."number" INTO v_bad
  FROM "charges" c
  WHERE c."child_id" = p_child
    AND (SELECT COALESCE(SUM(a."amount"), 0) FROM "payment_allocations" a
          WHERE a."charge_id" = c."id" AND a."revoked_at" IS NULL)
      > c."amount" + (SELECT COALESCE(SUM(j."amount"), 0) FROM "charge_adjustments" j WHERE j."charge_id" = c."id")
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Двойной зачёт: распределено больше итога начисления %', v_bad USING ERRCODE = '23514';
  END IF;
  -- Распределено из платежа не больше суммы платежа
  SELECT p."number" INTO v_bad
  FROM "payments" p
  WHERE p."child_id" = p_child
    AND (SELECT COALESCE(SUM(a."amount"), 0) FROM "payment_allocations" a
          WHERE a."payment_id" = p."id" AND a."revoked_at" IS NULL) > p."amount"
  LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Двойной зачёт: распределено больше суммы платежа %', v_bad USING ERRCODE = '23514';
  END IF;
  -- Остаток лицевого счёта покрывает резерв ожидающих возвратов
  SELECT
    (SELECT COALESCE(SUM("amount"), 0) FROM "payments" WHERE "child_id" = p_child)
    - (SELECT COALESCE(SUM("amount"), 0) FROM "payment_allocations" WHERE "child_id" = p_child AND "revoked_at" IS NULL)
    - (SELECT COALESCE(SUM("amount"), 0) FROM "refunds" WHERE "child_id" = p_child AND "status" = 'DONE')
    + (SELECT COALESCE(SUM("amount"), 0) FROM "account_adjustments" WHERE "child_id" = p_child)
  INTO v_balance;
  SELECT COALESCE(SUM("amount"), 0) INTO v_reserved FROM "refunds" WHERE "child_id" = p_child AND "status" = 'PENDING';
  IF v_balance < v_reserved THEN
    RAISE EXCEPTION 'Недостаточно остатка лицевого счёта: остаток %, резерв возвратов %', v_balance, v_reserved
      USING ERRCODE = '23514';
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "finance_check_child_trg"() RETURNS trigger AS $$
BEGIN
  PERFORM "finance_check_child"(NEW."child_id");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "payment_allocations_invariants" AFTER INSERT OR UPDATE ON "payment_allocations"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "finance_check_child_trg"();
CREATE CONSTRAINT TRIGGER "charge_adjustments_invariants" AFTER INSERT ON "charge_adjustments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "finance_check_child_trg"();
CREATE CONSTRAINT TRIGGER "refunds_invariants" AFTER INSERT OR UPDATE ON "refunds"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "finance_check_child_trg"();
CREATE CONSTRAINT TRIGGER "account_adjustments_invariants" AFTER INSERT ON "account_adjustments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "finance_check_child_trg"();
