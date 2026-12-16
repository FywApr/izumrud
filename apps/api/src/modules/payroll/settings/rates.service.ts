import { Injectable } from '@nestjs/common';
import {
  PAYROLL_AUDIT_ACTIONS,
  RATE_LESSON_KINDS,
  type CoachRateView,
  type EffectiveRateView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import type { CoachRateListQueryDto, CreateCoachRateDto } from './payroll-settings.dto.js';
import { PayTermsService } from './pay-terms.service.js';
import { PayrollPeriodGuard } from './period-guard.service.js';
import {
  asDate,
  assertAppendOnly,
  assertCanManage,
  assertCanRead,
  currentMonthStart,
  dayBefore,
  issue,
  lockKey,
  mapDbError,
  parseDecimal,
  parseMonth,
} from './settings-common.js';
import { rateView } from './settings-views.js';

/**
 * Ставки по видам занятий (ТЗ 2.3.11): персональные (сотрудник) и по должности-шаблону, с версиями
 * «с месяца». Значений по умолчанию нет (Q-PAY-01): нет версии — «Ставка не задана», а не 0.
 */
@Injectable()
export class RatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periodGuard: PayrollPeriodGuard,
    private readonly payTerms: PayTermsService,
  ) {}

  async list(ctx: AccessContext, q: CoachRateListQueryDto): Promise<CoachRateView[]> {
    assertCanRead(ctx, q.organizationId);
    const from = asDate(currentMonthStart());
    const rows = await this.prisma.payrollRateVersion.findMany({
      where: {
        organizationId: q.organizationId,
        ...(q.employeeId ? { employeeId: q.employeeId } : {}),
        ...(q.positionId ? { positionId: q.positionId } : {}),
        ...(q.lessonKind ? { lessonKind: q.lessonKind } : {}),
        ...(q.currentOnly ? { OR: [{ validTo: null }, { validTo: { gte: from } }] } : {}),
      },
      orderBy: [{ lessonKind: 'asc' }, { validFrom: 'desc' }],
      take: 1000,
    });
    return rows.map(rateView);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateCoachRateDto,
    client: ClientInfo,
  ): Promise<CoachRateView> {
    assertCanManage(ctx, dto.organizationId);
    if ((dto.employeeId ? 1 : 0) + (dto.positionId ? 1 : 0) !== 1)
      issue('employeeId', 'Укажите ровно одно: сотрудника (персональная ставка) или должность');
    const validFrom = parseMonth(dto.validFrom);
    await this.periodGuard.assertEditable(dto.organizationId, validFrom);
    const value =
      dto.rateMode === 'PERCENT'
        ? parseDecimal(dto.value, 'percent', 'value')
        : parseDecimal(dto.value, 'money', 'value');

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (dto.employeeId) {
          const e = await tx.employee.findFirst({
            where: { id: dto.employeeId, organizationId: dto.organizationId },
            select: { id: true },
          });
          if (!e) throw AppException.notFound('Сотрудник не найден');
        } else {
          const p = await tx.position.findFirst({
            where: { id: dto.positionId, organizationId: dto.organizationId },
            select: { id: true },
          });
          if (!p) throw AppException.notFound('Должность не найдена');
        }
        const target = dto.employeeId
          ? { employeeId: dto.employeeId }
          : { positionId: dto.positionId };
        await lockKey(tx, `payroll:rate:${dto.employeeId ?? dto.positionId}:${dto.lessonKind}`);
        const latest = await tx.payrollRateVersion.findFirst({
          where: { ...target, lessonKind: dto.lessonKind },
          orderBy: { validFrom: 'desc' },
        });
        assertAppendOnly(latest?.validFrom ?? null, validFrom);
        if (latest && latest.validTo === null) {
          await tx.payrollRateVersion.update({
            where: { id: latest.id },
            data: { validTo: asDate(dayBefore(validFrom)) },
          });
        }
        const created = await tx.payrollRateVersion.create({
          data: {
            organizationId: dto.organizationId,
            ...target,
            lessonKind: dto.lessonKind,
            rateMode: dto.rateMode,
            percentValue: dto.rateMode === 'PERCENT' ? value : null,
            amountValue: dto.rateMode === 'FIXED_AMOUNT' ? value : null,
            validFrom: asDate(validFrom),
            reason: dto.reason?.trim() || null,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.RATE_CREATED,
            entityType: 'PayrollRateVersion',
            entityId: created.id,
            organizationId: dto.organizationId,
            before: latest
              ? {
                  rateMode: latest.rateMode,
                  percentValue: latest.percentValue?.toFixed(4) ?? null,
                  amountValue: latest.amountValue?.toFixed(2) ?? null,
                }
              : null,
            after: {
              ...target,
              lessonKind: created.lessonKind,
              rateMode: created.rateMode,
              percentValue: created.percentValue?.toFixed(4) ?? null,
              amountValue: created.amountValue?.toFixed(2) ?? null,
              validFrom,
              reason: created.reason,
            },
            client,
          },
          tx,
        );
        return created;
      });
      return rateView(row);
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  /**
   * Действующие ставки сотрудника на месяц по каждому виду: персональная, иначе по должности
   * (основное назначение на месяц), иначе «не задана» (rate = null).
   */
  async effective(
    ctx: AccessContext,
    employeeId: string,
    monthRaw?: string,
  ): Promise<EffectiveRateView[]> {
    const employee = await this.payTerms.employeeInScope(ctx, employeeId, 'read');
    const month = monthRaw ? parseMonth(monthRaw, 'month') : currentMonthStart();
    return this.resolve(this.prisma, employee.organizationId, employeeId, month);
  }

  async resolve(
    db: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    employeeId: string,
    month: string,
  ): Promise<EffectiveRateView[]> {
    const start = asDate(month);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const assignment = await db.employeeAssignment.findFirst({
      where: {
        employeeId,
        isPrimary: true,
        validFrom: { lte: end },
        OR: [{ validTo: null }, { validTo: { gte: start } }],
      },
      orderBy: { validFrom: 'desc' },
      select: { positionId: true },
    });
    const covers: Prisma.PayrollRateVersionWhereInput = {
      organizationId,
      validFrom: { lte: start },
      OR: [{ validTo: null }, { validTo: { gte: start } }],
    };
    const rows = await db.payrollRateVersion.findMany({
      where: {
        ...covers,
        AND: [
          {
            OR: [{ employeeId }, ...(assignment ? [{ positionId: assignment.positionId }] : [])],
          },
        ],
      },
    });
    return RATE_LESSON_KINDS.map((lessonKind) => {
      const personal = rows.find((r) => r.employeeId === employeeId && r.lessonKind === lessonKind);
      const byPosition = rows.find((r) => r.positionId !== null && r.lessonKind === lessonKind);
      const chosen = personal ?? byPosition ?? null;
      return {
        lessonKind,
        rate: chosen ? rateView(chosen) : null,
        source: personal ? ('PERSONAL' as const) : byPosition ? ('POSITION' as const) : null,
      };
    });
  }
}
