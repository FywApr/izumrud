-- Явный признак временного пароля вместо маркера password_changed_at = 1970-01-01 (B2 -> B4).
-- Аддитивно: новая колонка с DEFAULT false; существующие маркированные строки переносятся в флаг.
ALTER TABLE "users" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;

UPDATE "users"
   SET "must_change_password" = true
 WHERE "password_changed_at" = TIMESTAMPTZ '1970-01-01 00:00:00+00';
-- Маркер в password_changed_at не стираем (без разрушающих изменений данных);
-- код его больше не читает, реальная смена пароля перезапишет значение.
