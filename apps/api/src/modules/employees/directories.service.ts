import { Injectable } from '@nestjs/common';
import {
  DEFAULT_DOCUMENT_EXPIRING_DAYS,
  PERMISSIONS,
  type DepartmentView,
  type EmployeeHrSettingsView,
  type PositionView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { fullName } from '../children-parents/shared/normalize.js';
import { EmployeeAccess } from './employee-access.js';
import type {
  CreateDepartmentDto,
  CreatePositionDto,
  DirectoryQueryDto,
  HrSettingsQueryDto,
  UpdateDepartmentDto,
  UpdateHrSettingsDto,
  UpdatePositionDto,
} from './employees.dto.js';

const DEPARTMENT_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  parentId: true,
  status: true,
  head: { select: { id: true, lastName: true, firstName: true, middleName: true } },
} as const satisfies Prisma.DepartmentSelect;

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * Справочники подразделений и должностей и кадровые настройки организации (ТЗ 2.3.1–2.3.2).
 * Чтение — по employees.read (в т.ч. из области филиала), изменение — по employees.configure на
 * уровне организации. Должность — кадровое название и прав доступа не даёт.
 */
@Injectable()
export class DirectoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly audit: AuditService,
  ) {}

  private toDepartment(
    row: Prisma.DepartmentGetPayload<{ select: typeof DEPARTMENT_SELECT }>,
  ): DepartmentView {
    return {
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      parentId: row.parentId,
      headEmployee: row.head ? { id: row.head.id, name: fullName(row.head) } : null,
      status: row.status,
    };
  }

  private async organizationFilter(ctx: AccessContext, requested?: string) {
    const visible = await this.access.visibleOrganizationIds(ctx, PERMISSIONS.EMPLOYEES_READ);
    if (visible !== 'all' && visible.length === 0) throw AppException.forbidden();
    if (requested && visible !== 'all' && !visible.includes(requested)) {
      throw AppException.forbidden('Нет прав на выбранную организацию');
    }
    if (requested) return { organizationId: requested };
    return visible === 'all' ? {} : { organizationId: { in: visible } };
  }

  // ----------------------------------------------------------------- departments

  async listDepartments(ctx: AccessContext, query: DirectoryQueryDto): Promise<DepartmentView[]> {
    const rows = await this.prisma.department.findMany({
      where: {
        ...(await this.organizationFilter(ctx, query.organizationId)),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: DEPARTMENT_SELECT,
    });
    return rows.map((row) => this.toDepartment(row));
  }

  private async assertDepartmentRefs(
    organizationId: string,
    refs: { parentId?: string | null; headEmployeeId?: string | null; selfId?: string },
  ) {
    if (refs.parentId) {
      const parent = await this.prisma.department.findFirst({
        where: { id: refs.parentId, organizationId },
        select: { id: true },
      });
      if (!parent) {
        throw AppException.validation([
          { field: 'parentId', messages: ['Подразделение не найдено в организации'] },
        ]);
      }
      // Защита от циклов в дереве.
      let cursor: string | null = refs.parentId;
      for (let depth = 0; cursor && depth < 50; depth += 1) {
        if (cursor === refs.selfId) {
          throw AppException.validation([
            { field: 'parentId', messages: ['Подразделение не может входить в само себя'] },
          ]);
        }
        const next: { parentId: string | null } | null = await this.prisma.department.findUnique({
          where: { id: cursor },
          select: { parentId: true },
        });
        cursor = next?.parentId ?? null;
      }
    }
    if (refs.headEmployeeId) {
      const head = await this.prisma.employee.findFirst({
        where: { id: refs.headEmployeeId, organizationId, status: { not: 'DISMISSED' } },
        select: { id: true },
      });
      if (!head) {
        throw AppException.validation([
          { field: 'headEmployeeId', messages: ['Сотрудник не найден в организации или уволен'] },
        ]);
      }
    }
  }

  async createDepartment(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateDepartmentDto,
    client: ClientInfo,
  ): Promise<DepartmentView> {
    const organizationId = await this.access.resolveOrganization(
      ctx,
      PERMISSIONS.EMPLOYEES_CONFIGURE,
      dto.organizationId,
    );
    await this.assertDepartmentRefs(organizationId, dto);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.department.create({
          data: {
            organizationId,
            name: dto.name,
            parentId: dto.parentId ?? null,
            headEmployeeId: dto.headEmployeeId ?? null,
          },
          select: DEPARTMENT_SELECT,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'department.created',
            entityType: 'Department',
            entityId: created.id,
            organizationId,
            after: { name: dto.name, parentId: dto.parentId ?? null },
            client,
          },
          tx,
        );
        return created;
      });
      return this.toDepartment(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw AppException.conflict('Подразделение с таким названием уже есть');
      throw error;
    }
  }

  async updateDepartment(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateDepartmentDto,
    client: ClientInfo,
  ): Promise<DepartmentView> {
    const current = await this.prisma.department.findUnique({
      where: { id },
      select: { ...DEPARTMENT_SELECT },
    });
    if (!current || !(await this.canSee(ctx, current.organizationId))) {
      throw AppException.notFound('Подразделение не найдено');
    }
    if (
      !ctx.canAccess(PERMISSIONS.EMPLOYEES_CONFIGURE, { organizationId: current.organizationId })
    ) {
      throw AppException.forbidden();
    }
    await this.assertDepartmentRefs(current.organizationId, {
      ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
      ...(dto.headEmployeeId !== undefined ? { headEmployeeId: dto.headEmployeeId } : {}),
      selfId: id,
    });
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.department.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
            ...(dto.headEmployeeId !== undefined ? { headEmployeeId: dto.headEmployeeId } : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
          },
          select: DEPARTMENT_SELECT,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'department.updated',
            entityType: 'Department',
            entityId: id,
            organizationId: current.organizationId,
            before: {
              name: current.name,
              parentId: current.parentId,
              headEmployeeId: current.head?.id ?? null,
              status: current.status,
            },
            after: {
              name: updated.name,
              parentId: updated.parentId,
              headEmployeeId: updated.head?.id ?? null,
              status: updated.status,
            },
            client,
          },
          tx,
        );
        return updated;
      });
      return this.toDepartment(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw AppException.conflict('Подразделение с таким названием уже есть');
      throw error;
    }
  }

  private async canSee(ctx: AccessContext, organizationId: string): Promise<boolean> {
    const visible = await this.access.visibleOrganizationIds(ctx, PERMISSIONS.EMPLOYEES_READ);
    return visible === 'all' || visible.includes(organizationId);
  }

  // ------------------------------------------------------------------- positions

  async listPositions(ctx: AccessContext, query: DirectoryQueryDto): Promise<PositionView[]> {
    return this.prisma.position.findMany({
      where: {
        ...(await this.organizationFilter(ctx, query.organizationId)),
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, organizationId: true, name: true, status: true },
    });
  }

  async createPosition(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreatePositionDto,
    client: ClientInfo,
  ): Promise<PositionView> {
    const organizationId = await this.access.resolveOrganization(
      ctx,
      PERMISSIONS.EMPLOYEES_CONFIGURE,
      dto.organizationId,
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.position.create({
          data: { organizationId, name: dto.name },
          select: { id: true, organizationId: true, name: true, status: true },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'position.created',
            entityType: 'Position',
            entityId: created.id,
            organizationId,
            after: { name: dto.name },
            client,
          },
          tx,
        );
        return created;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw AppException.conflict('Должность с таким названием уже есть');
      throw error;
    }
  }

  async updatePosition(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdatePositionDto,
    client: ClientInfo,
  ): Promise<PositionView> {
    const current = await this.prisma.position.findUnique({
      where: { id },
      select: { id: true, organizationId: true, name: true, status: true },
    });
    if (!current || !(await this.canSee(ctx, current.organizationId))) {
      throw AppException.notFound('Должность не найдена');
    }
    if (
      !ctx.canAccess(PERMISSIONS.EMPLOYEES_CONFIGURE, { organizationId: current.organizationId })
    ) {
      throw AppException.forbidden();
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.position.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
          },
          select: { id: true, organizationId: true, name: true, status: true },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'position.updated',
            entityType: 'Position',
            entityId: id,
            organizationId: current.organizationId,
            before: { name: current.name, status: current.status },
            after: { name: updated.name, status: updated.status },
            client,
          },
          tx,
        );
        return updated;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw AppException.conflict('Должность с таким названием уже есть');
      throw error;
    }
  }

  // -------------------------------------------------------------------- settings

  /** Порог «истекает» по организациям; не заданный — значение по умолчанию (Q-HR-02). */
  async expiringDaysMap(organizationIds: readonly string[]): Promise<Map<string, number>> {
    const rows = organizationIds.length
      ? await this.prisma.organizationHrSettings.findMany({
          where: { organizationId: { in: [...organizationIds] } },
          select: { organizationId: true, documentExpiringDays: true },
        })
      : [];
    return new Map(rows.map((row) => [row.organizationId, row.documentExpiringDays]));
  }

  async expiringDays(organizationId: string): Promise<number> {
    const map = await this.expiringDaysMap([organizationId]);
    return map.get(organizationId) ?? DEFAULT_DOCUMENT_EXPIRING_DAYS;
  }

  async getSettings(
    ctx: AccessContext,
    query: HrSettingsQueryDto,
  ): Promise<EmployeeHrSettingsView> {
    const visible = await this.access.visibleOrganizationIds(ctx, PERMISSIONS.EMPLOYEES_READ);
    let organizationId = query.organizationId;
    if (organizationId) {
      if (visible !== 'all' && !visible.includes(organizationId)) throw AppException.forbidden();
    } else if (visible !== 'all' && visible.length === 1) {
      organizationId = visible[0] as string;
    } else if (visible === 'all') {
      const organizations = await this.prisma.organization.findMany({
        select: { id: true },
        take: 2,
      });
      if (organizations.length === 1) organizationId = (organizations[0] as { id: string }).id;
    }
    if (!organizationId) {
      throw AppException.validation([
        { field: 'organizationId', messages: ['Укажите организацию'] },
      ]);
    }
    const row = await this.prisma.organizationHrSettings.findUnique({ where: { organizationId } });
    return {
      organizationId,
      documentExpiringDays: row?.documentExpiringDays ?? DEFAULT_DOCUMENT_EXPIRING_DAYS,
      isDefault: row === null,
    };
  }

  async updateSettings(
    ctx: AccessContext,
    user: RequestUser,
    dto: UpdateHrSettingsDto,
    client: ClientInfo,
  ): Promise<EmployeeHrSettingsView> {
    const organizationId = await this.access.resolveOrganization(
      ctx,
      PERMISSIONS.EMPLOYEES_CONFIGURE,
      dto.organizationId,
    );
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.organizationHrSettings.findUnique({ where: { organizationId } });
      await tx.organizationHrSettings.upsert({
        where: { organizationId },
        create: {
          organizationId,
          documentExpiringDays: dto.documentExpiringDays,
          updatedById: user.id,
        },
        update: { documentExpiringDays: dto.documentExpiringDays, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employees.settings_updated',
          entityType: 'OrganizationHrSettings',
          entityId: organizationId,
          organizationId,
          before: {
            documentExpiringDays: before?.documentExpiringDays ?? DEFAULT_DOCUMENT_EXPIRING_DAYS,
          },
          after: { documentExpiringDays: dto.documentExpiringDays },
          client,
        },
        tx,
      );
    });
    return { organizationId, documentExpiringDays: dto.documentExpiringDays, isDefault: false };
  }
}
