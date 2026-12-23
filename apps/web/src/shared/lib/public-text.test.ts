import { describe, expect, it } from 'vitest';
import { ru } from '@/shared/i18n';
import { stripInternalCodes } from './public-text';
import { humanSourceLabel } from './source-label';

describe('stripInternalCodes', () => {
  it('убирает коды вопросов и ADR вместе со скобками', () => {
    expect(stripInternalCodes('Методика не утверждена (Q-FIN-OPIU-01/06)')).toBe(
      'Методика не утверждена',
    );
    expect(stripInternalCodes('Форма акта не определена (Q-FR-09).')).toBe(
      'Форма акта не определена.',
    );
    expect(stripInternalCodes('Расчёт — Q-AN-05.')).toBe('Расчёт.');
    expect(stripInternalCodes('По методике royalty-base-v1 (Q-FR-01a)')).toBe('По методике');
    expect(stripInternalCodes('Обычный текст (ТЗ 2.5.9)')).toBe('Обычный текст (ТЗ 2.5.9)');
  });
});

describe('humanSourceLabel', () => {
  it('переводит технические идентификаторы в человеческие названия', () => {
    expect(humanSourceLabel('KpiFinanceBlockService.finance:PAID', ru)).toBe('Оплаты');
    expect(humanSourceLabel('RoyaltyService.summary; RestrictedModeService.state', ru)).toBe(
      'Роялти и ограниченный режим',
    );
    expect(
      humanSourceLabel(
        'franchise_profiles, franchise_registration_documents, franchise_transfer_acts',
        ru,
      ),
    ).toBe('Профиль франчайзи и документы');
    expect(humanSourceLabel('AcademySummaryService.summary:totals', ru)).toBe('Академия');
    expect(humanSourceLabel('TrialsAnalyticsService.view:totals', ru)).toBe('Пробные занятия');
  });
  it('неизвестный идентификатор скрывается, русский текст остаётся', () => {
    expect(humanSourceLabel('UnknownThingService.run', ru)).toBeNull();
    expect(humanSourceLabel('Отметки посещаемости занятий периода', ru)).toBe(
      'Отметки посещаемости занятий периода',
    );
    expect(humanSourceLabel('', ru)).toBeNull();
  });
});
