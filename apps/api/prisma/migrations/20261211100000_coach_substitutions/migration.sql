-- M3 coach_substitutions (docs/employees-payroll-delta.md §3.2, фаза B3; ТЗ 2.3.5).
-- Только аддитивные изменения: две новые таблицы и enum. Существующие данные не затрагиваются.
-- Денег нет: формула суммы замены не утверждена (Q-PAY-04).

-- CreateEnum
CREATE TYPE "coach_substitution_status" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');

-- CreateTable
CREATE TABLE "coach_substitutions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "replaced_coach_id" UUID NOT NULL,
    "substitute_coach_id" UUID NOT NULL,
    "basis" VARCHAR(500) NOT NULL,
    "status" "coach_substitution_status" NOT NULL DEFAULT 'PENDING',
    "substitute_confirmed_at" TIMESTAMPTZ(3),
    "substitute_confirmed_by_id" UUID,
    "methodist_confirmed_at" TIMESTAMPTZ(3),
    "methodist_confirmed_by_id" UUID,
    "confirmed_at" TIMESTAMPTZ(3),
    "payroll_eligible" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(1000),
    "request_key" VARCHAR(100),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coach_substitutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coach_substitution_events" (
    "id" UUID NOT NULL,
    "substitution_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "from_status" "coach_substitution_status",
    "to_status" "coach_substitution_status",
    "reason" VARCHAR(1000),
    "data" JSONB,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coach_substitution_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coach_substitutions_request_key_key" ON "coach_substitutions"("request_key");

-- CreateIndex
CREATE INDEX "coach_substitutions_branch_id_status_idx" ON "coach_substitutions"("branch_id", "status");

-- CreateIndex
CREATE INDEX "coach_substitutions_lesson_id_idx" ON "coach_substitutions"("lesson_id");

-- CreateIndex
CREATE INDEX "coach_substitutions_substitute_coach_id_status_idx" ON "coach_substitutions"("substitute_coach_id", "status");

-- CreateIndex
CREATE INDEX "coach_substitutions_replaced_coach_id_status_idx" ON "coach_substitutions"("replaced_coach_id", "status");

-- CreateIndex
CREATE INDEX "coach_substitutions_confirmed_at_idx" ON "coach_substitutions"("confirmed_at");

