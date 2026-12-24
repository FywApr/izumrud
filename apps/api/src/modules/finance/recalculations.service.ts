import { myCoachIds, myServiceWhere } from '../tasks/accounting-scope.js';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  RECALC_KIND_LABELS,
  type ChargeCalculation,
  type RecalcKind,
  type RecalcStatus,
  type RecalcView,
  type RecalcWarnings,
  type TransferRecalcPart,
  type TransferRecalcPreview,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import { ChargesService } from './charges.service.js';
import {
  addDays,
  computeSegmentedMonth,
  countLessons,
  daysInclusive,
  monthEnd,
  monthStart,
  recalcEstimate,
  sickDays,
  transferMonthTotal,
  type MonthSegmentInput,
  vacationUsage,
  vacationWarning,
} from './domain/billing.js';
import { D, Decimal, money, parseMoney } from './domain/money.js';
import { FinanceCore, asDate, childView, dateOnly, person, today, ym } from './finance-core.js';
import { FinanceOps } from './finance-ops.js';
import { RECALC_READ_PERMISSIONS, canReadRecalc, recalcScopeWhere } from './recalc-scope.js';

const RECALC_INCLUDE = {
  child: { select: { id: true, lastName: true, firstName: true, middleName: true, code: true } },
  branch: { select: { id: true, name: true } },
  service: { select: { id: true, category: true, tariff: { select: { name: true } } } },
  charge: { select: { id: true, number: true, period: true } },
  childDocument: { select: { id: true, title: true, documentType: true } },
  task: { select: { id: true, number: true } },
  decidedBy: person,
  createdBy: person,
  adjustment: { select: { id: true } },
} satisfies Prisma.RecalculationRequestInclude;
type RecalcRow = Prisma.RecalculationRequestGetPayload<{ include: typeof RECALC_INCLUDE }>;

const REQUEST_TYPE = {
  SICK: 'SICK_RECALC',
  VACATION: 'VACATION_RECALC',
  INDIVIDUAL: 'INDIVIDUAL_RECALC',
  TRANSFER: 'CHARGE_CORRECTION',
} as const;
const ADJ_KIND = {
  SICK: 'RECALC_SICK',
  VACATION: 'RECALC_VACATION',
  INDIVIDUAL: 'RECALC_INDIVIDUAL',
  TRANSFER: 'RECALC_TRANSFER',
} as const;

/** Версия условий для расчёта месяца перевода (сохранённая или предполагаемая при предпросмотре). */
export interface TransferCondition {
  id: string;
  validFrom: Date;
  validTo: Date | null;
  parentAmount: Prisma.Decimal;
  tariffId: string;
  coachId: string | null;
  slots: { dayOfWeek: number }[];
}

const RULE_NOTICE: Record<RecalcKind, string | null> = {
  SICK: 'Формула суммы перерасчёта по справке и граница «10+ дней» не утверждены: сумму указывает согласующий',
  VACATION:
    'Финансовое правило отпуска не утверждено: сумму указывает согласующий; при превышении лимита — «по правилам школы»',
  INDIVIDUAL: null,
  TRANSFER:
    'Требуется согласование правила финансового пересчёта: расчёт по занятиям месяца (Замечания заказчика 30.11.2026, п. 1.1), проводится только подтверждением сотрудника',
};

/**
 * Перерасчёты (ТЗ 2.2.15–2.2.17, 2.1.13). Посещаемость перерасчёт не запускает и не блокирует —
 * табель показывается только для сверки достоверности справки. Сумма, не утверждённая формулой,
 * проводится только решением согласующего. Одно заявление — не более одной операции.
 */
