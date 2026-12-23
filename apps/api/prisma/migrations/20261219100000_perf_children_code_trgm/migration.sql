-- Оптимизация после масштабного теста (19.12.2026). Аддитивная: только индекс.
-- Поиск детей по коду (`code LIKE '%X%'`, ТЗ 2.1.1) вместе с trigram-индексом ФИО даёт BitmapOr вместо
-- последовательного сканирования 50 000 карточек. pg_trgm создан миграцией 20261116212802_children_parents.
CREATE INDEX IF NOT EXISTS "children_code_trgm_idx" ON "children" USING GIN ("code" gin_trgm_ops);