-- CreateIndex
CREATE INDEX "coach_substitution_events_substitution_id_created_at_idx" ON "coach_substitution_events"("substitution_id", "created_at");

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_branch_id_organization_id_fkey" FOREIGN KEY ("branch_id", "organization_id") REFERENCES "branches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_replaced_coach_id_organization_id_fkey" FOREIGN KEY ("replaced_coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_substitute_coach_id_organization_id_fkey" FOREIGN KEY ("substitute_coach_id", "organization_id") REFERENCES "coaches"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_substitute_confirmed_by_id_fkey" FOREIGN KEY ("substitute_confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_methodist_confirmed_by_id_fkey" FOREIGN KEY ("methodist_confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitutions" ADD CONSTRAINT "coach_substitutions_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitution_events" ADD CONSTRAINT "coach_substitution_events_substitution_id_fkey" FOREIGN KEY ("substitution_id") REFERENCES "coach_substitutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coach_substitution_events" ADD CONSTRAINT "coach_substitution_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ===== Ручные ограничения (CHECK / UNIQUE WHERE / триггеры) =====

-- Не более одной действующей (не отменённой) замены на занятие.
CREATE UNIQUE INDEX "coach_substitutions_one_active_per_lesson_key"
  ON "coach_substitutions" ("lesson_id")
  WHERE "status" <> 'CANCELLED';

ALTER TABLE "coach_substitutions"
  ADD CONSTRAINT "coach_substitutions_coaches_differ_check"
    CHECK ("replaced_coach_id" <> "substitute_coach_id"),
  ADD CONSTRAINT "coach_substitutions_basis_check"
    CHECK (length(btrim("basis")) > 0),
  -- Подтверждена только при обеих отметках (замещающий + методист).
  ADD CONSTRAINT "coach_substitutions_confirmed_check"
    CHECK ("status" <> 'CONFIRMED' OR (
      "substitute_confirmed_at" IS NOT NULL
      AND "methodist_confirmed_at" IS NOT NULL
      AND "confirmed_at" IS NOT NULL
      AND "payroll_eligible"
    )),
  ADD CONSTRAINT "coach_substitutions_payroll_eligible_check"
    CHECK (NOT "payroll_eligible" OR "status" = 'CONFIRMED'),
  ADD CONSTRAINT "coach_substitutions_cancelled_check"
    CHECK (
      ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND length(btrim("cancel_reason")) > 0)
      OR ("status" <> 'CANCELLED' AND "cancelled_at" IS NULL)
    ),
  -- Методист и замещающий — разные люди.
  ADD CONSTRAINT "coach_substitutions_approvers_differ_check"
    CHECK (
      "substitute_confirmed_by_id" IS NULL OR "methodist_confirmed_by_id" IS NULL
      OR "substitute_confirmed_by_id" <> "methodist_confirmed_by_id"
    );

-- Защита от правок без истории: ключевые поля неизменны; после подтверждения/отмены запись
-- только для чтения (кроме обнуления ссылок на пользователей при их удалении); отметки
-- подтверждения не снимаются и не переписываются; удаление запрещено.
CREATE OR REPLACE FUNCTION "coach_substitutions_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'coach_substitutions: удаление запрещено (используйте отмену с причиной)';
  END IF;
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id"
     OR NEW."lesson_id" IS DISTINCT FROM OLD."lesson_id"
     OR NEW."replaced_coach_id" IS DISTINCT FROM OLD."replaced_coach_id"
     OR NEW."substitute_coach_id" IS DISTINCT FROM OLD."substitute_coach_id"
     OR NEW."basis" IS DISTINCT FROM OLD."basis"
     OR NEW."request_key" IS DISTINCT FROM OLD."request_key"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'coach_substitutions: занятие, тренеры и основание неизменяемы (отмените и создайте новую замену)';
  END IF;
  IF OLD."status" IN ('CONFIRMED', 'CANCELLED') THEN
    IF (to_jsonb(NEW) - 'updated_at' - 'created_by_id' - 'substitute_confirmed_by_id'
          - 'methodist_confirmed_by_id' - 'cancelled_by_id')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'updated_at' - 'created_by_id' - 'substitute_confirmed_by_id'
          - 'methodist_confirmed_by_id' - 'cancelled_by_id') THEN
      RAISE EXCEPTION 'coach_substitutions: подтверждённая или отменённая замена доступна только для чтения';
    END IF;
  END IF;
  IF OLD."substitute_confirmed_at" IS NOT NULL
     AND NEW."substitute_confirmed_at" IS DISTINCT FROM OLD."substitute_confirmed_at" THEN
    RAISE EXCEPTION 'coach_substitutions: отметка замещающего не изменяется';
  END IF;
  IF OLD."methodist_confirmed_at" IS NOT NULL
     AND NEW."methodist_confirmed_at" IS DISTINCT FROM OLD."methodist_confirmed_at" THEN
    RAISE EXCEPTION 'coach_substitutions: отметка методиста не изменяется';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "coach_substitutions_guard_trg" BEFORE UPDATE OR DELETE ON "coach_substitutions"
  FOR EACH ROW EXECUTE FUNCTION "coach_substitutions_guard"();

-- История замены — append-only.
CREATE OR REPLACE FUNCTION "coach_substitution_events_append_only"() RETURNS trigger AS $$
BEGIN
  -- SET NULL по actor_id при удалении пользователя разрешён; прочие изменения — нет.
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'actor_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'actor_id')
     AND NEW."actor_id" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'coach_substitution_events: история замены неизменяема';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "coach_substitution_events_append_only_trg" BEFORE UPDATE OR DELETE ON "coach_substitution_events"
  FOR EACH ROW EXECUTE FUNCTION "coach_substitution_events_append_only"();
