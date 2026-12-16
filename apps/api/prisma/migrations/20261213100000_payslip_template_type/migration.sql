-- M4c payslip_template_type (docs/employees-payroll-delta.md, фаза B9; ТЗ 2.3.17).
-- Аддитивно: одно новое значение enum. Отдельной миграцией: новое значение нельзя использовать в той же
-- транзакции, где оно добавлено. Существующие данные не затрагиваются.
ALTER TYPE "document_template_type" ADD VALUE IF NOT EXISTS 'PAYSLIP';
