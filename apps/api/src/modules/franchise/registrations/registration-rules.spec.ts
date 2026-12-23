import { describe, expect, it } from 'vitest';
import { branchDraftIssues, missingRegistrationSteps } from './registration-rules.js';

const full = {
  legalForm: 'TOO',
  legalName: 'ТОО Тест',
  bin: '123456789012',
  head: { fullName: 'Иванов Иван' },
  contacts: [{ fullName: 'Петров Пётр' }],
  branches: [{ name: 'Ф1', city: 'Алматы', address: 'ул. 1' }],
  bank: { bankName: 'Банк', bik: 'TESTKZKX', iban: 'KZ00TEST0000000000' },
  packageVersionId: 'v1',
};

describe('registration rules', () => {
  it('полная заявка не имеет незаполненных шагов; лицензии и документы не обязательны', () => {
    expect(missingRegistrationSteps(full)).toEqual([]);
  });
  it('перечисляет пропущенные шаги по порядку ТЗ', () => {
    expect(
      missingRegistrationSteps({
        ...full,
        legalName: null,
        contacts: [],
        bank: null,
        packageVersionId: null,
      }),
    ).toEqual(['company', 'contacts', 'bank', 'package']);
  });
  it('ловит дубли названий филиалов и неверный часовой пояс', () => {
    const issues = branchDraftIssues([
      { name: 'Центр', city: 'А', address: 'а' },
      { name: ' центр ', city: 'А', address: 'б', timeZone: 'Mars/Base' },
    ]);
    expect(issues).toHaveLength(2);
  });
});
