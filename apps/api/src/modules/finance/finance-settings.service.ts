import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type FinanceSettingsView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { monthStart } from './domain/billing.js';
import { asDate, dateOnly } from './finance-core.js';

/**
 * Технические настройки финансов организации. Месяц запуска автоначисления задаёт
 * уполномоченный сотрудник явно (перенос из «Зеро» — Q-D2): начисления задним числом за месяцы
 * до запуска не создаются.
 */
@Injectable()
export class FinanceSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(ctx: AccessContext, organizationId: string): Promise<FinanceSettingsView> {
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_READ, { organizationId }) &&
      !ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, { organizationId })
    )
      throw AppException.forbidden();
    const row = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId },
    });
    return {
      organizationId,
      accrualStartMonth: row?.accrualStartMonth
        ? dateOnly(row.accrualStartMonth).slice(0, 7)
        : null,
    };
  }

  async set(
    ctx: AccessContext,
    user: RequestUser,
    dto: { organizationId: string; accrualStartMonth: string | null },
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, { organizationId: dto.organizationId }))
      throw AppException.forbidden('Настройка начислений — на уровне организации');
    const prev = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId: dto.organizationId },
    });
    if (prev?.accrualStartMonth && dto.accrualStartMonth === null)
      throw AppException.conflict('Автоначисление уже запущено: отключение не предусмотрено ТЗ');
    if (prev?.accrualStartMonth) {
      const exists = await this.prisma.charge.count({
        where: { organizationId: dto.organizationId },
      });
      if (exists)
        throw AppException.conflict('Месяц запуска нельзя изменить: начисления уже сформированы');
    }
    const month = dto.accrualStartMonth
      ? monthStart(
          dto.accrualStartMonth.length === 7
            ? `${dto.accrualStartMonth}-01`
            : dto.accrualStartMonth,
        )
      : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationFinanceSettings.upsert({
        where: { organizationId: dto.organizationId },
        create: {
          organizationId: dto.organizationId,
          accrualStartMonth: month ? asDate(month) : null,
          updatedById: user.id,
        },
        update: { accrualStartMonth: month ? asDate(month) : null, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.settings_updated',
          entityType: 'Organization',
          entityId: dto.organizationId,
          organizationId: dto.organizationId,
          before: {
            accrualStartMonth: prev?.accrualStartMonth ? dateOnly(prev.accrualStartMonth) : null,
          },
          after: { accrualStartMonth: month },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, dto.organizationId);
  }
}
