import { Injectable } from '@nestjs/common';
import {
  COACH_REQUIRED_DOCUMENT_TYPES,
  DEFAULT_DOCUMENT_EXPIRING_DAYS,
  PERMISSIONS,
  isSensitiveEmployeeDocumentType,
  type EmployeeStatus,
  type EmployeesAnalyticsView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { dateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { DirectoriesService } from './directories.service.js';
import { computeDocumentStatus, daysBetween } from './document-status.js';
import { EmployeeAccess, toScopeInfo } from './employee-access.js';
import { summarySelect } from './employee-views.js';
import type { EmployeesAnalyticsQueryDto } from './employees.dto.js';

const NO_ACCESS_LABEL = 'Без доступа в систему';

function shiftDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Кадровая сводка (ТЗ 2.3.2): численность, по ролям и филиалам, новые, уволенные, документы к обновлению.
 * Только кадровые данные: финансовых данных детей, контактов и содержимого документов здесь нет.
 * Текучесть не считается — формула не задана ТЗ (Q-HR-01).
 */
@Injectable()
export class EmployeesAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly directories: DirectoriesService,
  ) {}

  async summary(
    ctx: AccessContext,
    query: EmployeesAnalyticsQueryDto,
  ): Promise<EmployeesAnalyticsView> {
    const today = todayIso();
    const to = query.to ?? today;
    const from = query.from ?? shiftDays(to, -29);
    for (const [field, value] of Object.entries({ from, to })) {
      if (!isRealDate(value))
        throw AppException.validation([{ field, messages: ['Некорректная дата'] }]);
    }
    if (from > to)
      throw AppException.validation([{ field: 'from', messages: ['Начало периода позже конца'] }]);
    if (daysBetween(from, to) > 366) {
      throw AppException.validation([{ field: 'to', messages: ['Период не более 366 дней'] }]);
    }

    const emptyStatus: Record<EmployeeStatus, number> = { ACTIVE: 0, ON_LEAVE: 0, DISMISSED: 0 };
    const empty: EmployeesAnalyticsView = {
      period: { from, to },
      headcount: 0,
      byStatus: emptyStatus,
      byRole: [],
      byBranch: [],
      hired: 0,
      dismissed: 0,
      turnoverPercent: null,
      documentsToUpdate: { general: 0, medical: null },
    };
    const scope = this.access.where(ctx, PERMISSIONS.EMPLOYEES_ANALYTICS_READ);
    if (!scope) return empty;
    const and: Prisma.EmployeeWhereInput[] = [scope];
    if (query.branchId) {
      and.push({
        OR: [
          { assignments: { some: { branchId: query.branchId, validTo: null } } },
          { status: 'DISMISSED', assignments: { some: { branchId: query.branchId } } },
        ],
      });
    }
    const now = new Date();
    const rows = await this.prisma.employee.findMany({
      where: { AND: and },
      select: summarySelect(now),
    });
    const expiringByOrg = await this.directories.expiringDaysMap([
      ...new Set(rows.map((r) => r.organizationId)),
    ]);

    const byStatus = { ...emptyStatus };
    const roles = new Map<string, { code: string | null; name: string; count: number }>();
    const branches = new Map<string, { branchId: string; name: string; count: number }>();
    // Разбивка по ролям доступа — только для держателей users.read / access.manage.
    const canRoles = ctx.has(PERMISSIONS.USERS_READ) || ctx.has(PERMISSIONS.ACCESS_MANAGE);
    let headcount = 0;
    let hired = 0;
    let dismissed = 0;
    let general = 0;
    let medical: number | null = ctx.has(PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ) ? 0 : null;

    for (const row of rows) {
      byStatus[row.status] += 1;
      const hiredOn = dateOnly(row.hiredOn);
      if (hiredOn >= from && hiredOn <= to) hired += 1;
      if (row.dismissedOn) {
        const dismissedOn = dateOnly(row.dismissedOn);
        if (dismissedOn >= from && dismissedOn <= to) dismissed += 1;
      }
      if (row.status === 'DISMISSED') continue;
      headcount += 1;

      const roleList = canRoles ? (row.user?.assignments.map((a) => a.role) ?? []) : [];
      const uniqueRoles = new Map(roleList.map((role) => [role.code, role.name]));
      if (canRoles && uniqueRoles.size === 0) {
        const entry = roles.get('') ?? { code: null, name: NO_ACCESS_LABEL, count: 0 };
        entry.count += 1;
        roles.set('', entry);
      }
      for (const [code, name] of uniqueRoles) {
        const entry = roles.get(code) ?? { code, name, count: 0 };
        entry.count += 1;
        roles.set(code, entry);
      }
      const branch = row.assignments[0]?.branch;
      if (branch) {
        const entry = branches.get(branch.id) ?? {
          branchId: branch.id,
          name: branch.name,
          count: 0,
        };
        entry.count += 1;
        branches.set(branch.id, entry);
      }

      const info = toScopeInfo(row);
      const expiringDays = expiringByOrg.get(row.organizationId) ?? DEFAULT_DOCUMENT_EXPIRING_DAYS;
      const canMedical = this.access.can(ctx, PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ, info);
      for (const doc of row.documents) {
        const status = computeDocumentStatus(
          doc.validUntil ? dateOnly(doc.validUntil) : null,
          today,
          expiringDays,
        );
        if (status === 'VALID') continue;
        if (isSensitiveEmployeeDocumentType(doc.type)) {
          if (canMedical && medical !== null) medical += 1;
        } else {
          general += 1;
        }
      }
      if (row.coach && canMedical && medical !== null) {
        for (const type of COACH_REQUIRED_DOCUMENT_TYPES) {
          if (!row.documents.some((doc) => doc.type === type)) medical += 1;
        }
      }
    }

    return {
      period: { from, to },
      headcount,
      byStatus,
      byRole: [...roles.values()].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'),
      ),
      byBranch: [...branches.values()].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'),
      ),
      hired,
      dismissed,
      turnoverPercent: null,
      documentsToUpdate: { general, medical },
    };
  }
}
