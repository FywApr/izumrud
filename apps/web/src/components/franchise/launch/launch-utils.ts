import type { LaunchStageStatus } from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import { toApiError } from '@/shared/api/errors';

export const launchKeys = {
  all: ['franchise', 'launch'] as const,
  overview: (page: number, pageSize: number) =>
    ['franchise', 'launch', 'overview', page, pageSize] as const,
  path: (organizationId: string) => ['franchise', 'launch', 'path', organizationId] as const,
  stage: (id: string) => ['franchise', 'launch', 'stage', id] as const,
  candidates: (organizationId: string) =>
    ['franchise', 'launch', 'candidates', organizationId] as const,
};

export const fulfillmentKeys = {
  all: ['franchise', 'fulfillment'] as const,
  summary: (organizationId: string) =>
    ['franchise', 'fulfillment', 'summary', organizationId] as const,
  deliveries: (organizationId: string, page: number) =>
    ['franchise', 'fulfillment', 'deliveries', organizationId, page] as const,
  changes: (organizationId: string) =>
    ['franchise', 'fulfillment', 'changes', organizationId] as const,
  acts: (organizationId: string) => ['franchise', 'fulfillment', 'acts', organizationId] as const,
  items: (versionId: string) => ['franchise', 'package-items', versionId] as const,
};

export const STAGE_STATUS_TONE: Record<LaunchStageStatus, StatusTone> = {
  NOT_STARTED: 'neutral',
  IN_PROGRESS: 'info',
  IN_REVIEW: 'warning',
  AGREED: 'info',
  COMPLETED: 'success',
};

export const isRestrictedError = (error: unknown): boolean =>
  Boolean(error) && toApiError(error).code === 'FRANCHISE_RESTRICTED';

export const isForbidden = (error: unknown): boolean =>
  Boolean(error) && toApiError(error).status === 403;

export const isConflict = (error: unknown): boolean =>
  Boolean(error) && toApiError(error).status === 409;

/** Строка YYYY-MM-DD → допустимая дата. */
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const QUANTITY_RE = /^\d{1,9}([.,]\d{1,3})?$/;
export const SIGNED_QUANTITY_RE = /^-?\d{1,9}([.,]\d{1,3})?$/;

export const isPositiveQuantity = (v: string) => QUANTITY_RE.test(v) && /[1-9]/.test(v);

/** Ключ идемпотентности одной отправки формы (создаётся один раз на открытие диалога). */
export function newRequestKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `rk-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}
