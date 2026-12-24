import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FinanceSettingsPatch,
  type FinanceSettingsView,
  type PartialFirstMonthMode,
  type PartialFirstMonthTrigger,
} from '@izumrud/shared';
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
      autoOffsetOnAccrual: row?.autoOffsetOnAccrual ?? true,
      partialFirstMonthMode: row?.partialFirstMonthMode ?? 'PRORATE',
      partialFirstMonthTrigger: row?.partialFirstMonthTrigger ?? null,
      partialFirstMonthSince: row?.partialFirstMonthSince?.toISOString() ?? null,
      awaitingReminderEnabled: row?.awaitingReminderEnabled ?? false,
      awaitingReminderTime: row?.awaitingReminderTime ?? '18:00',
    };
  }

  /**
   * Ф2 (ADR-085) и А1 (напоминание): режим первого неполного месяца и напоминание продавцу.
   * Режим FULL_THEN_RECALC требует выбранного момента перерасчёта; действует только для услуг,
   * созданных после включения; прежние начисления PRORATED не меняются. По умолчанию всё выключено.
   */
  async patch(
    ctx: AccessContext,
    user: RequestUser,
    dto: FinanceSettingsPatch,
    client: ClientInfo,
  ): Promise<FinanceSettingsView> {
    if (!ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, { organizationId: dto.organizationId }))
      throw AppException.forbidden('Настройка начислений — на уровне организации');
    const prev = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId: dto.organizationId },
    });
    const mode: PartialFirstMonthMode =
      dto.partialFirstMonthMode ?? prev?.partialFirstMonthMode ?? 'PRORATE';
    const trigger: PartialFirstMonthTrigger | null =
      dto.partialFirstMonthTrigger !== undefined
        ? dto.partialFirstMonthTrigger
        : (prev?.partialFirstMonthTrigger ?? null);
    if (mode === 'FULL_THEN_RECALC' && !trigger)
      throw AppException.validation([
        {
          field: 'partialFirstMonthTrigger',
          messages: ['Выберите момент перерасчёта: после оплаты или после первого занятия'],
        },
      ]);
    const wasFull = prev?.partialFirstMonthMode === 'FULL_THEN_RECALC';
    const since =
      mode === 'FULL_THEN_RECALC'
        ? wasFull
          ? (prev?.partialFirstMonthSince ?? new Date())
          : new Date()
        : null;
    const time = dto.awaitingReminderTime ?? prev?.awaitingReminderTime ?? '18:00';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      throw AppException.validation([
        { field: 'awaitingReminderTime', messages: ['Время в формате ЧЧ:ММ'] },
      ]);
    const enabled = dto.awaitingReminderEnabled ?? prev?.awaitingReminderEnabled ?? false;
    const data = {
      partialFirstMonthMode: mode,
      partialFirstMonthTrigger: trigger,
      partialFirstMonthSince: since,
      awaitingReminderEnabled: enabled,
      awaitingReminderTime: time,
      updatedById: user.id,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationFinanceSettings.upsert({
        where: { organizationId: dto.organizationId },
        create: { organizationId: dto.organizationId, ...data },
        update: data,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.settings_updated',
          entityType: 'Organization',
          entityId: dto.organizationId,
          organizationId: dto.organizationId,
          before: {
            partialFirstMonthMode: prev?.partialFirstMonthMode ?? 'PRORATE',
            partialFirstMonthTrigger: prev?.partialFirstMonthTrigger ?? null,
            awaitingReminderEnabled: prev?.awaitingReminderEnabled ?? false,
            awaitingReminderTime: prev?.awaitingReminderTime ?? '18:00',
          },
          after: {
            partialFirstMonthMode: mode,
            partialFirstMonthTrigger: trigger,
            awaitingReminderEnabled: enabled,
            awaitingReminderTime: time,
          },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, dto.organizationId);
  }

  async set(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      organizationId: string;
      accrualStartMonth?: string | null;
      autoOffsetOnAccrual?: boolean;
    },
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, { organizationId: dto.organizationId }))
      throw AppException.forbidden('Настройка начислений — на уровне организации');
    const prev = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId: dto.organizationId },
    });
    const prevMonth = prev?.accrualStartMonth ? dateOnly(prev.accrualStartMonth) : null;
    const month =
      dto.accrualStartMonth === undefined
        ? prevMonth
        : dto.accrualStartMonth
          ? monthStart(
              dto.accrualStartMonth.length === 7
                ? `${dto.accrualStartMonth}-01`
                : dto.accrualStartMonth,
            )
          : null;
    if (month !== prevMonth) {
      if (prevMonth && month === null)
        throw AppException.conflict('Автоначисление уже запущено: отключение не предусмотрено ТЗ');
      if (prevMonth) {
        const exists = await this.prisma.charge.count({
          where: { organizationId: dto.organizationId },
        });
        if (exists)
          throw AppException.conflict('Месяц запуска нельзя изменить: начисления уже сформированы');
      }
    }
    const autoOffset = dto.autoOffsetOnAccrual ?? prev?.autoOffsetOnAccrual ?? true;
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationFinanceSettings.upsert({
        where: { organizationId: dto.organizationId },
        create: {
          organizationId: dto.organizationId,
          accrualStartMonth: month ? asDate(month) : null,
          autoOffsetOnAccrual: autoOffset,
          updatedById: user.id,
        },
        update: {
          accrualStartMonth: month ? asDate(month) : null,
          autoOffsetOnAccrual: autoOffset,
          updatedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.settings_updated',
          entityType: 'Organization',
          entityId: dto.organizationId,
          organizationId: dto.organizationId,
          before: {
            accrualStartMonth: prevMonth,
            autoOffsetOnAccrual: prev?.autoOffsetOnAccrual ?? true,
          },
          after: { accrualStartMonth: month, autoOffsetOnAccrual: autoOffset },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, dto.organizationId);
  }
}
