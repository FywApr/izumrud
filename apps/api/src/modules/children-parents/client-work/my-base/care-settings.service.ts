import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type ClientCareSettingsView } from '@izumrud/shared';
import { AppException } from '../../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../../common/http/request-context.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import type { AccessContext } from '../../../access-control/access-context.js';
import { AuditService } from '../../../audit/audit.service.js';
import { DEFAULT_CARE_SETTINGS } from './domain/care-schedule.js';
import type { ClientCareSettingsDto } from './my-base.dto.js';

/**
 * Настройки плановой заботы организации (ТЗ 2.4.2: «уведомления и даты контактов настраиваются в
 * пределах этих сценариев»). Нет строки — значения по умолчанию из ТЗ (3-й день, 2-я неделя, за 3 дня
 * до месяца, квартал); «перед первым продлением» и порог NPS в ТЗ не заданы — Q-ADM-08, Q-ADM-09.
 */
@Injectable()
export class ClientCareSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string): Promise<ClientCareSettingsView> {
    const row = await this.prisma.organizationClientCareSettings.findUnique({
      where: { organizationId },
    });
    const base = row ?? DEFAULT_CARE_SETTINGS;
    return {
      organizationId,
      day3Enabled: base.day3Enabled,
      day3Day: base.day3Day,
      week2Enabled: base.week2Enabled,
      week2Day: base.week2Day,
      beforeRenewalEnabled: base.beforeRenewalEnabled,
      beforeRenewalDays: base.beforeRenewalDays,
      paymentReminderEnabled: base.paymentReminderEnabled,
      paymentReminderDays: base.paymentReminderDays,
      quarterlyEnabled: base.quarterlyEnabled,
      npsPositiveThreshold: base.npsPositiveThreshold,
    };
  }

  private canRead(ctx: AccessContext, organizationId: string) {
    return (
      ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }) ||
      ctx.canAccess(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ, { organizationId }) ||
      ctx.scopeFilter(PERMISSIONS.CLIENT_WORK_MANAGE).kind === 'all' ||
      ctx.canAccess(PERMISSIONS.CLIENT_WORK_MANAGE, { organizationId })
    );
  }

  async getFor(ctx: AccessContext, organizationId: string) {
    let ok = this.canRead(ctx, organizationId);
    if (!ok) {
      // Администратор уровня филиала: чтение настроек своей организации.
      const f = ctx.scopeFilter(PERMISSIONS.CLIENT_WORK_MANAGE);
      if (f.kind === 'scoped' && f.branchIds.length)
        ok =
          (await this.prisma.branch.count({
            where: { organizationId, id: { in: f.branchIds } },
          })) > 0;
    }
    if (!ok) throw AppException.notFound('Организация не найдена');
    return this.get(organizationId);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: ClientCareSettingsDto,
    client: ClientInfo,
  ): Promise<ClientCareSettingsView> {
    if (!ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }))
      throw AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
    const data = Object.fromEntries(
      Object.entries(dto).filter(([, v]) => v !== undefined),
    ) as Partial<Omit<ClientCareSettingsView, 'organizationId'>>;
    const before = await this.get(organizationId);
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationClientCareSettings.upsert({
        where: { organizationId },
        create: { organizationId, updatedById: user.id, ...data },
        update: { updatedById: user.id, ...data },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'client_care_settings.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          before: { ...before },
          after: { ...before, ...data },
          client,
        },
        tx,
      );
    });
    return this.get(organizationId);
  }
}
