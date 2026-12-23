import type {
  FranchiseBankDetails,
  FranchiseBranchDraft,
  FranchiseContactPerson,
  FranchiseRegistrationStep,
} from '@izumrud/shared';
import { isValidTimeZone } from '../franchise-scope.js';

export interface RegistrationDraftData {
  legalForm: string | null;
  legalName: string | null;
  bin: string | null;
  head: FranchiseContactPerson | null;
  contacts: FranchiseContactPerson[];
  branches: FranchiseBranchDraft[];
  bank: FranchiseBankDetails | null;
  packageVersionId: string | null;
}

/**
 * Незаполненные обязательные шаги (ТЗ 2.5.9: реквизиты компании, руководитель, контактные лица, филиалы с
 * адресами, банковские реквизиты, пакет). Лицензии — «при необходимости», документы — Q-FR-08: не обязательны.
 */
export function missingRegistrationSteps(d: RegistrationDraftData): FranchiseRegistrationStep[] {
  const missing: FranchiseRegistrationStep[] = [];
  if (!d.legalForm || !d.legalName || !d.bin) missing.push('company');
  if (!d.head?.fullName) missing.push('head');
  if (d.contacts.length === 0) missing.push('contacts');
  if (d.branches.length === 0) missing.push('branches');
  if (!d.bank) missing.push('bank');
  if (!d.packageVersionId) missing.push('package');
  return missing;
}

/** Ошибки целостности списка филиалов: дубли названий (без учёта регистра) и неверная зона. */
export function branchDraftIssues(branches: readonly FranchiseBranchDraft[]): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const b of branches) {
    const key = b.name.trim().toLowerCase();
    if (seen.has(key)) issues.push(`Дубликат названия филиала: ${b.name}`);
    seen.add(key);
    if (b.timeZone && !isValidTimeZone(b.timeZone))
      issues.push(`Неизвестный часовой пояс: ${b.timeZone}`);
  }
  return issues;
}
