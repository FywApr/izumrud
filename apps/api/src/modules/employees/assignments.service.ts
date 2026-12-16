import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type EmployeeAssignmentView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, fullName, parseDateOnly } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { EmployeeAccess } from './employee-access.js';
import type { CreateAssignmentDto, EndAssignmentDto } from './employees.dto.js';

const ASSIGNMENT_SELECT = {
  id: true,
  isPrimary: true,
  validFrom: true,
  validTo: true,
  reason: true,
  createdAt: true,
  branchId: true,
  departmentId: true,
  positionId: true,
  managerEmployeeId: true,
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  manager: { select: { id: true, lastName: true, firstName: true, middleName: true } },
} as const satisfies Prisma.EmployeeAssignmentSelect;

type AssignmentRow = Prisma.EmployeeAssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

export function toAssignmentView(row: AssignmentRow): EmployeeAssignmentView {
  return {
    id: row.id,
    branch: row.branch,
    department: row.department,
    position: row.position,
    manager: row.manager ? { id: row.manager.id, name: fullName(row.manager) } : null,
    isPrimary: row.isPrimary,
    validFrom: dateOnly(row.validFrom),
    validTo: row.validTo ? dateOnly(row.validTo) : null,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AssignmentRefs {
  branchId: string;
  departmentId: string | null;
  positionId: string;
  managerEmployeeId: string | null;
}

const ids = (a: AssignmentRefs) =>
  `${a.branchId}|${a.departmentId ?? ''}|${a.positionId}|${a.managerEmployeeId ?? ''}`;

/**
 * История назначений сотрудника (ТЗ 2.3.1–2.3.2): филиал, подразделение, должность, руководитель.
 * Любое изменение создаёт НОВУЮ строку, а прежняя закрывается датой — строки не перезаписываются
 * (триггер БД `employee_assignments_guard`). Должность и роль доступа независимы.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: AccessContext, employeeId: string): Promise<EmployeeAssignmentView[]> {
    await this.access.assert(ctx, employeeId);
    const rows = await this.prisma.employeeAssignment.findMany({
      where: { employeeId },
      orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }],
      select: ASSIGNMENT_SELECT,
    });
    return rows.map(toAssignmentView);
  }

  /** Подразделение, должность и руководитель обязаны принадлежать организации сотрудника. */
  async validateRefs(
    organizationId: string,
    refs: { departmentId?: string | null; positionId: string; managerEmployeeId?: string | null },
    selfEmployeeId?: string,
  ): Promise<void> {
    const issues: { field: string; messages: string[] }[] = [];
    if (refs.departmentId) {
      const department = await this.prisma.department.findFirst({
        where: { id: refs.departmentId, organizationId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!department)
        issues.push({ field: 'departmentId', messages: ['Подразделение не найдено или в архиве'] });
    }
    const position = await this.prisma.position.findFirst({
      where: { id: refs.positionId, organizationId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!position)
      issues.push({ field: 'positionId', messages: ['Должность не найдена или в архиве'] });
    if (refs.managerEmployeeId) {
      const manager = await this.prisma.employee.findFirst({
        where: { id: refs.managerEmployeeId, organizationId, status: { not: 'DISMISSED' } },
        select: { id: true },
      });
      if (!manager) {
        issues.push({
          field: 'managerEmployeeId',
          messages: ['Руководитель не найден в организации или уволен'],
        });
      } else if (selfEmployeeId) {
        if (refs.managerEmployeeId === selfEmployeeId) {
          issues.push({
            field: 'managerEmployeeId',
            messages: ['Сотрудник не может быть собственным руководителем'],
          });
        } else if (await this.createsCycle(selfEmployeeId, refs.managerEmployeeId)) {
          issues.push({
            field: 'managerEmployeeId',
            messages: ['Назначение создаёт цикл в иерархии руководителей'],
          });
        }
      }
    }
    if (issues.length) throw AppException.validation(issues);
  }

  /** Поднимаемся по цепочке руководителей (открытые основные назначения): встретили сотрудника — цикл. */
  private async createsCycle(employeeId: string, managerId: string): Promise<boolean> {
    let cursor: string | null = managerId;
    for (let depth = 0; cursor && depth < 50; depth += 1) {
      if (cursor === employeeId) return true;
      const next: { managerEmployeeId: string | null } | null =
        await this.prisma.employeeAssignment.findFirst({
          where: { employeeId: cursor, isPrimary: true, validTo: null },
          select: { managerEmployeeId: true },
        });
      cursor = next?.managerEmployeeId ?? null;
    }
    return false;
  }

  /** Первое назначение при создании сотрудника (в транзакции создания). */
  async createInitial(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      employeeId: string;
      refs: AssignmentRefs;
      validFrom: Date;
      actorUserId: string | null;
      reason?: string | null;
    },
  ): Promise<string> {
    const created = await tx.employeeAssignment.create({
      data: {
        organizationId: params.organizationId,
        employeeId: params.employeeId,
        branchId: params.refs.branchId,
        departmentId: params.refs.departmentId,
        positionId: params.refs.positionId,
        managerEmployeeId: params.refs.managerEmployeeId,
        isPrimary: true,
        validFrom: params.validFrom,
        reason: params.reason ?? 'Приём на работу',
        createdById: params.actorUserId,
      },
      select: { id: true },
    });
    return created.id;
  }

  /** Блокировка строки сотрудника: параллельные изменения назначений выполняются последовательно. */
  async lockEmployee(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE`;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreateAssignmentDto,
    client: ClientInfo,
  ): Promise<EmployeeAssignmentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    if (info.status === 'DISMISSED') throw AppException.conflict('Сотрудник уволен');
    if (!isRealDate(dto.validFrom)) {
      throw AppException.validation([{ field: 'validFrom', messages: ['Некорректная дата'] }]);
    }
    // Куда переводим — тоже в области управления пользователя.
    const branch = await this.access.resolveBranch(ctx, dto.branchId, PERMISSIONS.EMPLOYEES_MANAGE);
    if (branch.organizationId !== info.organizationId) {
      throw AppException.forbidden('Филиал принадлежит другой организации');
    }
    const refs: AssignmentRefs = {
      branchId: dto.branchId,
      departmentId: dto.departmentId ?? null,
      positionId: dto.positionId,
      managerEmployeeId: dto.managerEmployeeId ?? null,
    };
    await this.validateRefs(info.organizationId, refs, employeeId);
    const isPrimary = dto.isPrimary ?? true;
    const validFrom = parseDateOnly(dto.validFrom);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockEmployee(tx, employeeId);
      const fresh = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { status: true },
      });
      if (fresh.status === 'DISMISSED') throw AppException.conflict('Сотрудник уволен');

      const open = await tx.employeeAssignment.findMany({
        where: { employeeId, validTo: null },
        select: {
          id: true,
          isPrimary: true,
          validFrom: true,
          ...{ branchId: true, departmentId: true, positionId: true, managerEmployeeId: true },
        },
      });
      let previous: (typeof open)[number] | undefined;
      if (isPrimary) {
        previous = open.find((a) => a.isPrimary);
        if (previous && ids(previous) === ids(refs)) {
          throw AppException.conflict('Изменений нет: назначение совпадает с текущим');
        }
        // Новая запись не может начинаться раньше уже зафиксированной истории основной должности.
        const lastEnd = await tx.employeeAssignment.findFirst({
          where: { employeeId, isPrimary: true },
          orderBy: [{ validTo: { sort: 'desc', nulls: 'last' } }, { validFrom: 'desc' }],
          select: { validFrom: true, validTo: true },
        });
        const floor = previous?.validFrom ?? lastEnd?.validTo ?? lastEnd?.validFrom ?? null;
        if (floor && validFrom < floor) {
          throw AppException.validation([
            {
              field: 'validFrom',
              messages: [`Дата не может быть раньше ${dateOnly(floor)} (история назначений)`],
            },
          ]);
        }
        if (previous) {
          await tx.employeeAssignment.update({
            where: { id: previous.id },
            data: { validTo: validFrom },
          });
        }
      } else {
        const duplicate = open.find((a) => !a.isPrimary && ids(a) === ids(refs));
        if (duplicate) throw AppException.conflict('Такое дополнительное назначение уже есть');
      }
      const row = await tx.employeeAssignment.create({
        data: {
          organizationId: info.organizationId,
          employeeId,
          ...refs,
          isPrimary,
          validFrom,
          reason: dto.reason?.trim() || null,
          createdById: user.id,
        },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.assignment_created',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: dto.branchId,
          data: {
            assignmentId: row.id,
            isPrimary,
            validFrom: dto.validFrom,
            closedAssignmentId: previous?.id ?? null,
            from: previous
              ? {
                  branchId: previous.branchId,
                  departmentId: previous.departmentId,
                  positionId: previous.positionId,
                  managerEmployeeId: previous.managerEmployeeId,
                }
              : null,
            to: refs,
          },
          client,
        },
        tx,
      );
      return row;
    });
    return toAssignmentView(created);
  }

  async end(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    assignmentId: string,
    dto: EndAssignmentDto,
    client: ClientInfo,
  ): Promise<EmployeeAssignmentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    if (!isRealDate(dto.validTo)) {
      throw AppException.validation([{ field: 'validTo', messages: ['Некорректная дата'] }]);
    }
    const validTo = parseDateOnly(dto.validTo);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockEmployee(tx, employeeId);
      const current = await tx.employeeAssignment.findFirst({
        where: { id: assignmentId, employeeId },
        select: { id: true, isPrimary: true, validFrom: true, validTo: true, branchId: true },
      });
      if (!current) throw AppException.notFound('Назначение не найдено');
      if (current.validTo) throw AppException.conflict('Назначение уже закрыто');
      if (current.isPrimary) {
        throw AppException.conflict(
          'Основное назначение закрывается переводом (новое назначение) или увольнением',
        );
      }
      if (validTo < current.validFrom) {
        throw AppException.validation([
          { field: 'validTo', messages: ['Дата окончания раньше даты начала'] },
        ]);
      }
      await tx.employeeAssignment.update({ where: { id: assignmentId }, data: { validTo } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.assignment_ended',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: current.branchId,
          data: { assignmentId, validTo: dto.validTo, reasonProvided: Boolean(dto.reason?.trim()) },
          client,
        },
        tx,
      );
      return tx.employeeAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        select: ASSIGNMENT_SELECT,
      });
    });
    return toAssignmentView(row);
  }
}
