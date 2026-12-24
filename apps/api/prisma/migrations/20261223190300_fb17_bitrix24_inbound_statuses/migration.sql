-- Б2 (Bitrix24): статусы обработки входящих событий расширяются (PROCESSING, FAILED_RETRY).
-- Набор значений только увеличивается: прежние строки (RECEIVED/PROCESSED/IGNORED/FAILED) остаются допустимыми.
ALTER TABLE "integration_inbound_events" DROP CONSTRAINT "integration_inbound_events_status_chk";
ALTER TABLE "integration_inbound_events"
  ADD CONSTRAINT "integration_inbound_events_status_chk"
    CHECK ("status" IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED_RETRY', 'FAILED'));

-- Итог обработки (Б2): допустимые значения.
ALTER TABLE "integration_inbound_events"
  ADD CONSTRAINT "integration_inbound_events_result_action_chk"
    CHECK ("result_action" IS NULL OR "result_action" IN ('CREATED', 'UPDATED', 'LINKED', 'SKIPPED'));