@Injectable()
export class RecalculationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
    private readonly charges: ChargesService,
    private readonly systemTasks: SystemTasksService,
    private readonly audit: AuditService,
  ) {}

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      kind: 'SICK' | 'VACATION' | 'INDIVIDUAL';
      childId: string;
      serviceId: string;
      periodFrom: string;
      periodTo: string;
      basis: string;
      childDocumentId?: string | null;
      basisType?: 'APPLICATION' | 'MEMO' | null;
      requestedAmount?: string | null;
      chargeId?: string | null;
      /** Запрос учёта, из которого проводится операция (Замечания 1.9): привязывается вместо новой задачи. */
      taskId?: string | null;
      requestKey: string;
    },
    client: ClientInfo,
  ): Promise<RecalcView> {
    const repeat = await this.prisma.recalculationRequest.findUnique({
      where: { requestKey: dto.requestKey },
      select: { id: true },
    });
    if (repeat) return this.get(ctx, repeat.id);
    const child = await this.core.childInScope(
      ctx,
      PERMISSIONS.FINANCE_RECALC_REQUEST,
      dto.childId,
    );
    const service = await this.prisma.childService.findUnique({
      where: { id: dto.serviceId },
      select: { id: true, childId: true, branchId: true, organizationId: true },
    });
    if (!service || service.childId !== child.id)
      throw AppException.badRequest('Услуга не относится к ребёнку');
    const basis = dto.basis?.trim();
    if (!basis)
      throw AppException.validation([{ field: 'basis', messages: ['Укажите основание'] }]);
    const { periodFrom: from, periodTo: to } = dto;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from)
      throw AppException.validation([{ field: 'periodTo', messages: ['Некорректный период'] }]);

    const warnings: RecalcWarnings = { vacation: null, sick: null, attendance: null, messages: [] };
    let requestedAmount: Decimal | null = null;
    if (dto.kind === 'SICK') {
      // ТЗ 2.2.15: период всегда в прошлом — дата окончания не позже сегодняшней.
      if (to > today())
        throw AppException.validation([
          {
            field: 'periodTo',
            messages: ['Дата окончания справки не может быть позже сегодняшней'],
          },
        ]);
      if (!dto.childDocumentId)
        throw AppException.validation([
          { field: 'childDocumentId', messages: ['Выберите или загрузите справку о болезни'] },
        ]);
      const doc = await this.prisma.childDocument.findUnique({
        where: { id: dto.childDocumentId },
      });
      if (!doc || doc.childId !== child.id || doc.status !== 'ACTIVE')
        throw AppException.badRequest('Справка не найдена в документах ребёнка');
      if (!['SICK_NOTE', 'MEDICAL_OTHER'].includes(doc.documentType))
        throw AppException.badRequest('Выберите справку о болезни');
      const s = sickDays(from, to);
      if (s.belowAnyReading)
        throw AppException.validation([
          {
            field: 'periodTo',
            messages: [
              `Период ${s.consecutiveDays} дн.: по ТЗ 2.2.15 основание — болезнь от 10 дней подряд`,
            ],
          },
        ]);
      warnings.sick = {
        consecutiveDays: s.consecutiveDays,
        thresholdAmbiguous: s.thresholdAmbiguous,
        meetsStrict: s.meetsStrict,
      };
      if (s.thresholdAmbiguous)
        warnings.messages.push(
          'Ровно 10 дней: граница «более 10+ дней» не утверждена — решение за согласующим',
        );
      if (
        doc.exemptionFrom &&
        doc.exemptionTo &&
        (dateOnly(doc.exemptionFrom) !== from || dateOnly(doc.exemptionTo) !== to)
      )
        warnings.messages.push(
          `Даты в справке: ${dateOnly(doc.exemptionFrom)} — ${dateOnly(doc.exemptionTo)}; проверьте введённый период`,
        );
      warnings.attendance = await this.attendanceStats(child.id, from, to);
    }
    if (dto.kind === 'VACATION') {
      // ТЗ 2.2.16: лимит 30 дней/год, части, будущие периоды; превышение не блокирует.
      const existing = await this.prisma.recalculationRequest.findMany({
        where: { childId: child.id, kind: 'VACATION', status: { in: ['PENDING', 'APPROVED'] } },
        select: { periodFrom: true, periodTo: true },
      });
      const usage = vacationUsage(
        existing.map((e) => ({ from: dateOnly(e.periodFrom), to: dateOnly(e.periodTo) })),
        { from, to },
      );
      warnings.vacation = usage;
      const text = vacationWarning(usage);
      if (text) warnings.messages.push(text);
    }
    if (dto.kind === 'INDIVIDUAL') {
      if (!dto.basisType)
        throw AppException.validation([
          { field: 'basisType', messages: ['Основание: заявление родителя или докладная'] },
        ]);
      if (!dto.childDocumentId)
        throw AppException.validation([
          { field: 'childDocumentId', messages: ['Приложите скан заявления или докладной'] },
        ]);
      const doc = await this.prisma.childDocument.findUnique({
        where: { id: dto.childDocumentId },
        select: { childId: true },
      });
      if (!doc || doc.childId !== child.id)
        throw AppException.badRequest('Документ не относится к ребёнку');
      try {
        requestedAmount = parseMoney(dto.requestedAmount ?? '', 'requestedAmount');
      } catch (error) {
        throw AppException.validation([
          { field: 'requestedAmount', messages: [(error as Error).message] },
        ]);
      }
    }
    const charge = await this.resolveCharge(service.id, dto.chargeId ?? null, from);
    const estimate =
      dto.kind === 'INDIVIDUAL' ? null : await this.estimate(charge?.id ?? null, from, to);

    const id = await this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, child.id);
      const again = await tx.recalculationRequest.findUnique({
        where: { requestKey: dto.requestKey },
        select: { id: true },
      });
      if (again) return again.id;
      const row = await tx.recalculationRequest.create({
        data: {
          organizationId: service.organizationId,
          branchId: service.branchId,
          childId: child.id,
          serviceId: service.id,
          chargeId: charge?.id ?? null,
          kind: dto.kind,
          periodFrom: asDate(from),
          periodTo: asDate(to),
          days: daysInclusive(from, to),
          basis,
          basisType: dto.basisType ?? null,
          childDocumentId: dto.childDocumentId ?? null,
          requestedAmount,
          estimate: (estimate ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          warnings: warnings as unknown as Prisma.InputJsonValue,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      if (dto.taskId) {
        const task = await this.charges.linkableTask(tx, dto.taskId, child.id, 'RECALC', [
          REQUEST_TYPE[dto.kind],
        ]);
        await tx.recalculationRequest.update({ where: { id: row.id }, data: { taskId: task.id } });
      } else
        await this.attachTask(
          tx,
          row.id,
          dto.kind,
          child.id,
          service,
          from,
          to,
          requestedAmount,
          basis,
          user.id,
        );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.recalc_requested',
          entityType: 'RecalculationRequest',
          entityId: row.id,
          organizationId: service.organizationId,
          branchId: service.branchId,
          // Медицинское содержание справки в журнал не попадает — только ссылка на документ.
          data: {
            number: row.number,
            kind: dto.kind,
            childId: child.id,
            periodFrom: from,
            periodTo: to,
            warnings: warnings.messages,
          },
          client,
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }

  /** Предпросмотр перерасчёта перевода (ТЗ 2.1.13, Google Docs) без движения денег. */
  async transferPreview(ctx: AccessContext, transferId: string): Promise<TransferRecalcPreview> {
    const t = await this.loadTransfer(transferId);
    this.assertRecalcReadable(ctx, {
      organizationId: t.service.organizationId,
      branchId: t.service.branchId,
    });
    return this.computeTransfer(t);
  }

  async createTransfer(
    ctx: AccessContext,
    user: RequestUser,
    transferId: string,
    client: ClientInfo,
  ): Promise<RecalcView> {
    const t = await this.loadTransfer(transferId);
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_RECALC_REQUEST, {
      organizationId: t.service.organizationId,
      branchId: t.service.branchId,
    });
    const preview = await this.computeTransfer(t);
    if (!preview.charged)
      throw AppException.conflict(
        'Начисление за месяц перевода не сформировано — пересчитывать нечего',
      );
    if (D(preview.difference).eq(0))
      throw AppException.conflict('Разницы нет: начисление уже соответствует правилу');
    const existing = await this.prisma.recalculationRequest.findFirst({
      where: { transferId, status: { in: ['PENDING', 'APPROVED'] } },
      select: { id: true },
    });
    if (existing) return this.get(ctx, existing.id);
    const month = `${preview.month}-01`;
    const id = await this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, t.service.childId);
      const row = await tx.recalculationRequest.create({
        data: {
          organizationId: t.service.organizationId,
          branchId: t.service.branchId,
          childId: t.service.childId,
          serviceId: t.serviceId,
          chargeId: preview.charged!.chargeId,
          kind: 'TRANSFER',
          periodFrom: asDate(month),
          periodTo: asDate(monthEnd(month)),
          days: preview.daysInMonth,
          basis: `Перевод ${dateOnly(t.transferDate)}: ${t.reason}`,
          requestedAmount: D(preview.difference).abs(),
          estimate: preview as unknown as Prisma.InputJsonValue,
          warnings: {
            vacation: null,
            sick: null,
            attendance: null,
            messages: [preview.ruleNotice],
          } as unknown as Prisma.InputJsonValue,
          transferId,
          createdById: user.id,
        },
      });
      await this.attachTask(
        tx,
        row.id,
        'TRANSFER',
        t.service.childId,
        t.service,
        month,
        monthEnd(month),
        D(preview.difference).abs(),
        row.basis,
        user.id,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.recalc_requested',
          entityType: 'RecalculationRequest',
          entityId: row.id,
          organizationId: t.service.organizationId,
          branchId: t.service.branchId,
          data: {
            number: row.number,
            kind: 'TRANSFER',
            transferId,
            difference: preview.difference,
          },
          client,
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }

  /** Решение согласующего (ТЗ 2.2.17): после одобрения — отдельная корректировка, исходное начисление сохраняется. */
  async decide(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: {
      decision: 'APPROVE' | 'REJECT';
      amount?: string | null;
      chargeId?: string | null;
      comment: string;
    },
    client: ClientInfo,
  ): Promise<RecalcView> {
    const r = await this.prisma.recalculationRequest.findUnique({ where: { id } });
    if (!r) throw AppException.notFound('Заявление не найдено');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_RECALC_APPROVE, r);
    if (r.status !== 'PENDING') throw AppException.conflict('Заявление уже рассмотрено');
    const comment = dto.comment?.trim();
    if (!comment)
      throw AppException.validation([
        { field: 'comment', messages: ['Укажите решение / комментарий'] },
      ]);

    if (dto.decision === 'REJECT') {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.recalculationRequest.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status: 'REJECTED',
            decidedAt: new Date(),
            decidedById: user.id,
            decisionComment: comment,
          },
        });
        if (updated.count !== 1) throw AppException.conflict('Заявление уже рассмотрено');
        if (r.taskId) await this.closeTask(tx, r.taskId, 'REJECTED', comment, user.id);
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.recalc_rejected',
            entityType: 'RecalculationRequest',
            entityId: id,
            organizationId: r.organizationId,
            branchId: r.branchId,
            data: { number: r.number, comment },
            client,
          },
          tx,
        );
      });
      return this.get(ctx, id);
    }

    const chargeId = dto.chargeId ?? r.chargeId;
    if (!chargeId)
      throw AppException.badRequest('Укажите начисление, к которому относится перерасчёт');
    const charge = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      select: { serviceId: true },
    });
    if (!charge || charge.serviceId !== r.serviceId)
      throw AppException.badRequest(
        'Начисление не относится к услуге заявления (или ещё не сформировано)',
      );
    let signed: Decimal;
    if (r.kind === 'TRANSFER') {
      const t = await this.loadTransfer(r.transferId as string);
      const preview = await this.computeTransfer(t);
      signed = D(preview.difference);
      if (signed.eq(0))
        throw AppException.conflict('Разницы нет: начисление уже соответствует правилу');
    } else {
      let amount: Decimal;
      try {
        amount = parseMoney(dto.amount ?? '', 'amount');
      } catch (error) {
        throw AppException.validation([{ field: 'amount', messages: [(error as Error).message] }]);
      }
      signed = amount.neg();
    }

    await this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, r.childId);
      const fresh = await tx.recalculationRequest.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'PENDING') throw AppException.conflict('Заявление уже рассмотрено');
      const posted = await this.ops.postAdjustment(tx, {
        chargeId,
        kind: ADJ_KIND[r.kind],
        amount: signed,
        reason: `${RECALC_KIND_LABELS[r.kind]} ${r.number}: ${comment}`,
        sourceKey: `recalc:${id}`,
        userId: user.id,
        recalculationId: id,
        taskId: r.taskId,
        client,
        auditAction: 'finance.recalc_posted',
        auditData: {
          recalculationId: id,
          ...(r.kind === 'TRANSFER' && (r.estimate as { segments?: unknown } | null)?.segments
            ? { segments: (r.estimate as { segments: unknown }).segments }
            : {}),
        },
      });
      await tx.recalculationRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approvedAmount: signed.abs(),
          chargeId,
          decidedAt: new Date(),
          decidedById: user.id,
          decisionComment: comment,
        },
      });
      if (r.taskId) {
        const task = await tx.task.findUnique({
          where: { id: r.taskId },
          select: { status: true, financialOperationRef: true },
        });
        if (
          task &&
          !task.financialOperationRef &&
          ['SUBMITTED', 'IN_PROGRESS', 'ON_APPROVAL'].includes(task.status)
        )
          await this.charges.completeTask(tx, r.taskId, task.status, posted.adjustment.id, user.id);
      }
    });
    return this.get(ctx, id);
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    reason: string,
    client: ClientInfo,
  ) {
    const r = await this.prisma.recalculationRequest.findUnique({ where: { id } });
    if (!r) throw AppException.notFound('Заявление не найдено');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_RECALC_REQUEST, r);
    const text = reason?.trim();
    if (!text) throw AppException.validation([{ field: 'reason', messages: ['Укажите причину'] }]);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.recalculationRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          decisionComment: text,
          decidedAt: new Date(),
          decidedById: user.id,
        },
      });
      if (updated.count !== 1) throw AppException.conflict('Заявление уже рассмотрено');
      if (r.taskId) await this.closeTask(tx, r.taskId, 'CANCELLED', text, user.id);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.recalc_cancelled',
          entityType: 'RecalculationRequest',
          entityId: id,
          organizationId: r.organizationId,
          branchId: r.branchId,
          data: { number: r.number, reason: text },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async list(
    ctx: AccessContext,
    q: {
      childId?: string;
      branchId?: string;
      kind?: RecalcKind;
      status?: RecalcStatus;
      mine?: boolean;
    },
  ): Promise<RecalcView[]> {
    const scope = recalcScopeWhere(ctx);
    if (!scope) throw AppException.forbidden();
    // У1: «мои» — только сужение выборки по закреплениям отдела учёта (область прав выше не расширяется).
    const mineWhere: Prisma.RecalculationRequestWhereInput = q.mine
      ? { service: myServiceWhere(await myCoachIds(this.prisma, ctx.userId)) }
      : {};
    const rows = await this.prisma.recalculationRequest.findMany({
      where: {
        ...scope,
        ...(q.childId ? { childId: q.childId } : {}),
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...mineWhere,
      },
      include: RECALC_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  /**
   * Заявления на перерасчёт видны при finance.read, finance.charges.read или finance.recalc.request
   * (отдел учёта без финансов видит только перерасчёты/начисления, но не платежи и счета).
   */
  private assertRecalcReadable(
    ctx: AccessContext,
    r: { organizationId: string; branchId: string | null },
  ) {
    if (!RECALC_READ_PERMISSIONS.some((p) => ctx.has(p))) throw AppException.forbidden();
    if (!canReadRecalc(ctx, r)) throw AppException.notFound('Запись не найдена');
  }

  async get(ctx: AccessContext, id: string): Promise<RecalcView> {
    const r = await this.prisma.recalculationRequest.findUnique({
      where: { id },
      include: RECALC_INCLUDE,
    });
    if (!r) throw AppException.notFound('Заявление не найдено');
    this.assertRecalcReadable(ctx, r);
    return this.view(r);
  }

  // -------------------------------------------------------------------------
  private async view(r: RecalcRow): Promise<RecalcView> {
    const [state] = r.chargeId ? await this.core.chargeStates(this.prisma, { id: r.chargeId }) : [];
    const est = r.estimate as { amount?: string; note?: string; difference?: string } | null;
    return {
      id: r.id,
      number: r.number,
      kind: r.kind,
      status: r.status,
      child: childView(r.child),
      branch: r.branch,
      service: {
        id: r.service.id,
        category: r.service.category,
        tariffName: r.service.tariff.name,
      },
      charge:
        r.charge && state
          ? {
              id: r.charge.id,
              number: r.charge.number,
              period: ym(r.charge.period),
              net: money(state.net),
            }
          : null,
      periodFrom: dateOnly(r.periodFrom),
      periodTo: dateOnly(r.periodTo),
      days: r.days,
      basis: r.basis,
      basisType: r.basisType,
      document: r.childDocument
        ? {
            id: r.childDocument.id,
            title: r.childDocument.title,
            type: r.childDocument.documentType,
          }
        : null,
      requestedAmount: r.requestedAmount ? money(r.requestedAmount) : null,
      estimate: est
        ? r.kind === 'TRANSFER'
          ? {
              amount: est.difference ?? '0.00',
              note: 'Разница с начислением по правилу ТЗ 2.1.13 (Google Docs)',
            }
          : { amount: est.amount ?? '0.00', note: est.note ?? '' }
        : null,
      approvedAmount: r.approvedAmount ? money(r.approvedAmount) : null,
      warnings: r.warnings as unknown as RecalcWarnings,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionComment: r.decisionComment,
      adjustmentId: r.adjustment?.id ?? null,
      taskId: r.task?.id ?? null,
      taskNumber: r.task?.number ?? null,
      author: r.createdBy,
      createdAt: r.createdAt.toISOString(),
      ruleNotice: RULE_NOTICE[r.kind],
    };
  }

  /** Начисление услуги за месяц начала периода (если сформировано). */
  private async resolveCharge(serviceId: string, chargeId: string | null, from: string) {
    if (chargeId) {
      const c = await this.prisma.charge.findUnique({
        where: { id: chargeId },
        select: { id: true, serviceId: true },
      });
      if (!c || c.serviceId !== serviceId)
        throw AppException.badRequest('Начисление не относится к услуге');
      return c;
    }
    return this.prisma.charge.findFirst({
      where: { serviceId, period: asDate(monthStart(from)) },
      select: { id: true, serviceId: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Справочная оценка (не утверждённая формула) — только для согласующего. */
  private async estimate(chargeId: string | null, from: string, to: string) {
    if (!chargeId) return null;
    const c = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      select: { calculation: true, period: true },
    });
    const [state] = await this.core.chargeStates(this.prisma, { id: chargeId });
    if (!c || !state) return null;
    const calc = c.calculation as unknown as ChargeCalculation;
    const mStart = dateOnly(c.period);
    const mEnd = monthEnd(mStart);
    const n = calc.n ?? countLessons(mStart, mEnd, calc.weekdays);
    const inPeriod = countLessons(
      from > mStart ? from : mStart,
      to < mEnd ? to : mEnd,
      calc.weekdays,
    );
    const value = recalcEstimate(state.net, n, inPeriod);
    if (!value) return null;
    return {
      amount: money(value),
      note: `Справочно: начисление ${money(state.net)} ÷ ${n} × ${inPeriod} занят. в периоде (формула не утверждена)`,
    };
  }

  private async attendanceStats(childId: string, from: string, to: string) {
    const marks = await this.prisma.attendanceMark.groupBy({
      by: ['status'],
      where: { childId, lesson: { date: { gte: asDate(from), lte: asDate(to) } } },
      _count: true,
    });
    const get = (s: string) => marks.find((m) => m.status === s)?._count ?? 0;
    return {
      present: get('PRESENT'),
      absent: get('ABSENT'),
      sick: get('SICK'),
      other: get('VACATION') + get('NOT_ADMITTED'),
    };
  }

  private async attachTask(
    tx: Prisma.TransactionClient,
    recalcId: string,
    kind: RecalcKind,
    childId: string,
    service: { id: string; organizationId: string; branchId: string },
    from: string,
    to: string,
    amount: Decimal | null,
    basis: string,
    userId: string,
  ) {
    const settings = await tx.organizationTaskSettings.findUnique({
      where: { organizationId: service.organizationId },
      select: { accountingHeadUserId: true },
    });
    const task = await this.systemTasks.ensure(
      {
        sourceKey: `recalc:${recalcId}`,
        organizationId: service.organizationId,
        branchId: service.branchId,
        kind: 'ACCOUNTING_REQUEST',
        requestType: REQUEST_TYPE[kind],
        serviceId: service.id,
        periodFrom: asDate(from),
        periodTo: asDate(to),
        amount,
        authorId: userId,
        title: `${RECALC_KIND_LABELS[kind]}: заявление на согласование`,
        basis,
        assigneeId: settings?.accountingHeadUserId ?? null,
        dueAt: null,
        childId,
      },
      tx,
    );
    await tx.recalculationRequest.update({ where: { id: recalcId }, data: { taskId: task.id } });
  }

  private async closeTask(
    tx: Prisma.TransactionClient,
    taskId: string,
    to: 'REJECTED' | 'CANCELLED',
    comment: string,
    userId: string,
  ) {
    const task = await tx.task.findUnique({ where: { id: taskId }, select: { status: true } });
    if (
      !task ||
      !['SUBMITTED', 'IN_PROGRESS', 'NEEDS_INFO', 'ON_APPROVAL', 'DRAFT'].includes(task.status)
    )
      return;
    await tx.task.update({ where: { id: taskId }, data: { status: to, closedAt: new Date() } });
    await tx.taskEvent.create({
      data: {
        taskId,
        action: to === 'REJECTED' ? 'reject' : 'cancel',
        fromStatus: task.status,
        toStatus: to,
        comment,
        actorId: userId,
      },
    });
  }

  private loadTransfer(id: string) {
    const cond = {
      id: true,
      validFrom: true,
      validTo: true,
      parentAmount: true,
      tariffId: true,
      coachId: true,
      slots: { select: { dayOfWeek: true } },
    } as const;
    return this.prisma.serviceTransfer
      .findUnique({
        where: { id },
        include: {
          fromCondition: { select: cond },
          toCondition: { select: cond },
          service: { select: { id: true, childId: true, organizationId: true, branchId: true } },
        },
      })
      .then((t) => {
        if (!t) throw AppException.notFound('Перевод не найден');
        return t;
      });
  }

  /**
   * Перевод по занятиям месяца (Замечания 30.11, 1.1; Q-CF-03/04): часть = цена части ÷ все
   * занятия месяца по расписанию части × занятия части; неизменный тариф — ровно цена. Прежнее
   * правило (календарные дни, предел) сохраняется только как справка `legacyDaysRule`.
   */
  private async computeTransfer(
    t: Awaited<ReturnType<RecalculationsService['loadTransfer']>>,
  ): Promise<TransferRecalcPreview> {
    const r = await this.computeTransferMonth({
      transferId: t.id,
      serviceId: t.serviceId,
      transferDate: t.transferDate,
      fromCondition: t.fromCondition,
      toCondition: t.toCondition,
    });
    return { ...r, transferId: t.id };
  }

  /**
   * Расчёт месяца перевода по двум версиям условий — единая формула и для проведённого перевода
   * (`computeTransfer`), и для предпросмотра ДО перевода (`transferId = null`, ничего не пишется;
   * Доработки 17.12.2026, ПР4).
   */
  async computeTransferMonth(t: {
    transferId: string | null;
    serviceId: string;
    transferDate: Date;
    fromCondition: TransferCondition;
    toCondition: TransferCondition;
  }): Promise<Omit<TransferRecalcPreview, 'transferId'>> {
    const date = dateOnly(t.transferDate);
    const month = monthStart(date);
    const end = monthEnd(month);
    const beforeFrom =
      dateOnly(t.fromCondition.validFrom) > month ? dateOnly(t.fromCondition.validFrom) : month;
    const hasBefore = date > month && beforeFrom < date;
    const days = (a: string, b: string) => daysInclusive(a, b);
    const toValidTo = t.toCondition.validTo ? dateOnly(t.toCondition.validTo) : null;
    const afterTo = toValidTo && toValidTo < end ? toValidTo : end;
    const segInputs: MonthSegmentInput[] = [];
    const input = (c: typeof t.fromCondition, from: string, to: string): MonthSegmentInput => ({
      conditionId: c.id,
      coachId: c.coachId,
      tariffId: c.tariffId,
      from,
      to,
      weekdays: [...new Set(c.slots.map((x) => x.dayOfWeek))],
      monthlyPrice: c.parentAmount,
    });
    if (hasBefore) segInputs.push(input(t.fromCondition, beforeFrom, addDays(date, -1)));
    segInputs.push(input(t.toCondition, date, afterTo));
    const r = computeSegmentedMonth(month, segInputs);
    const part = (i: number): TransferRecalcPart => {
      const seg = r.segments[i]!;
      return { ...seg, days: days(seg.from, seg.to) };
    };
    const before = hasBefore ? part(0) : null;
    const after = part(hasBefore ? 1 : 0);
    // Справка: прежнее правило Google Docs (не применяется).
    const legacy = transferMonthTotal(
      month,
      hasBefore
        ? {
            from: beforeFrom,
            to: addDays(date, -1),
            monthlyPrice: t.fromCondition.parentAmount,
          }
        : null,
      { from: date, to: end, monthlyPrice: t.toCondition.parentAmount },
    );
    const charge = await this.prisma.charge.findUnique({
      where: { sourceKey: `svc:${t.serviceId}:${ym(month)}` },
      select: { id: true, number: true },
    });
    const [state] = charge ? await this.core.chargeStates(this.prisma, { id: charge.id }) : [];
    const posted = t.transferId
      ? await this.prisma.recalculationRequest.findFirst({
          where: { transferId: t.transferId, status: 'APPROVED' },
          select: { id: true },
        })
      : null;
    const difference = state ? (posted ? D(0) : r.total.sub(state.net)) : D(0);
    return {
      month: ym(month),
      daysInMonth: daysInclusive(month, end),
      before,
      after,
      segments: r.segments,
      sameTariff: r.sameTariff,
      total: money(r.total),
      charged:
        state && charge
          ? { chargeId: charge.id, number: charge.number, net: money(state.net) }
          : null,
      difference: money(difference),
      ruleSource: 'Замечания заказчика 30.11.2026, п. 1.1',
      ruleNotice: RULE_NOTICE.TRANSFER as string,
      alreadyPosted: Boolean(posted),
      legacyDaysRule: {
        total: money(legacy.total),
        cap: money(legacy.cap),
        capped: legacy.capped,
        source: 'ТЗ 2.1.13, Google Docs (справка, не применяется)',
      },
    };
  }
}
