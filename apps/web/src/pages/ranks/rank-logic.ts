import type { RankChildSearchScope, RankOverrideKey } from '@izumrud/shared';
import { z } from 'zod';
import { ApiError } from '@/shared/api/errors';
import type { RankDecisionInput } from '@/shared/api/ranks-api';
import type { Messages } from '@/shared/i18n';

/** Дата ГГГГ-ММ-ДД (или ISO) → «дд.мм.гггг»; без часового пояса, как хранится в API. */
export function rankDate(value: string | null | undefined): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : '—';
}

/** 409 TEMPLATE_NOT_UPLOADED: шаблон заявления или ходатайства отсутствует. */
export function isTemplateMissing(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 409 && error.code === 'TEMPLATE_NOT_UPLOADED'
  );
}

/** 400 с перечнем незаполненных полей при формировании документов. */
export function missingFieldsMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null;
  const issue = error.details?.find((d) => d.field === 'fields');
  return issue?.messages[0] ?? null;
}

/** Только значимые ручные значения: пустая строка снимает override, если он был. */
export function diffFields(
  form: Record<string, string>,
  current: Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(form)) {
    const value = raw.trim();
    if (value !== (current[key] ?? '')) out[key] = value;
  }
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Решение по ребёнку: «Разряд присвоен» — разряд и дата, «Отказ» — причина (ТЗ 2.3.7). */
export function decisionSchema(m: Messages['ranks']['decision']) {
  return z
    .object({
      outcome: z.enum(['RANK_ASSIGNED', 'REJECTED']),
      assignedRank: z.string().trim().max(100),
      decidedOn: z.string(),
      comment: z.string().trim().max(1000),
    })
    .superRefine((v, ctx) => {
      if (v.outcome === 'RANK_ASSIGNED') {
        if (!v.assignedRank)
          ctx.addIssue({ code: 'custom', path: ['assignedRank'], message: m.assignedRankRequired });
        if (!DATE.test(v.decidedOn))
          ctx.addIssue({ code: 'custom', path: ['decidedOn'], message: m.decidedOnRequired });
      } else if (!v.comment) {
        ctx.addIssue({ code: 'custom', path: ['comment'], message: m.commentRequired });
      }
    });
}
export type DecisionValues = z.infer<ReturnType<typeof decisionSchema>>;

export function toDecisionInput(v: DecisionValues): RankDecisionInput {
  return v.outcome === 'RANK_ASSIGNED'
    ? {
        outcome: 'RANK_ASSIGNED',
        assignedRank: v.assignedRank,
        decidedOn: v.decidedOn,
        ...(v.comment ? { comment: v.comment } : {}),
      }
    : { outcome: 'REJECTED', comment: v.comment };
}

export interface DraftItem {
  childId: string;
  childName: string;
  childCode: string;
  birthDate: string;
  competitionName: string;
  competitionDate: string;
  result: string;
  requestedRank: string;
  notes: string;
}

/** Для отправки обязательны соревнование, результат и запрашиваемый разряд (проверяет и сервер). */
export function incompleteItems(items: DraftItem[]): Set<string> {
  return new Set(
    items
      .filter((i) => !i.competitionName.trim() || !i.result.trim() || !i.requestedRank.trim())
      .map((i) => i.childId),
  );
}

export const ITEM_FIELD_KEYS = [
  'child.fullName',
  'child.birthDate',
  'rank.competition',
  'rank.competitionDate',
  'rank.result',
  'rank.requested',
  'rank.notes',
] as const satisfies readonly RankOverrideKey[];

/**
 * Поиск детей для заявки: общий ключ кэша для выбора детей и проверки «учётная запись связана с тренером»
 * (сервер отвечает 403 «Учётная запись не связана с тренером», если тренера нет).
 */
export const childSearchQueryKey = (scope: RankChildSearchScope, q: string) =>
  ['ranks', 'children-search', scope, q] as const;
