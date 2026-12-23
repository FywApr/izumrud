import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AccessAssignmentListView,
  type AccessAssignmentRecordView,
  type PermissionCode,
  type ScopeType,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import type { AccessContext } from './access-context.js';
import { activeAssignmentWhere } from './access-control.service.js';
import type {
  AccessAssignmentsQueryDto,
  CreateAccessAssignmentDto,
  EndAccessAssignmentDto,
} from './dto/access-assignment.dto.js';
import { ManagedUsersService, resourceOf } from './managed-users.service.js';
import { SystemAdminGuardService } from './system-admin-guard.service.js';

const ASSIGNMENT_SELECT = {
  id: true,
  userId: true,
  scopeType: true,
  organizationId: true,
  branchId: true,
  validFrom: true,
  validTo: true,
  createdById: true,
  createdAt: true,
  role: { select: { code: true, name: true } },
  organization: { select: { id: true, name: true, type: true } },
  branch: { select: { id: true, name: true } },
} as const;

type AssignmentRow = Prisma.AccessAssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

function toView(row: AssignmentRow, now: Date): AccessAssignmentRecordView {
  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    scopeType: row.scopeType,
    organization: row.organization,
    branch: row.branch,
    validFrom: row.validFrom.toISOString(),
    validTo: row.validTo?.toISOString() ?? null,
    isActive: row.validFrom <= now && (row.validTo === null || row.validTo > now),
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Управление назначениями доступа (роль × область × период).
 *
 * Правила безопасности (docs/employees-payroll-delta.md §3.1, §9):
 *  - нельзя менять собственные назначения;
 *  - выдавать можно только в области, где у исполнителя есть `access.manage`, и только роль,
 *    все разрешения которой исполнитель сам имеет в этой области (нельзя шире своего);
 *  - назначения не удаляются, а закрываются (`valid_to`);
 *  - нельзя закрыть последнее действующее назначение system_admin;
 *  - должность сотрудника роль не определяет: роли выдаются только этим API явно.
 */
@Injectable()
export class AccessAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly managed: ManagedUsersService,
    private readonly adminGuard: SystemAdminGuardService,
  ) {}

  async list(
    ctx: AccessContext,
    userId: string,
    query: AccessAssignmentsQueryDto,
  ): Promise<AccessAssignmentListView> {
    await this.managed.resolve(ctx, userId, PERMISSIONS.ACCESS_MANAGE);
    const now = new Date();
    const rows = await this.prisma.accessAssignment.findMany({
      where: { userId, ...(query.includeClosed ? {} : activeAssignmentWhere(now)) },
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
      select: ASSIGNMENT_SELECT,
    });
    // Назначения вне области исполнителя не раскрываются: только признак их наличия.
    const inScope = rows.filter((row) => ctx.canAccess(PERMISSIONS.ACCESS_MANAGE, resourceOf(row)));
    return {
      items: inScope.map((row) => toView(row, now)),
      hasOutOfScope: inScope.length !== rows.length,
    };
  }

  async grant(
    ctx: AccessContext,
    actor: RequestUser,
    dto: CreateAccessAssignmentDto,
    client: ClientInfo,
  ): Promise<AccessAssignmentRecordView> {
    this.assertNotSelf(actor, dto.userId);
    const target = await this.managed.resolve(ctx, dto.userId, PERMISSIONS.ACCESS_MANAGE);
    if (target.employee?.status === 'DISMISSED') {
      throw AppException.conflict('Сотрудник уволен: выдача доступа невозможна');
    }

    const scope = await this.resolveScope(dto);
    const resource = resourceOf(scope);
    if (!ctx.canAccess(PERMISSIONS.ACCESS_MANAGE, resource)) {
      throw AppException.forbidden('Область назначения шире ваших полномочий');
    }

    const role = await this.prisma.role.findUnique({
      where: { code: dto.roleCode },
      select: {
        id: true,
        code: true,
        permissions: { select: { permission: { select: { code: true } } } },
      },
    });
    if (!role) {
      throw AppException.validation([{ field: 'roleCode', messages: ['Роль не найдена'] }]);
    }
    // Предварительная проверка (быстрый отказ); окончательная — под блокировкой роли внутри транзакции.
    const beyond0 = role.permissions
      .map((p) => p.permission.code as PermissionCode)
      .filter((code) => !ctx.canAccess(code, resource));
    if (beyond0.length > 0) {
      throw AppException.forbidden(
        `Роль содержит разрешения, которых нет у вас в этой области (${beyond0.length})`,
      );
    }

    const now = new Date();
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : now;
    const validTo = dto.validTo ? new Date(dto.validTo) : null;
    if (validTo && validTo <= validFrom) {
      throw AppException.validation([
        { field: 'validTo', messages: ['Дата окончания должна быть позже даты начала'] },
      ]);
    }
    if (validTo && validTo <= now) {
      throw AppException.validation([
        { field: 'validTo', messages: ['Дата окончания уже прошла'] },
      ]);
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`access_user:${dto.userId}`}))`;
      // Состояние цели перечитывается под блокировкой: уволенный/удалённый после проверки не получит доступ.
      await this.managed.resolve(ctx, dto.userId, PERMISSIONS.ACCESS_MANAGE, tx);

      // Состав разрешений роли перечитывается под той же блокировкой, что и в редакторе ролей: расширение роли
      // между проверкой и выдачей не даст обойти анти-эскалацию.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`role_editor:${role.id}`}))`;
      const fresh = await tx.role.findUnique({
        where: { id: role.id },
        select: { permissions: { select: { permission: { select: { code: true } } } } },
      });
      if (!fresh)
        throw AppException.validation([{ field: 'roleCode', messages: ['Роль не найдена'] }]);
      const beyond = fresh.permissions
        .map((p) => p.permission.code as PermissionCode)
        .filter((code) => !ctx.canAccess(code, resource));
      if (beyond.length > 0) {
        throw AppException.forbidden(
          `Роль содержит разрешения, которых нет у вас в этой области (${beyond.length})`,
        );
      }

      const overlapping = await tx.accessAssignment.findFirst({
        where: {
          userId: dto.userId,
          roleId: role.id,
          scopeType: scope.scopeType,
          organizationId: scope.organizationId,
          branchId: scope.branchId,
          validFrom: validTo ? { lt: validTo } : undefined,
          OR: [{ validTo: null }, { validTo: { gt: validFrom } }],
        },
        select: { id: true },
      });
      if (overlapping) {
        throw AppException.conflict('Такое назначение уже действует или пересекается по периоду');
      }

      const row = await tx.accessAssignment.create({
        data: {
          userId: dto.userId,
          roleId: role.id,
          scopeType: scope.scopeType,
          organizationId: scope.organizationId,
          branchId: scope.branchId,
          validFrom,
          validTo,
          createdById: actor.id,
        },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'access_assignment.granted',
          entityType: 'AccessAssignment',
          entityId: row.id,
          organizationId: scope.organizationId,
          branchId: scope.branchId,
          client,
          data: {
            userId: dto.userId,
            role: role.code,
            scopeType: scope.scopeType,
            validFrom: validFrom.toISOString(),
            validTo: validTo?.toISOString() ?? null,
          },
        },
        tx,
      );
      return row;
    });
    return toView(created, new Date());
  }

  async end(
    ctx: AccessContext,
    actor: RequestUser,
    assignmentId: string,
    dto: EndAccessAssignmentDto,
    client: ClientInfo,
  ): Promise<AccessAssignmentRecordView> {
    const found = await this.prisma.accessAssignment.findUnique({
      where: { id: assignmentId },
      select: { userId: true },
    });
    if (!found) throw AppException.notFound('Назначение не найдено');
    this.assertNotSelf(actor, found.userId);
    await this.managed.resolve(ctx, found.userId, PERMISSIONS.ACCESS_MANAGE);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.adminGuard.lock(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`access_user:${found.userId}`}))`;
      const row = await tx.accessAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        select: { ...ASSIGNMENT_SELECT, user: { select: { status: true } } },
      });
      // Закрыть можно только назначение в области исполнителя (нельзя трогать более широкие).
      if (!ctx.canAccess(PERMISSIONS.ACCESS_MANAGE, resourceOf(row))) {
        throw AppException.forbidden('Область назначения шире ваших полномочий');
      }
      const now = new Date();
      if (row.validTo !== null && row.validTo <= now) {
        throw AppException.conflict('Назначение уже закрыто');
      }
      if (
        this.adminGuard.isActiveSystemAdminAssignment(
          { roleCode: row.role.code, ...row },
          row.user.status,
          now,
        )
      ) {
        await this.adminGuard.assertAnotherRemains(tx, { assignmentId }, now);
      }
      const validTo = row.validFrom > now ? row.validFrom : now;
      const updated = await tx.accessAssignment.updateMany({
        where: { id: assignmentId, OR: [{ validTo: null }, { validTo: { gt: now } }] },
        data: { validTo },
      });
      if (updated.count !== 1) throw AppException.conflict('Назначение уже закрыто');
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'access_assignment.ended',
          entityType: 'AccessAssignment',
          entityId: assignmentId,
          organizationId: row.organizationId,
          branchId: row.branchId,
          client,
          data: {
            userId: row.userId,
            role: row.role.code,
            scopeType: row.scopeType,
            validTo: validTo.toISOString(),
            reasonProvided: Boolean(dto.reason?.trim()),
          },
        },
        tx,
      );
      return tx.accessAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        select: ASSIGNMENT_SELECT,
      });
    });
    return toView(result, new Date());
  }

  private assertNotSelf(actor: RequestUser, targetUserId: string): void {
    if (actor.id === targetUserId) {
      throw AppException.forbidden('Нельзя изменять собственные назначения доступа');
    }
  }

  /** Область из запроса проверяется по БД: организация филиала берётся из записи филиала. */
  private async resolveScope(dto: CreateAccessAssignmentDto): Promise<{
    scopeType: ScopeType;
    organizationId: string | null;
    branchId: string | null;
  }> {
    if (dto.scopeType === 'NETWORK') {
      if (dto.organizationId || dto.branchId) {
        throw AppException.validation([
          { field: 'scopeType', messages: ['Для области «Сеть» организация и филиал не задаются'] },
        ]);
      }
      return { scopeType: 'NETWORK', organizationId: null, branchId: null };
    }
    if (dto.scopeType === 'ORGANIZATION') {
      if (!dto.organizationId || dto.branchId) {
        throw AppException.validation([
          {
            field: 'organizationId',
            messages: ['Для области «Организация» укажите организацию без филиала'],
          },
        ]);
      }
      const org = await this.prisma.organization.findUnique({
        where: { id: dto.organizationId },
        select: { id: true },
      });
      if (!org) throw AppException.forbidden('Область назначения недоступна');
      return { scopeType: 'ORGANIZATION', organizationId: org.id, branchId: null };
    }
    if (!dto.branchId) {
      throw AppException.validation([
        { field: 'branchId', messages: ['Для области «Филиал» укажите филиал'] },
      ]);
    }
    const branch = await this.prisma.branch.findUnique({
      where: { id: dto.branchId },
      select: { id: true, organizationId: true },
    });
    if (!branch || (dto.organizationId && dto.organizationId !== branch.organizationId)) {
      // Чужой, несуществующий и несогласованный филиал неразличимы.
      throw AppException.forbidden('Область назначения недоступна');
    }
    return { scopeType: 'BRANCH', organizationId: branch.organizationId, branchId: branch.id };
  }
}
