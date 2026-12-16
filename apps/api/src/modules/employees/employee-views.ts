import {
  PERMISSIONS,
  type EmployeeDocumentStatus,
  type EmployeeRef,
  type EmployeeSummaryView,
} from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { dateOnly, fullName } from '../children-parents/shared/normalize.js';
import { aggregateDocumentStatus } from './document-status.js';
import type { EmployeeAccess, EmployeeScopeInfo } from './employee-access.js';

/** Условие «назначение доступа действует сейчас». */
export function activeAccessAssignment(now: Date): Prisma.AccessAssignmentWhereInput {
  return { validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] };
}

/** Выборка для строки списка / summary-блока карточки (ТЗ 2.3.1). */
export function summarySelect(now: Date) {
  return {
    id: true,
    organizationId: true,
    personnelNumber: true,
    lastName: true,
    firstName: true,
    middleName: true,
    photoFileId: true,
    phone: true,
    email: true,
    userId: true,
    status: true,
    workFormat: true,
    hiredOn: true,
    dismissedOn: true,
    assignments: {
      // Открытые назначения первыми (основное — раньше дополнительных), затем закрытые по убыванию.
      orderBy: [
        { validTo: { sort: 'desc', nulls: 'first' } },
        { isPrimary: 'desc' },
        { validFrom: 'desc' },
      ],
      take: 30,
      select: {
        branchId: true,
        validTo: true,
        isPrimary: true,
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
        manager: { select: { id: true, lastName: true, firstName: true, middleName: true } },
      },
    },
    user: {
      select: {
        status: true,
        assignments: {
          where: activeAccessAssignment(now),
          select: { role: { select: { code: true, name: true } } },
        },
      },
    },
    coach: { select: { id: true, category: { select: { name: true } } } },
    documents: { where: { archivedAt: null }, select: { type: true, validUntil: true } },
  } as const satisfies Prisma.EmployeeSelect;
}

export type SummaryRow = Prisma.EmployeeGetPayload<{ select: ReturnType<typeof summarySelect> }>;

export interface ViewContext {
  ctx: AccessContext;
  access: EmployeeAccess;
  today: string;
  /** Порог «истекает» по организациям (дней). */
  expiringDaysByOrg: ReadonlyMap<string, number>;
  defaultExpiringDays: number;
}

export function personRef(person: {
  id: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
}): EmployeeRef {
  return { id: person.id, name: fullName(person) };
}

export function documentStatusFor(
  view: ViewContext,
  row: SummaryRow,
  info: EmployeeScopeInfo,
): EmployeeDocumentStatus | null {
  const canGeneral = view.access.can(view.ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_READ, info);
  const canMedical = view.access.can(view.ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ, info);
  if (!canGeneral && !canMedical) return null;
  return aggregateDocumentStatus({
    documents: row.documents.map((doc) => ({
      type: doc.type,
      validUntil: doc.validUntil ? dateOnly(doc.validUntil) : null,
    })),
    isCoach: row.coach !== null,
    includeSensitive: canMedical,
    includeGeneral: canGeneral,
    today: view.today,
    expiringDays: view.expiringDaysByOrg.get(row.organizationId) ?? view.defaultExpiringDays,
  });
}

export function toSummaryView(
  view: ViewContext,
  row: SummaryRow,
  info: EmployeeScopeInfo,
): EmployeeSummaryView {
  const current = row.assignments[0] ?? null;
  const canContacts = view.access.can(view.ctx, PERMISSIONS.EMPLOYEES_CONTACTS_READ, info);
  // Роли доступа — служебные данные: только для держателей users.read / access.manage.
  const canRoles =
    view.access.can(view.ctx, PERMISSIONS.USERS_READ, info) ||
    view.access.can(view.ctx, PERMISSIONS.ACCESS_MANAGE, info);
  const roleMap = new Map<string, string>();
  for (const assignment of canRoles ? (row.user?.assignments ?? []) : []) {
    roleMap.set(assignment.role.code, assignment.role.name);
  }
  return {
    id: row.id,
    personnelNumber: row.personnelNumber,
    lastName: row.lastName,
    firstName: row.firstName,
    middleName: row.middleName,
    fullName: fullName(row),
    hasPhoto: row.photoFileId !== null,
    status: row.status,
    workFormat: row.workFormat,
    hiredOn: dateOnly(row.hiredOn),
    dismissedOn: row.dismissedOn ? dateOnly(row.dismissedOn) : null,
    branch: current ? current.branch : null,
    department: current?.department ?? null,
    position: current ? current.position : null,
    manager: current?.manager ? personRef(current.manager) : null,
    phone: canContacts ? row.phone : null,
    email: canContacts ? row.email : null,
    contactsHidden: !canContacts,
    roles: [...roleMap].map(([code, name]) => ({ code, name })),
    rolesHidden: !canRoles,
    hasSystemAccess: row.user?.status === 'ACTIVE',
    isCoach: row.coach !== null,
    documentStatus: documentStatusFor(view, row, info),
  };
}
