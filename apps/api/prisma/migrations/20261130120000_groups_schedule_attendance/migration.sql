-- CreateEnum
CREATE TYPE "lesson_kind" AS ENUM ('REGULAR', 'TRIAL', 'INDIVIDUAL', 'ADDITIONAL', 'PROGRAM_STAGING');

-- CreateEnum
CREATE TYPE "lesson_status" AS ENUM ('SCHEDULED', 'CANCELLED', 'HOLIDAY', 'RESCHEDULED');

-- CreateEnum
CREATE TYPE "lesson_origin" AS ENUM ('TRANSFER', 'REPLACEMENT');

-- CreateEnum
CREATE TYPE "cancel_kind" AS ENUM ('SCHOOL', 'OTHER');

-- CreateEnum
CREATE TYPE "tariff_override_mode" AS ENUM ('ALLOW', 'EXCLUDE');

-- CreateEnum
CREATE TYPE "attendance_status" AS ENUM ('PRESENT', 'ABSENT', 'SICK', 'VACATION', 'NOT_ADMITTED');

-- CreateEnum
CREATE TYPE "transfer_request_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "trial_status" AS ENUM ('BOOKED', 'ATTENDED', 'NO_SHOW', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "task_kind" ADD VALUE 'ATTENDANCE_MISSING';
ALTER TYPE "task_kind" ADD VALUE 'TRIAL_FEEDBACK';

-- AlterTable
ALTER TABLE "coaches" ADD COLUMN     "user_id" UUID;

-- AlterTable
ALTER TABLE "organization_task_settings" ADD COLUMN     "attendance_due_time" VARCHAR(5) NOT NULL DEFAULT '23:59',
ADD COLUMN     "replacement_assign_business_days" SMALLINT NOT NULL DEFAULT 5,
ADD COLUMN     "replacement_deadlines_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "replacement_hold_calendar_days" SMALLINT NOT NULL DEFAULT 30,
ADD COLUMN     "senior_coach_user_id" UUID,
ADD COLUMN     "trial_conversion_window_days" SMALLINT NOT NULL DEFAULT 30,
ADD COLUMN     "trial_feedback_admin_hours" SMALLINT NOT NULL DEFAULT 24,
ADD COLUMN     "trial_feedback_escalation_hours" SMALLINT NOT NULL DEFAULT 48;

-- AlterTable
ALTER TABLE "schedule_slots" ADD COLUMN     "effective_from" DATE NOT NULL DEFAULT CURRENT_DATE,
ADD COLUMN     "effective_to" DATE;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "lesson_id" UUID,
ADD COLUMN     "source_key" VARCHAR(120);

-- CreateTable
CREATE TABLE "lessons" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "hall_id" UUID NOT NULL,
    "coach_id" UUID NOT NULL,
    "group_id" UUID,
    "child_id" UUID,
    "slot_id" UUID,
    "kind" "lesson_kind" NOT NULL,
    "status" "lesson_status" NOT NULL DEFAULT 'SCHEDULED',
    "date" DATE NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "end_minute" SMALLINT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "origin_lesson_id" UUID,
    "origin" "lesson_origin",
    "cancel_kind" "cancel_kind",
    "cancel_reason" TEXT,
    "title" VARCHAR(200),
    "comment" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_events" (
    "id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "from_status" "lesson_status",
    "to_status" "lesson_status",
    "data" JSONB,
    "reason" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lesson_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_generation_state" (
    "branch_id" UUID NOT NULL,
    "lessons_from" TIMESTAMPTZ(3) NOT NULL,
    "generated_until" DATE NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedule_generation_state_pkey" PRIMARY KEY ("branch_id")
);

