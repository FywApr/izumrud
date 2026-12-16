import { Injectable } from '@nestjs/common';
import {
  DEFAULT_RETENTION_TARGET_PERCENT,
  PERMISSIONS,
  type AnalyticsSettingsView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { D, Decimal } from '../finance/domain/money.js';
import type { AnalyticsSettingsDto } from './analytics.dto.js';

/**
 * Настройки аналитики организации: цель удержания (ТЗ 2.4.3, по умолчанию 95 %) и флаги правил
 * риска ТЗ 2.4.2 (по умолчанию выключены — Q-ADM-02, ADR-051). Изменение — только `client_work.configure`
 * в области организации, с записью в аудит в той же транзакции.
 */
@Injectable()
export class AnalyticsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string): Promise<AnalyticsSettingsView> {
    const row = await this.prisma.organizationAnalyticsSettings.findUnique({
      where: { organizationId },
    });
    return {
      organizationId,
      retentionTargetPercent: row
        ? D(row.retentionTargetPercent).toFixed(1)
        : DEFAULT_RETENTION_TARGET_PERCENT,
      lowAttendanceRiskEnabled: row?.lowAttendanceRiskEnabled ?? false,
      noMedicalClearanceRiskEnabled: row?.noMedicalClearanceRiskEnabled ?? false,
    };
  }

  /** Чтение настроек доступно при праве клиентской аналитики или настройки в области организации. */
  async getFor(ctx: AccessContext, organizationId: string) {
    const ok =
      ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }) ||
      ctx.canAccess(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ, { organizationId });
    if (!ok) throw AppException.notFound('Организация не найдена');
    return this.get(organizationId);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: AnalyticsSettingsDto,
    client: ClientInfo,
  ): Promise<AnalyticsSettingsView> {
    if (!ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }))
      throw AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
    const data: {
      retentionTargetPercent?: Decimal;
      lowAttendanceRiskEnabled?: boolean;
      noMedicalClearanceRiskEnabled?: boolean;
    } = {};
    if (dto.retentionTargetPercent !== undefined) {
      const v = new Decimal(dto.retentionTargetPercent.replace(',', '.'));
      if (v.lt(0) || v.gt(100))
        throw AppException.validation([
          { field: 'retentionTargetPercent', messages: ['От 0 до 100'] },
        ]);
      data.retentionTargetPercent = v.toDecimalPlaces(2);
    }
    if (dto.lowAttendanceRiskEnabled !== undefined)
      data.lowAttendanceRiskEnabled = dto.lowAttendanceRiskEnabled;
    if (dto.noMedicalClearanceRiskEnabled !== undefined)
      data.noMedicalClearanceRiskEnabled = dto.noMedicalClearanceRiskEnabled;
    const before = await this.get(organizationId);
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationAnalyticsSettings.upsert({
        where: { organizationId },
        create: { organizationId, updatedById: user.id, ...data },
        update: { updatedById: user.id, ...data },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'analytics_settings.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          before: { ...before },
          after: {
            ...before,
            ...(data.retentionTargetPercent
              ? { retentionTargetPercent: data.retentionTargetPercent.toFixed(1) }
              : {}),
            ...(data.lowAttendanceRiskEnabled !== undefined
              ? { lowAttendanceRiskEnabled: data.lowAttendanceRiskEnabled }
              : {}),
            ...(data.noMedicalClearanceRiskEnabled !== undefined
              ? { noMedicalClearanceRiskEnabled: data.noMedicalClearanceRiskEnabled }
              : {}),
          },
          client,
        },
        tx,
      );
    });
    return this.get(organizationId);
  }
}
