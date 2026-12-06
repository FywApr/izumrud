-- Замечания 30.11.2026, п. 6 (QA F2): время ребёнка задаётся парой — либо оба поля, либо ни одного.
ALTER TABLE "child_service_condition_slots"
  ADD CONSTRAINT "child_service_condition_slots_child_time_pair_check"
  CHECK (("child_start_minute" IS NULL) = ("child_end_minute" IS NULL));
