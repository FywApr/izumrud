import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS, type TransferPreview, type TransferPreviewPart } from '@izumrud/shared';
import type { Request } from 'express';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import { RequirePermissions } from '../access-control/require-permissions.decorator.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import { dateOnly, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { requiresGroup } from '../enrollments-services/domain/enrollment-rules.js';
import { EnrollmentsService } from '../enrollments-services/services/enrollments.service.js';
import { ServiceOperationsService } from '../enrollments-services/services/service-operations.service.js';
import {
  CONDITION_INCLUDE,
  ServiceSupport,
} from '../enrollments-services/services/service-support.js';
import { TransferPreviewDto } from '../enrollments-services/services/services.dto.js';
import { D, money } from './domain/money.js';
import { RecalculationsService, type TransferCondition } from './recalculations.service.js';

/**
 * Предпросмотр денег перед переводом (Доработки 17.12.2026, ПР3, ПР4). Только чтение: ничего не
 * сохраняется. Условия нового периода строит тот же `ConditionBuilder`, что и сам перевод
 * (совместимость тарифа с группой, дни группы), деньги считает та же функция месяца перевода,
 * что и предпросмотр проведённого перевода (`GET /finance/transfers/:id/recalc-preview`).
 * Финансовые суммы возвращаются только при finance.read.
 */
