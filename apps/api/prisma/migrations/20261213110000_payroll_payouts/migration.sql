-- M7b payroll_payouts (фаза B9, ТЗ 2.3.12, 2.3.16; docs/employees-payroll-delta.md §3.4).
-- Только добавление: тип, таблица, индексы, триггеры. Существующие данные не затрагиваются.
-- Единственное касание существующей таблицы — уникальный индекс (id, organization_id) на payroll_statements
-- (нужен для составного внешнего ключа выплат; строки не меняются).

-- CreateEnum
CREATE TYPE "payroll_payout_kind" AS ENUM ('PAYOUT', 'REVERSAL');

-- CreateIndex
CREATE UNIQUE INDEX "payroll_statements_id_organization_id_key" ON "payroll_statements"("id", "organization_id");

-- CreateTable
CREATE TABLE "payroll_payouts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "kind" "payroll_payout_kind" NOT NULL DEFAULT 'PAYOUT',
    "amount" DECIMAL(14,2) NOT NULL,
    "paid_on" DATE NOT NULL,
    "method" VARCHAR(60) NOT NULL,
    "reference" VARCHAR(120),
    "reason" TEXT,
    "reverses_id" UUID,
    "request_key" VARCHAR(80) NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_payouts_request_key_key" ON "payroll_payouts"("request_key");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_payouts_reverses_id_key" ON "payroll_payouts"("reverses_id");

-- CreateIndex
CREATE INDEX "payroll_payouts_statement_id_created_at_idx" ON "payroll_payouts"("statement_id", "created_at");

-- CreateIndex
CREATE INDEX "payroll_payouts_organization_id_paid_on_idx" ON "payroll_payouts"("organization_id", "paid_on");

-- AddForeignKey
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_statement_id_organization_id_fkey" FOREIGN KEY ("statement_id", "organization_id") REFERENCES "payroll_statements"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "payroll_payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Ограничения целостности
-- ============================================================================
-- Выплата > 0, отмена < 0 (отдельная запись, исходная не меняется); отмена ссылается на выплату и имеет причину.
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_kind_amount_chk"
  CHECK (("kind" = 'PAYOUT' AND "amount" > 0 AND "reverses_id" IS NULL)
      OR ("kind" = 'REVERSAL' AND "amount" < 0 AND "reverses_id" IS NOT NULL));
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_reversal_reason_chk"
  CHECK ("kind" = 'PAYOUT' OR length(btrim(coalesce("reason", ''))) > 0);
ALTER TABLE "payroll_payouts" ADD CONSTRAINT "payroll_payouts_method_chk"
  CHECK (length(btrim("method")) > 0);

-- Вставка: блокирует ведомость (сериализует конкурентные выплаты), проверяет период и сумму.
--  * ведомость принадлежит актуальному запуску периода в статусе APPROVED (утверждение выплат не создаёт;
--    в PAID выплаты и отмены больше не принимаются);
--  * Σ действующих операций после вставки: 0 ≤ Σ ≤ «К выплате» (ТЗ 2.3.12);
--  * отмена: исходная — выплата той же ведомости, сумма отмены = −сумма выплаты, повторной отмены нет (UNIQUE).
CREATE OR REPLACE FUNCTION payroll_payouts_guard() RETURNS trigger AS $$
DECLARE
  st_net numeric(14,2);
  st_run uuid;
  st_org uuid;
  per_status payroll_period_status;
  per_run uuid;
  total numeric(14,2);
  orig record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Выплаты только для добавления: изменение и удаление запрещены (используйте отмену с причиной)'
      USING ERRCODE = '23514';
  END IF;
  SELECT s.net, s.run_id, s.organization_id INTO st_net, st_run, st_org
    FROM payroll_statements s WHERE s.id = NEW.statement_id FOR UPDATE;
  IF NOT FOUND OR st_org <> NEW.organization_id THEN
    RAISE EXCEPTION 'Ведомость не найдена' USING ERRCODE = '23514';
  END IF;
  SELECT p.status, p.current_run_id INTO per_status, per_run
    FROM payroll_runs r JOIN payroll_periods p ON p.id = r.period_id WHERE r.id = st_run;
  IF per_status IS DISTINCT FROM 'APPROVED' OR per_run IS DISTINCT FROM st_run THEN
    RAISE EXCEPTION 'Выплаты принимаются только по ведомости актуального расчёта утверждённого периода'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'REVERSAL' THEN
    SELECT o.statement_id, o.kind, o.amount INTO orig FROM payroll_payouts o WHERE o.id = NEW.reverses_id;
    IF NOT FOUND OR orig.kind <> 'PAYOUT' OR orig.statement_id <> NEW.statement_id
       OR NEW.amount <> -orig.amount THEN
      RAISE EXCEPTION 'Отмена должна ссылаться на выплату той же ведомости на ту же сумму'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT coalesce(sum(amount), 0) + NEW.amount INTO total FROM payroll_payouts WHERE statement_id = NEW.statement_id;
  IF total < 0 OR total > st_net THEN
    RAISE EXCEPTION 'Сумма выплат по ведомости не может превышать «К выплате»' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "payroll_payouts_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_payouts"
  FOR EACH ROW EXECUTE FUNCTION payroll_payouts_guard();
