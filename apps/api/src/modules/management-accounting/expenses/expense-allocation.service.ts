import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ExpenseAllocationMethod,
  type ExpenseAllocationSettingView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertOrgLevel } from '../pnl/pnl-scope.js';

const NOTE = `Метод распределения общесетевых расходов ТЗ не задаёт (вопрос на согласовании с заказчиком): по умолчанию метод не выбран и распределения нет`;

/**
 * Настройка распределения общесетевых расходов (Q-FIN-OPIU-03). По умолчанию метода нет — расходы показаны
 * отдельной строкой и НЕ распределяются. Значения EQUAL/BY_INCOME — предварительные кандидаты, включаются
 * только явным действием `pnl.settings.manage`.
 */
@Injectable()
export class ExpenseAllocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string): Promise<ExpenseAllocationSettingView> {
    const row = await this.prisma.expenseAllocationSetting.findUnique({
      where: { organizationId },
    });
    return {
      organizationId,
      method: row?.method ?? null,
      enabled: row?.enabled ?? false,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      note: NOTE,
    };
  }

  async read(ctx: AccessContext, organizationId?: string) {
    const org = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      PERMISSIONS.PNL_SETTINGS_MANAGE,
      organizationId,
    );
    await assertOrgLevel(ctx, PERMISSIONS.PNL_SETTINGS_MANAGE, org);
    return this.get(org);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    dto: { organizationId?: string; method: ExpenseAllocationMethod | null; enabled: boolean },
    client: ClientInfo,
  ) {
    const org = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      PERMISSIONS.PNL_SETTINGS_MANAGE,
      dto.organizationId,
    );
    await assertOrgLevel(ctx, PERMISSIONS.PNL_SETTINGS_MANAGE, org);
    if (!(await this.prisma.organization.findUnique({ where: { id: org }, select: { id: true } })))
      throw AppException.notFound('Организация не найдена');
    if (dto.enabled && !dto.method)
      throw AppException.validation([
        { field: 'method', messages: ['Для включения распределения выберите метод'] },
      ]);
    const before = await this.get(org);
    await this.prisma.$transaction(async (tx) => {
      await tx.expenseAllocationSetting.upsert({
        where: { organizationId: org },
        create: {
          organizationId: org,
          method: dto.method,
          enabled: dto.enabled,
          updatedById: user.id,
        },
        update: {
          method: dto.method,
          enabled: dto.enabled,
          updatedById: user.id,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'expense_allocation.update',
          entityType: 'ExpenseAllocationSetting',
          entityId: org,
          organizationId: org,
          before: { method: before.method, enabled: before.enabled },
          after: { method: dto.method, enabled: dto.enabled },
          client,
        },
        tx,
      );
    });
    return this.get(org);
  }
}