@Injectable()
export class TransferPreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: ServiceSupport,
    private readonly policy: ChildrenAccessPolicy,
    private readonly operations: ServiceOperationsService,
    private readonly enrollments: EnrollmentsService,
    private readonly recalcs: RecalculationsService,
  ) {}

  async preview(ctx: AccessContext, id: string, dto: TransferPreviewDto): Promise<TransferPreview> {
    const scope = await this.support.assertService(ctx, id, PERMISSIONS.SERVICES_TRANSFER);
    const target = await this.policy.resolveBranch(
      ctx,
      dto.branchId,
      PERMISSIONS.SERVICES_TRANSFER,
    );
    if (!isRealDate(dto.transferDate)) throw AppException.badRequest('Некорректная дата перевода');
    if (dto.transferDate < todayIso())
      throw AppException.badRequest('Дата перевода не может быть в прошлом');
    if (scope.status !== 'ACTIVE') throw AppException.conflict('Услуга завершена');

    const service = await this.prisma.childService.findUniqueOrThrow({ where: { id } });
    const current = await this.prisma.childServiceCondition.findFirst({
      where: { serviceId: id, validTo: null },
      include: CONDITION_INCLUDE,
    });
    if (!current) throw AppException.conflict('У услуги нет действующих условий');
    if (dto.transferDate < dateOnly(current.validFrom))
      throw AppException.badRequest('Дата перевода раньше начала действующих условий');

    // Значения по умолчанию (ПР3): совместимые с группой тарифы, первый совместимый, дни группы.
    const options = await this.enrollments.options(ctx, {
      branchId: target.id,
      groupId: dto.groupId,
      coachId: dto.coachId,
    });
    const group = dto.groupId ? options.groups.find((g) => g.id === dto.groupId) : undefined;
    if (dto.groupId && !group)
      throw AppException.badRequest('Группа не найдена в выбранном филиале');
    const compatible = options.tariffs.filter(
      (t) => t.category === service.category && t.compatible,
    );
    const defaultTariff = compatible.find((t) => t.id === current.tariffId) ?? compatible[0];
    if (!defaultTariff && !dto.tariffId)
      throw AppException.badRequest('Для выбранной группы нет совместимых тарифов');
    const tariffId = dto.tariffId ?? defaultTariff!.id;
    const chosen = options.tariffs.find((t) => t.id === tariffId);
    const groupSlots = [...(group?.slots ?? [])].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
    const need = chosen?.lessonsPerWeek ?? groupSlots.length;
    const needsDays = requiresGroup(service.category);
    const slotIds = dto.slotIds ?? (needsDays ? groupSlots.slice(0, need).map((s) => s.id) : []);

    const { built } = await this.operations.buildTransferCondition(
      this.prisma,
      service,
      current,
      target.id,
      {
        groupId: dto.groupId,
        coachId: dto.coachId,
        tariffId,
        slotIds,
        childTimes: dto.childTimes,
        transferDate: dto.transferDate,
      },
    );

    const toCondition: TransferCondition = {
      id: 'preview',
      validFrom: parseDateOnly(dto.transferDate),
      validTo: null,
      parentAmount: built.price.parentAmount,
      tariffId: built.tariff.id,
      coachId: built.coachId,
      slots: built.slots.map((s) => ({ dayOfWeek: s.dayOfWeek })),
    };
    const r = await this.recalcs.computeTransferMonth({
      transferId: null,
      serviceId: id,
      transferDate: parseDateOnly(dto.transferDate),
      fromCondition: current,
      toCondition,
    });
    const coach = built.coachId
      ? await this.prisma.coach.findUnique({
          where: { id: built.coachId },
          select: { id: true, fullName: true },
        })
      : null;

    const moneyVisible = ctx.canAccess(PERMISSIONS.FINANCE_READ, {
      organizationId: scope.organizationId,
      branchId: scope.branchId,
    });
    const show = (v: string) => (moneyVisible ? v : null);
    const fromRef = {
      group: current.group,
      coach: current.coach,
      tariff: { id: current.tariff.id, name: current.tariff.name },
    };
    const toRef = {
      group: built.group,
      coach,
      tariff: { id: built.tariff.id, name: built.tariff.name },
    };
    const part = (p: NonNullable<typeof r.before>, ref: typeof fromRef): TransferPreviewPart => ({
      from: p.from,
      to: p.to,
      days: p.days,
      lessons: p.lessons,
      lessonsInMonth: p.lessonsInMonth,
      group: ref.group,
      coach: ref.coach,
      tariff: ref.tariff,
      monthlyPrice: show(p.monthlyPrice),
      amount: show(p.amount),
    });
    const difference = r.charged ? D(r.difference) : null;
    return {
      serviceId: id,
      transferDate: dto.transferDate,
      month: r.month,
      daysInMonth: r.daysInMonth,
      from: {
        branch: current.branch,
        ...fromRef,
        validFrom: dateOnly(current.validFrom),
        finalPrice: show(money(current.finalPrice)),
        parentAmount: show(money(current.parentAmount)),
      },
      to: {
        branch: { id: built.branch.id, name: built.branch.name },
        ...toRef,
        validFrom: dto.transferDate,
        finalPrice: show(money(built.price.finalPrice)),
        parentAmount: show(money(built.price.parentAmount)),
      },
      before: r.before ? part(r.before, fromRef) : null,
      after: part(r.after, toRef),
      sameTariff: r.sameTariff,
      total: show(r.total),
      charged: moneyVisible ? r.charged : null,
      difference: moneyVisible && difference ? money(difference) : null,
      toPay: moneyVisible && difference ? money(difference.gt(0) ? difference : 0) : null,
      remainder: moneyVisible && difference ? money(difference.lt(0) ? difference.neg() : 0) : null,
      ruleNotice: r.ruleNotice,
      moneyVisible,
      defaults: {
        compatibleTariffs: compatible.map((t) => ({
          id: t.id,
          name: t.name,
          lessonsPerWeek: t.lessonsPerWeek,
        })),
        tariffId,
        tariffName: chosen?.name ?? built.tariff.name,
        groupSlots: groupSlots.map((s) => ({
          slotId: s.id,
          dayOfWeek: s.dayOfWeek,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
        })),
        slotIds,
        allGroupDaysSelected:
          needsDays && groupSlots.length > 0 && slotIds.length === groupSlots.length,
        usedDefaultTariff: dto.tariffId === undefined,
        usedDefaultSlots: dto.slotIds === undefined,
      },
    };
  }
}

@ApiTags('enrollments')
@ApiBearerAuth()
@Controller()
export class TransferPreviewController {
  constructor(
    private readonly preview: TransferPreviewService,
    private readonly access: AccessControlService,
  ) {}

  @Post('services/:id/transfer/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.SERVICES_TRANSFER)
  @ApiOperation({
    summary:
      'Предпросмотр перевода без записи: прежний и новый период с суммами, к доплате/остаток, значения по умолчанию (совместимый тариф, дни группы). Суммы — при finance.read',
  })
  async run(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferPreviewDto,
  ) {
    return this.preview.preview(await this.access.getContext(req), id, dto);
  }
}
