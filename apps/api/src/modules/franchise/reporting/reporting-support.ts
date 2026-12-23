import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { activeAssignmentWhere } from '../../access-control/access-control.service.js';

export type Db = Prisma.TransactionClient | PrismaService;
export const P = PERMISSIONS;

export const OPEN_STATUSES = ['DRAFT', 'NEEDS_REVISION'] as const;
export const HQ_PENDING_STATUSES = ['SUBMITTED', 'IN_REVIEW'] as const;

export interface ReportSettings {
  defaultMonthlyDueDay: number;
  revisionWorkingDays: number;
  hqAnswerWorkingDays: number;
  hqEscalationWorkingDays: number;
  reminderDaysBefore: number[];
  hqDefaultResponsibleUserId: string | null;
  hqEscalationUserId: string | null;
  updatedAt: Date;
}

/** Настройки сроков и SLA (одна строка). Если строки нет (чистая БД) — создаётся со значениями ТЗ 2.5.18. */
export async function loadSettings(db: Db): Promise<ReportSettings> {
  let row = await db.franchiseReportSettings.findUnique({ where: { id: 1 } });
  if (!row) {
    // Параллельные вызовы: вставка без ошибки при конфликте, затем чтение.
    await db.franchiseReportSettings.createMany({ data: [{ id: 1 }], skipDuplicates: true });
    row = await db.franchiseReportSettings.findUniqueOrThrow({ where: { id: 1 } });
  }
  return {
    defaultMonthlyDueDay: row.defaultMonthlyDueDay,
    revisionWorkingDays: row.revisionWorkingDays,
    hqAnswerWorkingDays: row.hqAnswerWorkingDays,
    hqEscalationWorkingDays: row.hqEscalationWorkingDays,
    reminderDaysBefore: row.reminderDaysBefore,
    hqDefaultResponsibleUserId: row.hqDefaultResponsibleUserId,
    hqEscalationUserId: row.hqEscalationUserId,
    updatedAt: row.updatedAt,
  };
}

/** Организация головного офиса: первая собственная организация сети (её календарь задаёт сроки ответа ГО, Q-FR-03). */
export async function headOrganizationId(db: Db): Promise<string | null> {
  const org = await db.organization.findFirst({
    where: { type: 'OWN', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  return org?.id ?? null;
}

/** Ответственный должен иметь действующий доступ именно в организации франчайзи. */
export async function assertResponsibleUser(db: Db, organizationId: string, userId: string) {
  const found = await db.accessAssignment.findFirst({
    where: {
      userId,
      organizationId,
      user: { status: 'ACTIVE' },
      ...activeAssignmentWhere(new Date()),
    },
    select: { id: true },
  });
  if (!found)
    throw AppException.validation([
      {
        field: 'responsibleUserId',
        messages: ['У пользователя нет действующего доступа в организации'],
      },
    ]);
}

/** Активные пользователи с разрешением: в области организации и/или «Сеть». */
export async function usersWithPermissionIn(
  db: Db,
  permission: PermissionCode,
  scope: { organizationId?: string; network?: boolean },
): Promise<string[]> {
  const now = new Date();
  const or: Prisma.AccessAssignmentWhereInput[] = [];
  if (scope.network) or.push({ scopeType: 'NETWORK' });
  if (scope.organizationId)
    or.push({ scopeType: 'ORGANIZATION', organizationId: scope.organizationId });
  if (or.length === 0) return [];
  const rows = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      assignments: {
        some: {
          ...activeAssignmentWhere(now),
          role: { permissions: { some: { permission: { code: permission } } } },
          OR: or,
        },
      },
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function activeUserIds(db: Db, ids: Array<string | null | undefined>) {
  const wanted = ids.filter((x): x is string => !!x);
  if (wanted.length === 0) return [];
  const rows = await db.user.findMany({
    where: { id: { in: wanted }, status: 'ACTIVE' },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Кому адресовать франчайзи-сторону: ответственный отчёта → ответственный профиля → держатели права сдачи в организации. */
export async function franchiseRecipients(
  db: Db,
  report: { organizationId: string; responsibleUserId: string | null },
): Promise<string[]> {
  const direct = await activeUserIds(db, [report.responsibleUserId]);
  if (direct.length) return direct;
  const profile = await db.franchiseProfile.findUnique({
    where: { organizationId: report.organizationId },
    select: { responsibleAdminUserId: true },
  });
  const fromProfile = await activeUserIds(db, [profile?.responsibleAdminUserId]);
  if (fromProfile.length) return fromProfile;
  return usersWithPermissionIn(db, P.FRANCHISE_REPORTS_SUBMIT, {
    organizationId: report.organizationId,
  });
}

/** Кому адресовать сторону ГО: назначенный проверяющий → ответственный ГО по умолчанию → держатели права проверки в «Сети». */
export async function hqRecipients(
  db: Db,
  report: { reviewerUserId: string | null },
  settings: ReportSettings,
): Promise<string[]> {
  const reviewer = await activeUserIds(db, [report.reviewerUserId]);
  if (reviewer.length) return reviewer;
  const byDefault = await activeUserIds(db, [settings.hqDefaultResponsibleUserId]);
  if (byDefault.length) return byDefault;
  return usersWithPermissionIn(db, P.FRANCHISE_REPORTS_REVIEW, { network: true });
}

/** Руководитель сотрудника ГО по действующему назначению (employee_assignments.manager_employee_id → employees.user_id). */
export async function managerUserId(db: Db, userId: string, today: Date): Promise<string | null> {
  const employee = await db.employee.findUnique({ where: { userId }, select: { id: true } });
  if (!employee) return null;
  const assignment = await db.employeeAssignment.findFirst({
    where: {
      employeeId: employee.id,
      validFrom: { lte: today },
      OR: [{ validTo: null }, { validTo: { gt: today } }],
      managerEmployeeId: { not: null },
    },
    orderBy: [{ isPrimary: 'desc' }, { validFrom: 'desc' }],
    select: { manager: { select: { userId: true } } },
  });
  return assignment?.manager?.userId ?? null;
}
