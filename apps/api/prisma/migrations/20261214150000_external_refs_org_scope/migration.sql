-- Связи «лид CRM ↔ ребёнок» уникальны в пределах организации (security review M2).
-- У каждой организации свой аккаунт amoCRM: ID лидов разных аккаунтов могут совпадать, поэтому
-- глобальная уникальность (source, entity_type, external_id) для CRM ошибочна.
--
-- Миграция аддитивная по данным: строки не удаляются и не изменяются, кроме заполнения новой колонки
-- organization_id для существующих CRM-связей (организация берётся из карточки ребёнка).
-- Единственный DROP — глобальный уникальный индекс, который в этой же миграции заменяется
-- эквивалентным частичным индексом для всех источников, кроме CRM (поведение импорта «Зеро» не меняется),
-- и частичным индексом с organization_id для CRM.

-- AlterTable
ALTER TABLE "external_references" ADD COLUMN "organization_id" UUID;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "external_references_organization_id_idx" ON "external_references"("organization_id");

-- Backfill: существующие CRM-связи получают организацию ребёнка.
UPDATE "external_references" er
SET "organization_id" = c."organization_id"
FROM "children" c
WHERE er."source" = 'amocrm'
  AND er."entity_type" = 'child'
  AND er."entity_id" = c."id"
  AND er."organization_id" IS NULL;

-- Замена глобальной уникальности (данные сохраняются).
DROP INDEX "external_references_source_entity_type_external_id_key";

-- Не-CRM источники (импорт): прежняя уникальность (source, entity_type, external_id).
CREATE UNIQUE INDEX "external_references_source_entity_type_external_id_key"
  ON "external_references"("source", "entity_type", "external_id")
  WHERE "source" <> 'amocrm';

-- CRM: уникальность в пределах организации. NULLS NOT DISTINCT — строки без организации (исторические,
-- если ребёнок не найден) не дублируются между собой.
CREATE UNIQUE INDEX "external_references_crm_org_key"
  ON "external_references"("source", "entity_type", "external_id", "organization_id") NULLS NOT DISTINCT
  WHERE "source" = 'amocrm';

-- Новые CRM-связи обязаны иметь организацию. NOT VALID: исторические строки без организации не блокируют
-- миграцию; проверка действует для всех новых INSERT/UPDATE.
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_crm_org_check"
  CHECK ("source" <> 'amocrm' OR "organization_id" IS NOT NULL) NOT VALID;
