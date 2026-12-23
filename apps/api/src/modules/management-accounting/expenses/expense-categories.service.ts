import { Injectable } from '@nestjs/common';
import { BASE_EXPENSE_CATEGORIES, PERMISSIONS, type ExpenseCategoryView } from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';

const P = PERMISSIONS;

type Row = Prisma.ExpenseCategoryGetPayload<object>;
const view = (r: Row): ExpenseCategoryView => ({
  id: r.id,
  organizationId: r.organizationId,
  code: r.code,
  name: r.name,
  isBase: r.isBase,
  isPayroll: r.isPayroll,
  status: r.status,
  sortOrder: r.sortOrder,
});

/** Справочник статей расходов (ТЗ 2.5.16): 6 базовых статей + пользовательские; архив не удаляет историю. */
@Injectable()
export class ExpenseCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Базовые статьи создаются идемпотентно при первом обращении к организации (seed на организацию). */
  async ensureBase(organizationId: string): Promise<void> {
    await this.prisma.expenseCategory.createMany({
      data: BASE_EXPENSE_CATEGORIES.map((c) => ({
        organizationId,
        code: c.code,
        name: c.name,
        isBase: true,
        sortOrder: c.sortOrder,
      })),
      skipDuplicates: true,
    });
  }

  private async orgFor(ctx: AccessContext, permission: typeof P.EXPENSES_READ, requested?: string) {
    const orgId = await resolveOrganizationForRequest(this.prisma, ctx, permission, requested);
    if (!ctx.has(permission)) throw AppException.forbidden();
    const f = ctx.scopeFilter(permission);
    if (!ctx.canAccessAny(permission, orgId, f.kind === 'scoped' ? f.branchIds : []))
      throw AppException.notFound('Организация не найдена');
    if (
      !(await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } }))
    )
      throw AppException.notFound('Организация не найдена');
    return orgId;
  }

  async list(ctx: AccessContext, organizationId?: string, includeArchived = false) {
    const orgId = await this.orgFor(ctx, P.EXPENSES_READ, organizationId);
    await this.ensureBase(orgId);
    const rows = await this.prisma.expenseCategory.findMany({
      where: { organizationId: orgId, ...(includeArchived ? {} : { status: 'ACTIVE' }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(view);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: { organizationId?: string; name: string; isPayroll?: boolean },
    client: ClientInfo,
  ): Promise<ExpenseCategoryView> {
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.EXPENSE_CATEGORIES_MANAGE,
      dto.organizationId,
    );
    if (!ctx.has(P.EXPENSE_CATEGORIES_MANAGE)) throw AppException.forbidden();
    if (!ctx.canAccess(P.EXPENSE_CATEGORIES_MANAGE, { organizationId: orgId }))
      throw AppException.notFound('Организация не найдена');
    if (
      !(await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } }))
    )
      throw AppException.notFound('Организация не найдена');
    // Зарплатная статья открывает ручной ввод зарплаты — только по отдельному праву (ТЗ 2.5.16).
    if (dto.isPayroll && !ctx.canAccess(P.EXPENSES_PAYROLL_MANUAL, { organizationId: orgId }))
      throw AppException.forbidden(
        'Зарплатную статью создаёт только пользователь с правом ручного ввода зарплаты',
      );
    const name = dto.name.trim();
    if (!name) throw AppException.validation([{ field: 'name', messages: ['Укажите название'] }]);
    await this.ensureBase(orgId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.expenseCategory.create({
          data: {
            organizationId: orgId,
            name,
            isPayroll: !!dto.isPayroll,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'expense_category.create',
            entityType: 'ExpenseCategory',
            entityId: row.id,
            organizationId: orgId,
            after: { name, isPayroll: row.isPayroll },
            client,
          },
          tx,
        );
        return view(row);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Статья с таким названием уже есть');
      throw e;
    }
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' },
    client: ClientInfo,
  ): Promise<ExpenseCategoryView> {
    const row = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!row) throw AppException.notFound('Статья не найдена');
    if (!ctx.has(P.EXPENSE_CATEGORIES_MANAGE)) throw AppException.forbidden();
    if (!ctx.canAccess(P.EXPENSE_CATEGORIES_MANAGE, { organizationId: row.organizationId }))
      throw AppException.notFound('Статья не найдена');
    const data: Prisma.ExpenseCategoryUpdateInput = {};
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw AppException.validation([{ field: 'name', messages: ['Укажите название'] }]);
      if (row.isBase)
        throw AppException.conflict(
          'Базовую статью нельзя переименовать: её можно только архивировать',
        );
      data.name = name;
    }
    if (dto.status !== undefined) data.status = dto.status;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const next = await tx.expenseCategory.update({ where: { id }, data });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'expense_category.update',
            entityType: 'ExpenseCategory',
            entityId: id,
            organizationId: row.organizationId,
            before: { name: row.name, status: row.status },
            after: { name: next.name, status: next.status },
            client,
          },
          tx,
        );
        return view(next);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw AppException.conflict('Статья с таким названием уже есть');
      throw e;
    }
  }
}
