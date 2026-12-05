import type { MatchBasis } from '@izumrud/shared';

/**
 * Найденные кандидаты по данным банковской операции (поиск выполняет сервис). Имя плательщика
 * сюда намеренно не входит: имя само по себе не основание для привязки (ТЗ 2.2.21).
 */
export interface MatchCandidates {
  /** Ребёнок выставленного счёта по уникальному номеру (null — номера нет или счёт не найден). */
  invoiceChildId: string | null;
  /** Дети, чей код найден в назначении платежа. */
  childCodeIds: readonly string[];
  /** Дети с ИИН из операции. */
  childIinIds: readonly string[];
  /** Родители с ИИН из операции и их дети (ИИН родителей в системе не хранится — обычно пусто). */
  parentIinLinks: readonly { parentId: string; childIds: readonly string[] }[];
}

export type MatchResult =
  | { matched: true; childId: string; basis: Exclude<MatchBasis, 'MANUAL'>; note: string }
  | { matched: false; suggestedChildId: string | null; note: string };

/**
 * Последовательное сопоставление (ТЗ 2.2.21): номер счёта → код ребёнка → ИИН ребёнка при
 * единственном совпадении → ИИН родителя только при единственной однозначной связи с ребёнком.
 * Неоднозначность — в «Нераспознанные оплаты».
 */
export function matchOperation(c: MatchCandidates): MatchResult {
  if (c.invoiceChildId)
    return { matched: true, childId: c.invoiceChildId, basis: 'INVOICE', note: 'Номер счёта' };

  const codes = [...new Set(c.childCodeIds)];
  if (codes.length === 1)
    return {
      matched: true,
      childId: codes[0]!,
      basis: 'CHILD_CODE',
      note: 'Код ребёнка в назначении',
    };
  if (codes.length > 1)
    return {
      matched: false,
      suggestedChildId: null,
      note: `В назначении несколько кодов детей (${codes.length})`,
    };

  const iins = [...new Set(c.childIinIds)];
  if (iins.length === 1)
    return {
      matched: true,
      childId: iins[0]!,
      basis: 'CHILD_IIN',
      note: 'ИИН ребёнка, единственное совпадение',
    };
  if (iins.length > 1)
    return {
      matched: false,
      suggestedChildId: null,
      note: 'ИИН ребёнка совпал у нескольких записей',
    };

  if (c.parentIinLinks.length === 1) {
    const children = [...new Set(c.parentIinLinks[0]!.childIds)];
    if (children.length === 1)
      return {
        matched: true,
        childId: children[0]!,
        basis: 'PARENT_IIN',
        note: 'ИИН родителя, единственная связь с ребёнком',
      };
    return {
      matched: false,
      suggestedChildId: null,
      note: `ИИН родителя связан с несколькими детьми (${children.length})`,
    };
  }
  if (c.parentIinLinks.length > 1)
    return {
      matched: false,
      suggestedChildId: null,
      note: 'ИИН родителя совпал у нескольких записей',
    };

  return { matched: false, suggestedChildId: null, note: 'Надёжное совпадение не найдено' };
}

const CHILD_CODE_PATTERN = /\bC-\d{6}\b/giu;
const INVOICE_PATTERN = /\bINV-\d{6}\b/giu;
const IIN_PATTERN = /(?<!\d)\d{12}(?!\d)/gu;

/** Коды детей (C-000123), номера счетов (INV-000045) и 12-значные ИИН из назначения платежа. */
export function extractReferences(purpose: string | null) {
  const text = purpose ?? '';
  return {
    childCodes: [...new Set((text.match(CHILD_CODE_PATTERN) ?? []).map((s) => s.toUpperCase()))],
    invoiceNumbers: [...new Set((text.match(INVOICE_PATTERN) ?? []).map((s) => s.toUpperCase()))],
    iins: [...new Set(text.match(IIN_PATTERN) ?? [])],
  };
}

/**
 * Назначение платежа без ИИН: 12-значные номера заменяются маской до сохранения (CLAUDE.md,
 * правило 5 — ИИН не хранится открытым текстом; для сопоставления используется только HMAC).
 */
export function maskIin(purpose: string | null): string | null {
  return purpose === null ? null : purpose.replace(IIN_PATTERN, '[ИИН скрыт]');
}
