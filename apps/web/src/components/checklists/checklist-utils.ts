import type {
  ChecklistRunStatus,
  ChecklistVerdict,
  FindingSeverity,
  FindingStatus,
} from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import type { AnswerInput, RunAnswerView } from '@/shared/api/checklists-api';
import { toApiError } from '@/shared/api/errors';

export const RUN_STATUS_TONE: Record<ChecklistRunStatus, StatusTone> = {
  IN_PROGRESS: 'info',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
};

export const SEVERITY_TONE: Record<FindingSeverity, StatusTone> = {
  MINOR: 'neutral',
  MAJOR: 'warning',
  CRITICAL: 'danger',
};

export const FINDING_STATUS_TONE: Record<FindingStatus, StatusTone> = {
  OPEN: 'danger',
  FIXED: 'success',
  ACCEPTED: 'info',
};

export const VERDICT_TONE: Record<ChecklistVerdict, StatusTone> = {
  PASS: 'success',
  FAIL: 'danger',
  NOT_APPLICABLE: 'neutral',
};

export const checklistKeys = {
  all: ['checklists'] as const,
  templates: ['checklists', 'templates'] as const,
  template: (id: string) => ['checklists', 'template', id] as const,
  templateVersion: (id: string, version: number) =>
    ['checklists', 'template', id, 'version', version] as const,
  assignments: (id: string) => ['checklists', 'template', id, 'assignments'] as const,
  runs: ['checklists', 'runs'] as const,
  run: (kind: string, id: string) => ['checklists', 'run', kind, id] as const,
  findings: ['checklists', 'findings'] as const,
  auditSummary: ['checklists', 'audit-summary'] as const,
  standards: ['checklists', 'standards'] as const,
  standard: (id: string) => ['checklists', 'standard', id] as const,
};

/** Полный ответ на пункт для PUT: значения текущего ответа + изменение (сервер заменяет значение целиком). */
export function answerPayload(
  current: RunAnswerView | null,
  patch: Partial<AnswerInput> = {},
): AnswerInput {
  return {
    valueBool: current?.valueBool ?? null,
    valueText: current?.valueText ?? null,
    valueDate: current?.valueDate ?? null,
    valueOption: current?.valueOption ?? null,
    comment: current?.comment ?? null,
    verdict: current?.verdict ?? null,
    // Отметка «подтверждаю» сохраняется, пока её не снимут явно; изображение росчерка — отдельный файл.
    signature: current?.signature?.kind === 'ACKNOWLEDGEMENT' ? 'ACKNOWLEDGEMENT' : null,
    ...patch,
  };
}

export interface ItemIssues {
  /** Ошибки по идентификатору пункта (`items.<id>` в details сервера). */
  byItem: Record<string, string[]>;
  /** Прочие сообщения сервера (не привязанные к пункту). */
  general: string[];
}

/** Разбор ошибки завершения: сервер перечисляет незаполненные пункты в `details[].field = items.<id>`. */
export function parseItemIssues(error: unknown): ItemIssues {
  const out: ItemIssues = { byItem: {}, general: [] };
  if (!error) return out;
  const e = toApiError(error);
  for (const d of e.details ?? []) {
    const match = /^items\.([0-9a-f-]{36})$/i.exec(d.field);
    if (match?.[1]) (out.byItem[match[1]] ??= []).push(...d.messages);
    else out.general.push(...d.messages);
  }
  if (out.general.length === 0 && Object.keys(out.byItem).length === 0 && e.message)
    out.general.push(e.message);
  return out;
}

/** Имя файла для сохранения подписи, нарисованной на холсте. */
export const SIGNATURE_FILE_NAME = 'signature.png';

/** Корректна ли дата YYYY-MM-DD (для ограничений форм). */
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
