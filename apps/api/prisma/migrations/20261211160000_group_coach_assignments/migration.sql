-- M6 group_coach_assignments (docs/employees-payroll-delta.md §4, фаза B6; ТЗ 2.3.10).
-- История тренеров группы: нужна, чтобы отнести фактическую оплату к тренеру на дату начисления
-- (child_service_conditions.coach_id при смене тренера группы не обновляется).
-- Только аддитивные изменения: новый enum и новая таблица. Существующие таблицы и данные не
-- затрагиваются; DROP/TRUNCATE нет. Данные заполняются идемпотентной командой backfill
-- (payroll:backfill-group-coaches), а не миграцией: восстановление из outbox — эвристика и требует отчёта сверки.

-- CreateEnum
CREATE TYPE "group_coach_assignment_source" AS ENUM ('CREATED', 'CHANGED', 'BACKFILL_CURRENT', 'BACKFILL_OUTBOX', 'BACKFILL_UNCERTAIN');

-- CreateTable
CREATE TABLE "group_coach_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "coach_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "source" "group_coach_assignment_source" NOT NULL,
    "uncertain" BOOLEAN NOT NULL DEFAULT false,
    "note" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_coach_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "group_coach_assignments_group_id_valid_from_idx" ON "group_coach_assignments"("group_id", "valid_from");

-- CreateIndex
CREATE INDEX "group_coach_assignments_coach_id_valid_from_idx" ON "group_coach_assignments"("coach_id", "valid_from");

-- CreateIndex
CREATE INDEX "group_coach_assignments_organization_id_idx" ON "group_coach_assignments"("organization_id");

-- AddForeignKey
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_coach_id_fkey" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- Ограничения целостности (вручную)
-- ============================================================================
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_valid_range_chk"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- Интервалы одной группы не пересекаются (btree_gist подключён в init); период включительный.
ALTER TABLE "group_coach_assignments" ADD CONSTRAINT "group_coach_assignments_no_overlap"
  EXCLUDE USING gist ("group_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);

-- Не более одного действующего (открытого) тренера на группу.
CREATE UNIQUE INDEX "group_coach_assignments_one_open_uq" ON "group_coach_assignments"("group_id")
  WHERE "valid_to" IS NULL;

-- ============================================================================
-- Неизменяемость: DELETE запрещён; UPDATE — закрытие интервала (valid_to, один раз) и замена тренера
-- в ещё не начавшемся «сегодняшнем» открытом интервале (смена тренера дважды в один день не создаёт
-- интервал нулевой длины). Остальные поля неизменяемы.
-- ============================================================================
CREATE OR REPLACE FUNCTION group_coach_assignments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'История тренеров группы не удаляется' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - 'valid_to' - 'coach_id' - 'source' - 'note') IS DISTINCT FROM
     (to_jsonb(OLD) - 'valid_to' - 'coach_id' - 'source' - 'note') THEN
    RAISE EXCEPTION 'Запись истории тренеров группы неизменяема: создайте новую' USING ERRCODE = '23514';
  END IF;
  IF OLD."valid_to" IS NOT NULL AND NEW."valid_to" IS DISTINCT FROM OLD."valid_to" THEN
    RAISE EXCEPTION 'Закрытый интервал не изменяется' USING ERRCODE = '23514';
  END IF;
  IF NEW."coach_id" IS DISTINCT FROM OLD."coach_id"
     AND (OLD."valid_to" IS NOT NULL OR OLD."valid_from" < (now() AT TIME ZONE 'UTC')::date) THEN
    RAISE EXCEPTION 'Тренер в начавшемся интервале не заменяется: закройте интервал и создайте новый'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "group_coach_assignments_guard_trg" BEFORE UPDATE OR DELETE ON "group_coach_assignments"
  FOR EACH ROW EXECUTE FUNCTION group_coach_assignments_guard();