-- CreateTable
CREATE TABLE "school_holidays" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "school_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_tariff_overrides" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "tariff_id" UUID NOT NULL,
    "mode" "tariff_override_mode" NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,
    "revoke_reason" TEXT,

    CONSTRAINT "group_tariff_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_marks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "status" "attendance_status" NOT NULL,
    "comment" TEXT,
    "medical_warning" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "marked_by_id" UUID,
    "marked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_mark_changes" (
    "id" UUID NOT NULL,
    "mark_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "from_status" "attendance_status",
    "to_status" "attendance_status" NOT NULL,
    "from_comment" TEXT,
    "to_comment" TEXT,
    "reason" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_mark_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_transfer_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "proposed_date" DATE NOT NULL,
    "proposed_start_minute" SMALLINT NOT NULL,
    "proposed_end_minute" SMALLINT NOT NULL,
    "proposed_hall_id" UUID,
    "reason" TEXT NOT NULL,
    "status" "transfer_request_status" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_comment" TEXT,
    "result_lesson_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lesson_transfer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trial_bookings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "group_id" UUID,
    "coach_id" UUID NOT NULL,
    "responsible_user_id" UUID,
    "status" "trial_status" NOT NULL DEFAULT 'BOOKED',
    "attempt" SMALLINT NOT NULL DEFAULT 1,
    "comment" TEXT,
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trial_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trial_feedback" (
    "id" UUID NOT NULL,
    "trial_booking_id" UUID NOT NULL,
    "comment" TEXT NOT NULL,
    "recommendations" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "author_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trial_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trial_feedback_revisions" (
    "id" UUID NOT NULL,
    "feedback_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "comment" TEXT NOT NULL,
    "recommendations" TEXT,
    "reason" TEXT,
    "author_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_feedback_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_outbox_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" VARCHAR(48) NOT NULL,
    "lesson_id" UUID,
    "child_id" UUID,
    "payload" JSONB NOT NULL,
    "dedupe_key" VARCHAR(160) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumed_at" TIMESTAMPTZ(3),

    CONSTRAINT "schedule_outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lessons_origin_lesson_id_key" ON "lessons"("origin_lesson_id");

-- CreateIndex
CREATE INDEX "lessons_branch_id_date_idx" ON "lessons"("branch_id", "date");

-- CreateIndex
CREATE INDEX "lessons_hall_id_date_idx" ON "lessons"("hall_id", "date");

-- CreateIndex
CREATE INDEX "lessons_coach_id_date_idx" ON "lessons"("coach_id", "date");

-- CreateIndex
CREATE INDEX "lessons_group_id_date_idx" ON "lessons"("group_id", "date");

-- CreateIndex
CREATE INDEX "lessons_child_id_idx" ON "lessons"("child_id");

-- CreateIndex
CREATE INDEX "lessons_status_date_idx" ON "lessons"("status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_slot_id_date_key" ON "lessons"("slot_id", "date");

-- CreateIndex
CREATE INDEX "lesson_events_lesson_id_created_at_idx" ON "lesson_events"("lesson_id", "created_at");

-- CreateIndex
CREATE INDEX "school_holidays_organization_id_date_idx" ON "school_holidays"("organization_id", "date");

-- CreateIndex
CREATE INDEX "group_tariff_overrides_group_id_idx" ON "group_tariff_overrides"("group_id");

-- CreateIndex
CREATE INDEX "attendance_marks_child_id_lesson_id_idx" ON "attendance_marks"("child_id", "lesson_id");

-- CreateIndex
CREATE INDEX "attendance_marks_branch_id_idx" ON "attendance_marks"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_marks_lesson_id_child_id_key" ON "attendance_marks"("lesson_id", "child_id");

-- CreateIndex
CREATE INDEX "attendance_mark_changes_mark_id_created_at_idx" ON "attendance_mark_changes"("mark_id", "created_at");

-- CreateIndex
CREATE INDEX "attendance_mark_changes_child_id_created_at_idx" ON "attendance_mark_changes"("child_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_transfer_requests_result_lesson_id_key" ON "lesson_transfer_requests"("result_lesson_id");

-- CreateIndex
CREATE INDEX "lesson_transfer_requests_branch_id_status_idx" ON "lesson_transfer_requests"("branch_id", "status");

-- CreateIndex
CREATE INDEX "lesson_transfer_requests_lesson_id_idx" ON "lesson_transfer_requests"("lesson_id");

-- CreateIndex
CREATE INDEX "trial_bookings_child_id_created_at_idx" ON "trial_bookings"("child_id", "created_at");

-- CreateIndex
CREATE INDEX "trial_bookings_branch_id_created_at_idx" ON "trial_bookings"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "trial_bookings_lesson_id_idx" ON "trial_bookings"("lesson_id");

-- CreateIndex
CREATE INDEX "trial_bookings_coach_id_idx" ON "trial_bookings"("coach_id");

-- CreateIndex
CREATE UNIQUE INDEX "trial_feedback_trial_booking_id_key" ON "trial_feedback"("trial_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "trial_feedback_revisions_feedback_id_version_key" ON "trial_feedback_revisions"("feedback_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_outbox_events_dedupe_key_key" ON "schedule_outbox_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "schedule_outbox_events_kind_created_at_idx" ON "schedule_outbox_events"("kind", "created_at");

-- CreateIndex
CREATE INDEX "schedule_outbox_events_consumed_at_idx" ON "schedule_outbox_events"("consumed_at");

-- CreateIndex
CREATE UNIQUE INDEX "coaches_user_id_key" ON "coaches"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_source_key_key" ON "tasks"("source_key");

-- CreateIndex
CREATE INDEX "tasks_lesson_id_idx" ON "tasks"("lesson_id");

-- AddForeignKey
ALTER TABLE "coaches" ADD CONSTRAINT "coaches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_hall_id_branch_id_fkey" FOREIGN KEY ("hall_id", "branch_id") REFERENCES "halls"("id", "branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_coach_id_organization_id_fkey" FOREIGN KEY ("coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_group_id_branch_id_fkey" FOREIGN KEY ("group_id", "branch_id") REFERENCES "groups"("id", "branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "schedule_slots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_origin_lesson_id_fkey" FOREIGN KEY ("origin_lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_events" ADD CONSTRAINT "lesson_events_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_events" ADD CONSTRAINT "lesson_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_generation_state" ADD CONSTRAINT "schedule_generation_state_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_holidays" ADD CONSTRAINT "school_holidays_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_holidays" ADD CONSTRAINT "school_holidays_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_tariff_overrides" ADD CONSTRAINT "group_tariff_overrides_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_tariff_overrides" ADD CONSTRAINT "group_tariff_overrides_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_tariff_overrides" ADD CONSTRAINT "group_tariff_overrides_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_tariff_overrides" ADD CONSTRAINT "group_tariff_overrides_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_marks" ADD CONSTRAINT "attendance_marks_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_marks" ADD CONSTRAINT "attendance_marks_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "children"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_marks" ADD CONSTRAINT "attendance_marks_marked_by_id_fkey" FOREIGN KEY ("marked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_marks" ADD CONSTRAINT "attendance_marks_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_mark_changes" ADD CONSTRAINT "attendance_mark_changes_mark_id_fkey" FOREIGN KEY ("mark_id") REFERENCES "attendance_marks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_mark_changes" ADD CONSTRAINT "attendance_mark_changes_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_transfer_requests" ADD CONSTRAINT "lesson_transfer_requests_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_transfer_requests" ADD CONSTRAINT "lesson_transfer_requests_result_lesson_id_fkey" FOREIGN KEY ("result_lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_transfer_requests" ADD CONSTRAINT "lesson_transfer_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_transfer_requests" ADD CONSTRAINT "lesson_transfer_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_child_id_organization_id_fkey" FOREIGN KEY ("child_id", "organization_id") REFERENCES "children"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_responsible_user_id_fkey" FOREIGN KEY ("responsible_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_feedback" ADD CONSTRAINT "trial_feedback_trial_booking_id_fkey" FOREIGN KEY ("trial_booking_id") REFERENCES "trial_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_feedback" ADD CONSTRAINT "trial_feedback_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_feedback_revisions" ADD CONSTRAINT "trial_feedback_revisions_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "trial_feedback"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trial_feedback_revisions" ADD CONSTRAINT "trial_feedback_revisions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===========================================================================
-- Ручная часть миграции (ТЗ 2.1.18–2.1.27). Существующие данные не удаляются.
-- ===========================================================================

-- Версии шаблона: дата начала действия существующих слотов — дата создания в зоне филиала;
-- архивные слоты действуют по день, предшествующий архивации. Слоты и связи услуг не меняются.
UPDATE "schedule_slots" s
SET "effective_from" = (s."created_at" AT TIME ZONE b."time_zone")::date,
    "effective_to" = CASE
      WHEN s."archived_at" IS NULL THEN NULL
      ELSE GREATEST(
        (s."created_at" AT TIME ZONE b."time_zone")::date,
        (s."archived_at" AT TIME ZONE b."time_zone")::date - 1
      )
    END
FROM "branches" b
WHERE b."id" = s."branch_id";

ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_effective_check"
  CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from" - 1);

-- Занятия: время, вид, ребёнок, перенос.
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_time_check"
  CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute" AND "starts_at" < "ends_at");
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_regular_group_check"
  CHECK ("kind" <> 'REGULAR' OR "group_id" IS NOT NULL);
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_individual_child_check"
  CHECK ("kind" <> 'INDIVIDUAL' OR "child_id" IS NOT NULL);
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_origin_check"
  CHECK (("origin_lesson_id" IS NULL) = ("origin" IS NULL));
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_cancel_check"
  CHECK (("status" = 'CANCELLED') = ("cancel_kind" IS NOT NULL));

-- Единая проверка занятости (ТЗ 2.1.20, 2.1.22): зал и тренер не заняты двумя запланированными
-- занятиями одновременно. Интервал [начало, конец) — соседние занятия не конфликтуют. Ограничение
-- работает и при гонке двух администраторов (вторая транзакция получает ошибку).
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_hall_overlap_excl"
  EXCLUDE USING gist ("hall_id" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&)
  WHERE ("status" = 'SCHEDULED');
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_coach_overlap_excl"
  EXCLUDE USING gist ("coach_id" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&)
  WHERE ("status" = 'SCHEDULED');

-- История занятий, отметок и обратной связи — только добавление.
CREATE TRIGGER "lesson_events_no_update_delete" BEFORE UPDATE OR DELETE ON "lesson_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "attendance_mark_changes_no_update_delete" BEFORE UPDATE OR DELETE ON "attendance_mark_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "trial_feedback_revisions_no_update_delete" BEFORE UPDATE OR DELETE ON "trial_feedback_revisions"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_prevent_mutation"();
CREATE TRIGGER "attendance_marks_no_delete" BEFORE DELETE ON "attendance_marks"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "trial_bookings_no_delete" BEFORE DELETE ON "trial_bookings"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "trial_feedback_no_delete" BEFORE DELETE ON "trial_feedback"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "lesson_transfer_requests_no_delete" BEFORE DELETE ON "lesson_transfer_requests"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "group_tariff_overrides_no_delete" BEFORE DELETE ON "group_tariff_overrides"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "school_holidays_no_delete" BEFORE DELETE ON "school_holidays"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
CREATE TRIGGER "schedule_outbox_no_delete" BEFORE DELETE ON "schedule_outbox_events"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();
-- schedule_slots уже защищены триггером "schedule_slots_no_delete" (миграция enrollments_services).
CREATE TRIGGER "groups_no_delete" BEFORE DELETE ON "groups"
  FOR EACH ROW EXECUTE FUNCTION "prevent_delete"();

-- Одна действующая заявка на перенос занятия, одно действующее исключение тарифа,
-- одна активная запись ребёнка на занятие, один праздник на дату.
CREATE UNIQUE INDEX "lesson_transfer_requests_pending_uniq" ON "lesson_transfer_requests" ("lesson_id")
  WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "group_tariff_overrides_active_uniq" ON "group_tariff_overrides" ("group_id", "tariff_id")
  WHERE "revoked_at" IS NULL;
CREATE UNIQUE INDEX "trial_bookings_active_uniq" ON "trial_bookings" ("lesson_id", "child_id")
  WHERE "status" <> 'CANCELLED';
CREATE UNIQUE INDEX "school_holidays_active_uniq" ON "school_holidays" ("organization_id", "date")
  WHERE "archived_at" IS NULL;

ALTER TABLE "lesson_transfer_requests" ADD CONSTRAINT "lesson_transfer_requests_time_check"
  CHECK ("proposed_start_minute" >= 0 AND "proposed_end_minute" <= 1440 AND "proposed_start_minute" < "proposed_end_minute");
ALTER TABLE "trial_bookings" ADD CONSTRAINT "trial_bookings_attempt_check" CHECK ("attempt" >= 1);
ALTER TABLE "trial_feedback" ADD CONSTRAINT "trial_feedback_comment_check" CHECK (length(btrim("comment")) > 0);
ALTER TABLE "organization_task_settings" ADD CONSTRAINT "organization_task_settings_attendance_due_check"
  CHECK ("attendance_due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "organization_task_settings" ADD CONSTRAINT "organization_task_settings_trial_hours_check"
  CHECK ("trial_feedback_admin_hours" > 0 AND "trial_feedback_escalation_hours" >= "trial_feedback_admin_hours");
