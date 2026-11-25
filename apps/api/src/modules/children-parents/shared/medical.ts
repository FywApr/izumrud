import { MEDICAL_EXPIRING_DAYS, type ChildMedicalSummary } from '@izumrud/shared';
import type { Prisma } from '../../../generated/prisma/client.js';
import { dateOnly, parseDateOnly } from './normalize.js';

export interface ClearanceDoc {
  validFrom: Date | null;
  expiresAt: Date | null;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED' | null;
}

export interface SuspensionRow {
  startsOn: Date;
  endsOn: Date | null;
  liftedAt: Date | null;
}

function addDaysIso(date: string, days: number): string {
  const d = parseDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return dateOnly(d);
}

/** Документ допуска действует на дату: не отклонён проверкой, дата начала и окончания покрывают день. */
export function clearanceValidOn(doc: ClearanceDoc, today: string): boolean {
  if (doc.verificationStatus === 'REJECTED') return false;
  if (doc.validFrom && dateOnly(doc.validFrom) > today) return false;
  if (doc.expiresAt && dateOnly(doc.expiresAt) < today) return false;
  return true;
}

export function activeSuspension(
  rows: readonly SuspensionRow[],
  today: string,
): SuspensionRow | null {
  return (
    rows.find(
      (s) =>
        s.liftedAt === null &&
        dateOnly(s.startsOn) <= today &&
        (s.endsOn === null || dateOnly(s.endsOn) >= today),
    ) ?? null
  );
}

/**
 * Статус медицинского допуска (ТЗ 2.1.28):
 *  - «Временно отстранён» — действующее ручное отстранение;
 *  - «Допущен» — есть действующий документ допуска с окончанием позже, чем через 14 дней (или бессрочный);
 *  - «Истекает» — действующий допуск заканчивается в ближайшие 14 календарных дней;
 *  - «Нет действующего допуска» — иначе.
 * Статус — только предупреждение: посещение и начисления не блокируются (пометка заказчика).
 * Непроверенный документ считается действующим, отклонённый — нет (Q-M2).
 */
export function computeMedicalStatus(
  docs: readonly ClearanceDoc[],
  suspensions: readonly SuspensionRow[],
  today: string,
  expiringDays = MEDICAL_EXPIRING_DAYS,
): ChildMedicalSummary {
  const valid = docs.filter((d) => clearanceValidOn(d, today));
  const unlimited = valid.some((d) => d.expiresAt === null);
  const latest = valid
    .map((d) => (d.expiresAt ? dateOnly(d.expiresAt) : null))
    .filter((d): d is string => d !== null)
    .sort()
    .at(-1);
  const validUntil = unlimited ? null : (latest ?? null);
  const suspension = activeSuspension(suspensions, today);
  if (suspension)
    return {
      status: 'SUSPENDED',
      validUntil,
      suspendedUntil: suspension.endsOn ? dateOnly(suspension.endsOn) : null,
    };
  if (valid.length === 0) return { status: 'NONE', validUntil: null };
  if (unlimited) return { status: 'CLEARED', validUntil: null };
  return {
    status: (latest as string) <= addDaysIso(today, expiringDays) ? 'EXPIRING' : 'CLEARED',
    validUntil,
  };
}

/** Условие Prisma «действующий документ допуска на дату». */
export function validClearanceWhere(today: string): Prisma.ChildDocumentWhereInput {
  const day = parseDateOnly(today);
  return {
    documentType: 'MEDICAL_CERTIFICATE',
    status: 'ACTIVE',
    OR: [{ verificationStatus: null }, { verificationStatus: { in: ['PENDING', 'VERIFIED'] } }],
    AND: [
      { OR: [{ validFrom: null }, { validFrom: { lte: day } }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gte: day } }] },
    ],
  };
}

function activeSuspensionWhere(today: string): Prisma.ChildMedicalSuspensionWhereInput {
  const day = parseDateOnly(today);
  return {
    liftedAt: null,
    startsOn: { lte: day },
    OR: [{ endsOn: null }, { endsOn: { gte: day } }],
  };
}

/** Фильтр реестра по статусу допуска — те же правила, что и в computeMedicalStatus. */
export function medicalStatusWhere(
  status: ChildMedicalSummary['status'],
  today: string,
  expiringDays = MEDICAL_EXPIRING_DAYS,
): Prisma.ChildWhereInput {
  const valid = validClearanceWhere(today);
  const beyond = parseDateOnly(addDaysIso(today, expiringDays));
  const longValid: Prisma.ChildDocumentWhereInput = {
    AND: [valid, { OR: [{ expiresAt: null }, { expiresAt: { gt: beyond } }] }],
  };
  const suspended: Prisma.ChildWhereInput = { suspensions: { some: activeSuspensionWhere(today) } };
  const notSuspended: Prisma.ChildWhereInput = {
    suspensions: { none: activeSuspensionWhere(today) },
  };
  switch (status) {
    case 'SUSPENDED':
      return suspended;
    case 'CLEARED':
      return { AND: [notSuspended, { documents: { some: longValid } }] };
    case 'EXPIRING':
      return {
        AND: [notSuspended, { documents: { some: valid } }, { documents: { none: longValid } }],
      };
    case 'NONE':
      return { AND: [notSuspended, { documents: { none: valid } }] };
  }
}
