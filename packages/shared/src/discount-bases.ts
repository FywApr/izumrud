import type { DiscountType } from './enrollments.js';

/**
 * Основание скидки в профиле ребёнка (С1, Доработки 17.12.2026). Хранится у ребёнка (Q-FB17-20), версионируется.
 * «Семейная» в профиле не хранится: определяется автоматически по общему родителю (С2).
 */
export const DISCOUNT_BASIS_TYPES = ['LARGE_FAMILY', 'OTHER', 'SPECIAL'] as const;
export type DiscountBasisType = (typeof DISCOUNT_BASIS_TYPES)[number];

/** Текущее состояние основания на сегодня (зона Asia/Almaty). */
export const DISCOUNT_BASIS_STATUSES = [
  'ACTIVE',
  'NOT_STARTED',
  'EXPIRED',
  'DOCUMENT_MISSING',
  'DOCUMENT_EXPIRED',
  'ARCHIVED',
] as const;
export type DiscountBasisStatus = (typeof DISCOUNT_BASIS_STATUSES)[number];

export const DISCOUNT_BASIS_STATUS_LABELS: Record<DiscountBasisStatus, string> = {
  ACTIVE: 'Действует',
  NOT_STARTED: 'Ещё не началось',
  EXPIRED: 'Срок истёк',
  DOCUMENT_MISSING: 'Нет действующего удостоверения',
  DOCUMENT_EXPIRED: 'Удостоверение просрочено',
  ARCHIVED: 'В архиве',
};

export interface DiscountBasisDocumentRef {
  id: string;
  documentType: string;
  title: string | null;
  expiresAt: string | null;
  /** Документ действующий (не удалён/заменён). */
  active: boolean;
}

export interface DiscountBasisView {
  /** Идентификатор версии. */
  id: string;
  /** Идентификатор основания — во всех путях `:rootId`. */
  rootId: string;
  version: number;
  childId: string;
  type: DiscountBasisType;
  /** Процент как введён (ставки не утверждены, Q-E3); null — не введён. */
  percent: string | null;
  validFrom: string;
  validUntil: string | null;
  /**
   * Эффективный срок: для «Многодетной» — меньший из срока основания и срока удостоверения; null — бессрочно.
   */
  effectiveUntil: string | null;
  documentId: string | null;
  /** Метаданные документа; null без права `documents.read` в области ребёнка или без документа. */
  document: DiscountBasisDocumentRef | null;
  reason: string | null;
  comment: string | null;
  status: DiscountBasisStatus;
  archivedAt: string | null;
  changeReason: string | null;
  createdAt: string;
  createdBy: { id: string; fullName: string } | null;
}

export interface DiscountBasisList {
  items: DiscountBasisView[];
  abilities: { manage: boolean };
}

export interface DiscountBasisHistory {
  rootId: string;
  /** Версии от новой к старой. */
  versions: DiscountBasisView[];
}

/** `DiscountType`, допустимые в профиле. */
export type DiscountBasisTypeCompat = Extract<DiscountType, DiscountBasisType>;
