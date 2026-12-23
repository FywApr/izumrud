-- Security-ревью 22.12: методика рейтинга, применённая при завершении аудита (аддитивно, NULL допустим).
ALTER TABLE "checklist_runs" ADD COLUMN "methodology_id" UUID;
ALTER TABLE "checklist_runs"
  ADD CONSTRAINT "checklist_runs_methodology_id_fkey"
  FOREIGN KEY ("methodology_id") REFERENCES "audit_rating_methodologies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "checklist_runs_methodology_id_idx" ON "checklist_runs"("methodology_id") WHERE "methodology_id" IS NOT NULL;

-- Идемпотентность создания акта передачи: необязательный requestKey, уникальный в организации.
ALTER TABLE "franchise_transfer_acts" ADD COLUMN "request_key" VARCHAR(100);
CREATE UNIQUE INDEX "franchise_transfer_acts_org_request_key_key"
  ON "franchise_transfer_acts"("organization_id", "request_key") WHERE "request_key" IS NOT NULL;
