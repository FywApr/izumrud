import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  PAYROLL_AUDIT_ACTIONS,
  PAYROLL_LESSON_KIND_BLOCKS,
  PAYROLL_RUN_AUDIT_ACTIONS,
  VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME,
  type KpiCode,
  type PayrollLessonKindBlock,
  type PayType,
  type PayoutStatus,
  type PayrollCommentView,
  type PayrollCorrectionView,
  type PayrollOneOffView,
  type PayrollStatementDetail,
  type PayrollStatementListItem,
  type PayrollStatementListResponse,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { D, Decimal, money, sum } from '../finance/domain/money.js';
import {
  PeriodsService,
  assertAnyPayrollAccess,
  assertPermission,
  canSeeAmounts,
} from './periods.service.js';
import { assertNotSelf, canReadOwnPayroll, ownPayrollEmployees, safeBasis } from './own-access.js';
import { derivePayout, paidByStatement } from './payout-status.js';
import { asDate, dateOnly, mapDbError } from './settings/settings-common.js';

const P = PERMISSIONS;
const fullName = (e: { lastName: string; firstName: string; middleName: string | null }) =>
  [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');
const ZERO_MONEY = /^-?\d{1,12}(\.\d{1,2})?$/;
const POS_MONEY = /^\d{1,12}(\.\d{1,2})?$/;

export interface StatementListQuery {
  organizationId: string;
  month: string;
  employeeId?: string;
  departmentId?: string;
  positionId?: string;
  branchId?: string;
  payType?: PayType;
  status?: 'UNRESOLVED' | 'OK';
  payoutStatus?: PayoutStatus;
  search?: string;
  page: number;
  pageSize: number;
}

type AssignmentRow = Prisma.EmployeeAssignmentGetPayload<{
  include: {
    position: { select: { id: true; name: true } };
    department: { select: { id: true; name: true } };
    branch: { select: { id: true; name: true } };
  };
}>;

const nextMonth = (m: string) => {
  const d = asDate(m);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return dateOnly(d);
};

@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periods: PeriodsService,
  ) {}

  // ------------------------------------------------------------------ список

  /**
   * Отфильтрованные ведомости актуального запуска (фильтры 2.3.16) без пагинации — общая основа списка
   * и Excel-выгрузки, чтобы фильтры и права не расходились.
   */
  async collect(ctx: AccessContext, q: Omit<StatementListQuery, 'page' | 'pageSize'>) {
    assertAnyPayrollAccess(ctx, q.organizationId);
    await this.periods.orgExists(q.organizationId);
    const amounts = canSeeAmounts(ctx, q.organizationId);
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId: q.organizationId, month: asDate(q.month) } },
    });
    const m01 = asDate(q.month);
    const none = {
      amounts,
      period,
      rows: [] as Awaited<ReturnType<typeof this.loadRows>>,
      assignOf: new Map<string, AssignmentRow>(),
      commented: new Set<string>(),
      payout: new Map<string, ReturnType<typeof derivePayout>>(),
    };
    if (!period?.currentRunId) return none;
    const rows = await this.loadRows(period.currentRunId, q);
    const ids = rows.map((r) => r.employeeId);
    const assignments = ids.length
      ? await this.prisma.employeeAssignment.findMany({
          where: {
            employeeId: { in: ids },
            isPrimary: true,
            validFrom: { lte: asDate(nextMonth(q.month)) },
            OR: [{ validTo: null }, { validTo: { gte: m01 } }],
          },
          orderBy: { validFrom: 'desc' },
          include: {
            position: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
          },
        })
      : [];
    const assignOf = new Map<string, AssignmentRow>();
    for (const a of assignments) if (!assignOf.has(a.employeeId)) assignOf.set(a.employeeId, a);
    const commented = new Set(
      (
        await this.prisma.payrollComment.findMany({
          where: { organizationId: q.organizationId, month: m01 },
          select: { employeeId: true },
          distinct: ['employeeId'],
        })
      ).map((c) => c.employeeId),
    );
    // Статусы выплат определены только для утверждённого периода (B9).
    const payout = new Map<string, ReturnType<typeof derivePayout>>();
    if (period.status === 'APPROVED' || period.status === 'PAID') {
      const paid = await paidByStatement(
        this.prisma,
        rows.map((r) => r.id),
      );
      for (const r of rows) payout.set(r.id, derivePayout(r.net, paid.get(r.id) ?? 0));
    }
    const needle = q.search?.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      const a = assignOf.get(r.employeeId);
      if (q.positionId && a?.position.id !== q.positionId) return false;
      if (q.departmentId && a?.department?.id !== q.departmentId) return false;
      if (q.branchId && a?.branch.id !== q.branchId) return false;
      if (q.payoutStatus && payout.get(r.id)?.status !== q.payoutStatus) return false;
      if (
        needle &&
        !r.employee.searchName.includes(needle) &&
        !r.employee.personnelNumber.toLowerCase().includes(needle)
      )
        return false;
      return true;
    });
    filtered.sort((a, b) => fullName(a.employee).localeCompare(fullName(b.employee), 'ru'));
    return { amounts, period, rows: filtered, assignOf, commented, payout };
  }

  /**
   * Колонки списка ТЗ 2.3.16 для страницы: группы тренера (история назначений B6 за месяц), «долг учеников»
   * (снимок ведомости), начислено по видам занятий (строки тренера), KPI (только PIECE_KPI). Суммы — только
   * с payroll.read. Оклад (FIXED) — все поля null.
   */
  private async listExtras(
    rows: { id: string; employeeId: string; payType: PayType | null; snapshot: unknown }[],
    month: string,
    organizationId: string,
    amounts: boolean,
  ) {
    const out = new Map<
      string,
      Pick<PayrollStatementListItem, 'groups' | 'studentDebt' | 'byLessonKind' | 'kpi'>
    >();
    if (!rows.length) return out;
    const m01 = asDate(month);
    const mEnd = asDate(nextMonth(month));
    mEnd.setUTCDate(0); // последний день месяца
    const ids = rows.map((r) => r.id);
    const lines = await this.prisma.payrollLine.findMany({
      where: {
        statementId: { in: ids },
        block: { in: [...PAYROLL_LESSON_KIND_BLOCKS, 'KPI_BONUS'] },
      },
      orderBy: { sortOrder: 'asc' },
      select: { statementId: true, block: true, amount: true, status: true, basis: true },
    });
    const coaches = await this.prisma.coach.findMany({
      where: { organizationId, employeeId: { in: rows.map((r) => r.employeeId) } },
      select: { id: true, employeeId: true },
    });
    const coachIds = coaches.map((c) => c.id);
    const [assigned, currentGroups] = coachIds.length
      ? await Promise.all([
          this.prisma.groupCoachAssignment.findMany({
            where: {
              organizationId,
              coachId: { in: coachIds },
              validFrom: { lte: mEnd },
              OR: [{ validTo: null }, { validTo: { gte: m01 } }],
            },
            select: { coachId: true, group: { select: { id: true, name: true } } },
          }),
          // Группы без истории назначений (созданы до M6 и не прошли backfill) — по текущему тренеру.
          this.prisma.group.findMany({
            where: { organizationId, coachId: { in: coachIds }, coachHistory: { none: {} } },
            select: { id: true, name: true, coachId: true },
          }),
        ])
      : [[], []];
    const employeeOfCoach = new Map(coaches.map((c) => [c.id, c.employeeId as string]));
    const groupsOf = new Map<string, Map<string, string>>();
    const addGroup = (coachId: string, g: { id: string; name: string }) => {
      const e = employeeOfCoach.get(coachId);
      if (!e) return;
      const m = groupsOf.get(e) ?? new Map<string, string>();
      m.set(g.id, g.name);
      groupsOf.set(e, m);
    };
    for (const a of assigned) addGroup(a.coachId, a.group);
    for (const g of currentGroups) addGroup(g.coachId, g);
    const isCoach = new Set(coaches.map((c) => c.employeeId as string));

    for (const r of rows) {
      const own = lines.filter((l) => l.statementId === r.id);
      const coachLines = own.filter((l) => l.block !== 'KPI_BONUS');
      let byLessonKind: PayrollStatementListItem['byLessonKind'] = null;
      if (amounts && coachLines.length) {
        const acc = new Map<PayrollLessonKindBlock, Decimal | null>();
        for (const l of coachLines) {
          const k = l.block as PayrollLessonKindBlock;
          const prev = acc.has(k) ? acc.get(k)! : D(0);
          acc.set(k, prev === null || l.amount === null ? null : prev.add(l.amount));
        }
        byLessonKind = PAYROLL_LESSON_KIND_BLOCKS.filter((k) => acc.has(k)).map((k) => {
          const v = acc.get(k)!;
          return { kind: k, amount: v === null ? null : money(v) };
        });
      }
      let kpi: PayrollStatementListItem['kpi'] = null;
      if (r.payType === 'PIECE_KPI') {
        kpi = own
          .filter((l) => l.block === 'KPI_BONUS')
          .map((l) => {
            const b = (l.basis ?? {}) as Record<string, unknown>;
            const str = (v: unknown) => (typeof v === 'string' ? v : null);
            return {
              kind: b.kpi as KpiCode,
              plan: str(b.plan),
              fact: str(b.fact),
              status: l.status,
              amount: amounts && l.amount !== null ? money(l.amount) : null,
            };
          });
      }
      const snap = (r.snapshot ?? {}) as { studentDebt?: unknown };
      const groups = groupsOf.get(r.employeeId);
      out.set(r.id, {
        groups: isCoach.has(r.employeeId)
          ? [...(groups ?? new Map<string, string>()).entries()]
              .map(([id, name]) => ({ id, name }))
              .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
          : null,
        studentDebt:
          amounts && r.payType === 'PERCENT_OF_PAYMENTS' && typeof snap.studentDebt === 'string'
            ? snap.studentDebt
            : null,
        byLessonKind,
        kpi,
      });
    }
    return out;
  }

  private loadRows(runId: string, q: Omit<StatementListQuery, 'page' | 'pageSize'>) {
    return this.prisma.payrollStatement.findMany({
      where: {
        runId,
        ...(q.employeeId ? { employeeId: q.employeeId } : {}),
        ...(q.payType ? { payType: q.payType } : {}),
        ...(q.status === 'UNRESOLVED' ? { unresolvedCount: { gt: 0 } } : {}),
        ...(q.status === 'OK' ? { unresolvedCount: 0 } : {}),
      },
      include: {
        employee: {
          select: {
            lastName: true,
            firstName: true,
            middleName: true,
            personnelNumber: true,
            searchName: true,
          },
        },
      },
    });
  }

  async list(ctx: AccessContext, q: StatementListQuery): Promise<PayrollStatementListResponse> {
    const {
      amounts,
      period,
      rows: filtered,
      assignOf,
      commented,
      payout,
    } = await this.collect(ctx, q);
    const total = filtered.length;
    if (!period?.currentRunId)
      return {
        items: [],
        meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
        periodStatus: period?.status ?? 'DRAFT',
        totals: amounts ? { accrued: '0.00', taxes: '0.00', net: '0.00' } : null,
      };
    const totals = amounts
      ? {
          accrued: money(sum(filtered.map((r) => r.accrued))),
          taxes: money(sum(filtered.map((r) => r.taxes))),
          net: money(sum(filtered.map((r) => r.net))),
        }
      : null;
    const pageRows = filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    const extra = await this.listExtras(pageRows, q.month, q.organizationId, amounts);
    const items: PayrollStatementListItem[] = pageRows.map((r) => {
      const a = assignOf.get(r.employeeId);
      const m = (v: Decimal) => (amounts ? money(v) : null);
      const po = payout.get(r.id) ?? null;
      return {
        id: r.id,
        employeeId: r.employeeId,
        employeeName: fullName(r.employee),
        personnelNumber: r.employee.personnelNumber,
        positionName: a?.position.name ?? null,
        departmentName: a?.department?.name ?? null,
        branchId: a?.branch.id ?? null,
        branchName: a?.branch.name ?? null,
        payType: r.payType,
        unresolvedCount: r.unresolvedCount,
        hasComment: commented.has(r.employeeId),
        accrued: m(r.accrued),
        taxes: m(r.taxes),
        net: m(r.net),
        expectedIfAllPaid: m(r.expectedIfAllPaid),
        actualBasis: m(r.actualBasis),
        difference: m(r.difference),
        payoutStatus: po?.status ?? null,
        paid: amounts ? (po?.paid ?? null) : null,
        remaining: amounts ? (po?.remaining ?? null) : null,
        ...(extra.get(r.id) ?? { groups: null, studentDebt: null, byLessonKind: null, kpi: null }),
      };
    });
    return {
      items,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      periodStatus: period.status,
      totals,
    };
  }

  /** Собственные ведомости (только утверждённые периоды). */
  async mine(ctx: AccessContext) {
    const own = await ownPayrollEmployees(this.prisma, ctx);
    if (!own.length) return [];
    const rows = await this.prisma.payrollStatement.findMany({
      where: { employeeId: { in: own.map((e) => e.id) } },
      include: { run: { include: { period: true } } },
      orderBy: { month: 'desc' },
    });
    return rows
      .filter(
        (r) =>
          r.run.period.currentRunId === r.runId &&
          (r.run.period.status === 'APPROVED' || r.run.period.status === 'PAID'),
      )
      .map((r) => ({
        id: r.id,
        month: dateOnly(r.month).slice(0, 7),
        accrued: money(r.accrued),
        taxes: money(r.taxes),
        net: money(r.net),
        periodStatus: r.run.period.status,
      }));
  }

  // ------------------------------------------------------------------ карточка

  /** Доступ: payroll.read организации либо собственная ведомость утверждённого периода; иначе 404. */
  private async load(ctx: AccessContext, id: string) {
    const st = await this.prisma.payrollStatement.findUnique({
      where: { id },
      include: {
        run: { include: { period: true } },
        employee: {
          select: {
            id: true,
            userId: true,
            lastName: true,
            firstName: true,
            middleName: true,
            personnelNumber: true,
            assignments: { select: { branchId: true } },
          },
        },
      },
    });
    if (!st) throw AppException.notFound('Ведомость не найдена');
    const org = st.organizationId;
    if (ctx.canAccess(P.PAYROLL_READ, { organizationId: org })) return { st, own: false };
    const period = st.run.period;
    if (
      st.employee.userId === ctx.userId &&
      canReadOwnPayroll(ctx, { organizationId: org, assignments: st.employee.assignments }) &&
      period.currentRunId === st.runId &&
      (period.status === 'APPROVED' || period.status === 'PAID')
    )
      return { st, own: true };
    if (!ctx.has(P.PAYROLL_READ) && !ctx.has(P.PAYROLL_READ_OWN)) throw AppException.forbidden();
    throw AppException.notFound('Ведомость не найдена');
  }

  private async names(ids: string[]) {
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  async detail(ctx: AccessContext, id: string): Promise<PayrollStatementDetail> {
    const { st, own } = await this.load(ctx, id);
    if (own) return this.ownDetail(st);
    const m01 = st.month;
    const lines = await this.prisma.payrollLine.findMany({
      where: { statementId: id },
      orderBy: { sortOrder: 'asc' },
      include: { basisItems: { orderBy: { id: 'asc' } } },
    });
    const childIds = [
      ...new Set(lines.flatMap((l) => l.basisItems.map((b) => b.childId).filter(Boolean))),
    ] as string[];
    const children = childIds.length
      ? await this.prisma.child.findMany({
          where: { id: { in: childIds }, organizationId: st.organizationId },
          select: { id: true, lastName: true, firstName: true, middleName: true },
        })
      : [];
    const childName = new Map(children.map((c) => [c.id, fullName(c)]));
    const assign = await this.prisma.employeeAssignment.findFirst({
      where: {
        employeeId: st.employeeId,
        isPrimary: true,
        validFrom: { lte: asDate(nextMonth(dateOnly(m01))) },
        OR: [{ validTo: null }, { validTo: { gte: m01 } }],
      },
      orderBy: { validFrom: 'desc' },
      include: { position: { select: { name: true } }, department: { select: { name: true } } },
    });
    const corrections = await this.prisma.payrollAdjustment.findMany({
      where: { employeeId: st.employeeId, OR: [{ targetMonth: m01 }, { sourceMonth: m01 }] },
      orderBy: { id: 'asc' },
    });
    const oneOffs = await this.prisma.payrollOneOffItem.findMany({
      where: { employeeId: st.employeeId, month: m01 },
      include: { itemType: { select: { name: true } } },
      orderBy: { id: 'asc' },
    });
    // «Комментарий руководителя» (текст, автор, дата) виден и самому сотруднику (ТЗ 2.3.17).
    const comments = await this.prisma.payrollComment.findMany({
      where: { employeeId: st.employeeId, month: m01 },
      orderBy: { id: 'asc' },
    });
    const payoutSummary =
      st.run.period.status === 'APPROVED' || st.run.period.status === 'PAID'
        ? derivePayout(st.net, (await paidByStatement(this.prisma, [st.id])).get(st.id) ?? 0)
        : null;
    const names = await this.names([
      ...new Set([
        ...corrections.map((c) => c.authorId),
        ...oneOffs.map((o) => o.authorId),
        ...comments.map((c) => c.authorId),
      ]),
    ]);
    const period = st.run.period;
    return {
      projection: 'FULL',
      id: st.id,
      runId: st.runId,
      periodStatus: period.status,
      isCurrent: period.currentRunId === st.runId,
      month: dateOnly(m01).slice(0, 7),
      employeeId: st.employeeId,
      employeeName: fullName(st.employee),
      personnelNumber: st.employee.personnelNumber,
      positionName: assign?.position.name ?? null,
      departmentName: assign?.department?.name ?? null,
      payType: st.payType,
      accrued: money(st.accrued),
      taxes: money(st.taxes),
      net: money(st.net),
      expectedIfAllPaid: money(st.expectedIfAllPaid),
      actualBasis: money(st.actualBasis),
      difference: money(st.difference),
      unresolvedCount: st.unresolvedCount,
      payoutStatus: payoutSummary?.status ?? null,
      paid: payoutSummary?.paid ?? null,
      remaining: payoutSummary?.remaining ?? null,
      lines: lines.map((l) => ({
        id: l.id,
        lineKey: l.lineKey,
        block: l.block,
        label: l.label,
        amount: l.amount === null ? null : money(l.amount),
        quantity: l.quantity === null ? null : l.quantity.toFixed(2),
        ratePercent: l.ratePercent === null ? null : l.ratePercent.toFixed(4),
        status: l.status,
        note: l.note,
        basis: (l.basis ?? {}) as Record<string, unknown>,
        basisItems: l.basisItems.map((b) => ({
          id: b.id,
          allocationId: b.allocationId,
          substitutionId: b.substitutionId,
          chargeId: b.chargeId,
          childId: b.childId,
          childName: b.childId ? (childName.get(b.childId) ?? null) : null,
          chargePeriod: b.chargePeriod ? dateOnly(b.chargePeriod) : null,
          attributedAmount: money(b.attributedAmount),
          ratePercent: b.ratePercent === null ? null : b.ratePercent.toFixed(4),
          earnedTotal: money(b.earnedTotal),
          priorIncluded: money(b.priorIncluded),
          earnedAmount: money(b.earnedAmount),
          deferredAmount: money(b.deferredAmount),
        })),
      })),
      snapshot: (st.snapshot ?? {}) as Record<string, unknown>,
      corrections: corrections.map((c) => this.correctionView(c, names)),
      oneOffItems: oneOffs.map((o) => this.oneOffView(o, names, null)),
      comments: comments.map((c) => this.commentView(c, names)),
      notes: [
        'Итого начислено → Налоги → К выплате; статус выплаты («К выплате / В обработке / Выплачено») — производный от зарегистрированных выплат.',
        'Налоги и «оклад к вычету» считаются только по утверждённым правилам.',
      ],
    };
  }

  /**
   * Собственная ведомость сотрудника (payroll.read.own) — безопасная проекция как в расчётном листе
   * (security review L1): basis только по безопасным ключам, без basisItems (дети/начисления/распределения),
   * снимка входов, корректировок и разовых с основаниями и авторами; у комментариев нет authorId.
   * Строки CORRECTION/DEDUCTION/EXTRA_PAY в ведомости уже отражают итог корректировок и разовых.
   */
  private async ownDetail(
    st: Awaited<ReturnType<StatementsService['load']>>['st'],
  ): Promise<PayrollStatementDetail> {
    const m01 = st.month;
    const period = st.run.period;
    const [lines, comments, paid, assign] = await Promise.all([
      this.prisma.payrollLine.findMany({
        where: { statementId: st.id },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.payrollComment.findMany({
        where: { employeeId: st.employeeId, month: m01 },
        orderBy: { id: 'asc' },
      }),
      paidByStatement(this.prisma, [st.id]),
      this.prisma.employeeAssignment.findFirst({
        where: {
          employeeId: st.employeeId,
          isPrimary: true,
          validFrom: { lte: asDate(nextMonth(dateOnly(m01))) },
          OR: [{ validTo: null }, { validTo: { gte: m01 } }],
        },
        orderBy: { validFrom: 'desc' },
        include: { position: { select: { name: true } }, department: { select: { name: true } } },
      }),
    ]);
    const po = derivePayout(st.net, paid.get(st.id) ?? 0);
    const names = await this.names([...new Set(comments.map((c) => c.authorId))]);
    return {
      projection: 'OWN',
      id: st.id,
      runId: st.runId,
      periodStatus: period.status,
      isCurrent: true,
      month: dateOnly(m01).slice(0, 7),
      employeeId: st.employeeId,
      employeeName: fullName(st.employee),
      personnelNumber: st.employee.personnelNumber,
      positionName: assign?.position.name ?? null,
      departmentName: assign?.department?.name ?? null,
      payType: st.payType,
      accrued: money(st.accrued),
      taxes: money(st.taxes),
      net: money(st.net),
      expectedIfAllPaid: money(st.expectedIfAllPaid),
      actualBasis: money(st.actualBasis),
      difference: money(st.difference),
      unresolvedCount: st.unresolvedCount,
      payoutStatus: po.status,
      paid: po.paid,
      remaining: po.remaining,
      lines: lines.map((l) => ({
        id: l.id,
        lineKey: l.lineKey,
        block: l.block,
        label: l.label,
        amount: l.amount === null ? null : money(l.amount),
        quantity: l.quantity === null ? null : l.quantity.toFixed(2),
        ratePercent: l.ratePercent === null ? null : l.ratePercent.toFixed(4),
        status: l.status,
        note: null,
        basis: safeBasis(l.basis),
        basisItems: [],
      })),
      snapshot: {},
      corrections: [],
      oneOffItems: [],
      comments: comments.map((c) => ({
        id: c.id,
        text: c.text,
        authorId: '',
        authorName: names.get(c.authorId) ?? null,
        createdAt: c.createdAt.toISOString(),
        statementId: c.statementId,
      })),
      notes: [],
    };
  }

  private correctionView(
    c: Prisma.PayrollAdjustmentGetPayload<object>,
    names: Map<string, string>,
  ): PayrollCorrectionView {
    return {
      id: c.id,
      statementId: c.statementId,
      lineKey: c.lineKey,
      sourceMonth: dateOnly(c.sourceMonth).slice(0, 7),
      targetMonth: dateOnly(c.targetMonth).slice(0, 7),
      field: c.field,
      oldValue: money(c.oldValue),
      newValue: money(c.newValue),
      delta: money(c.delta),
      reason: c.reason,
      authorId: c.authorId,
      authorName: names.get(c.authorId) ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  private oneOffView(
    o: Prisma.PayrollOneOffItemGetPayload<{ include: { itemType: { select: { name: true } } } }>,
    names: Map<string, string>,
    employeeName: string | null,
  ): PayrollOneOffView {
    return {
      id: o.id,
      employeeId: o.employeeId,
      employeeName,
      month: dateOnly(o.month).slice(0, 7),
      kind: o.kind,
      itemTypeId: o.itemTypeId,
      itemTypeName: o.itemType?.name ?? null,
      amount: money(o.amount),
      reason: o.reason,
      authorId: o.authorId,
      authorName: names.get(o.authorId) ?? null,
      createdAt: o.createdAt.toISOString(),
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
      cancelReason: o.cancelReason,
    };
  }

  private commentView(
    c: Prisma.PayrollCommentGetPayload<object>,
    names: Map<string, string>,
  ): PayrollCommentView {
    return {
      id: c.id,
      text: c.text,
      authorId: c.authorId,
      authorName: names.get(c.authorId) ?? null,
      createdAt: c.createdAt.toISOString(),
      statementId: c.statementId,
    };
  }

  // ------------------------------------------------------------------ комментарии

  async addComment(
    ctx: AccessContext,
    user: RequestUser,
    statementId: string,
    text: string,
    client: ClientInfo,
  ): Promise<PayrollCommentView> {
    const st = await this.prisma.payrollStatement.findUnique({
      where: { id: statementId },
      select: { id: true, organizationId: true, employeeId: true, month: true },
    });
    if (!st) throw AppException.notFound('Ведомость не найдена');
    if (
      !ctx.canAccess(P.PAYROLL_APPROVE, { organizationId: st.organizationId }) &&
      !ctx.canAccess(P.PAYROLL_CORRECTIONS_MANAGE, { organizationId: st.organizationId })
    )
      throw AppException.forbidden();
    const body = text.trim();
    if (!body)
      throw AppException.validation([{ field: 'text', messages: ['Введите текст комментария'] }]);
    const row = await this.prisma.$transaction(async (tx) => {
      const c = await tx.payrollComment.create({
        data: {
          organizationId: st.organizationId,
          employeeId: st.employeeId,
          month: st.month,
          statementId: st.id,
          text: body,
          authorId: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: PAYROLL_RUN_AUDIT_ACTIONS.COMMENT_CREATED,
          entityType: 'PayrollComment',
          entityId: c.id,
          organizationId: st.organizationId,
          data: { statementId: st.id, employeeId: st.employeeId, month: dateOnly(st.month) },
          client,
        },
        tx,
      );
      return c;
    });
    return this.commentView(row, new Map([[user.id, user.fullName]]));
  }

  // ------------------------------------------------------------------ разовые

  async listOneOffs(ctx: AccessContext, organizationId: string, month: string) {
    assertPermission(ctx, P.PAYROLL_READ, organizationId);
    const rows = await this.prisma.payrollOneOffItem.findMany({
      where: { organizationId, month: asDate(month) },
      include: {
        itemType: { select: { name: true } },
        employee: { select: { lastName: true, firstName: true, middleName: true } },
      },
      orderBy: { id: 'asc' },
    });
    const names = await this.names([...new Set(rows.map((r) => r.authorId))]);
    return rows.map((r) => this.oneOffView(r, names, fullName(r.employee)));
  }

  async createOneOff(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      organizationId: string;
      employeeId: string;
      month: string;
      kind: 'BONUS' | 'DEDUCTION';
      amount: string;
      reason: string;
      itemTypeId?: string;
      voucherAdjustment?: boolean;
      requestKey: string;
    },
    client: ClientInfo,
  ): Promise<PayrollOneOffView> {
    assertPermission(ctx, P.PAYROLL_CORRECTIONS_MANAGE, dto.organizationId);
    await assertNotSelf(this.prisma, user.id, dto.employeeId);
    const amount = dto.amount.trim().replace(',', '.');
    if (!POS_MONEY.test(amount) || new Decimal(amount).lte(0))
      throw AppException.validation([
        { field: 'amount', messages: ['Сумма больше нуля, до 2 знаков'] },
      ]);
    const reason = dto.reason.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите основание'] }]);
    if (dto.voucherAdjustment && dto.itemTypeId)
      throw AppException.validation([
        {
          field: 'itemTypeId',
          messages: ['Вид «Корректировка ваучера» нельзя сочетать с другим типом'],
        },
      ]);
    const existing = await this.prisma.payrollOneOffItem.findUnique({
      where: { requestKey: dto.requestKey },
      include: { itemType: { select: { name: true } } },
    });
    if (existing) {
      if (
        existing.organizationId !== dto.organizationId ||
        existing.employeeId !== dto.employeeId ||
        existing.kind !== dto.kind ||
        !existing.amount.eq(amount)
      )
        throw AppException.conflictCode(
          'IDEMPOTENCY_KEY_REUSED',
          'Ключ запроса уже использован с другими данными',
        );
      return this.oneOffView(existing, new Map([[existing.authorId, user.fullName]]), null);
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const emp = await tx.employee.findFirst({
          where: { id: dto.employeeId, organizationId: dto.organizationId },
          select: { id: true },
        });
        if (!emp) throw AppException.notFound('Сотрудник не найден');
        let itemTypeId = dto.itemTypeId ?? null;
        if (dto.voucherAdjustment) {
          // З4: ручная корректировка по ваучеру. Тип — метка без суммы (valueMode NONE): денежного правила
          // нет, сумму вводит сотрудник; автоматического расчёта по ожидаемому ваучеру нет.
          const found = await tx.payrollItemType.findFirst({
            where: {
              organizationId: dto.organizationId,
              kind: dto.kind,
              name: VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME,
            },
          });
          const type =
            found ??
            (await tx.payrollItemType.create({
              data: {
                organizationId: dto.organizationId,
                kind: dto.kind,
                name: VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME,
                valueMode: 'NONE',
                approvedAt: new Date(),
                approvedById: user.id,
                createdById: user.id,
              },
            }));
          if (!found)
            await this.audit.record(
              {
                actorUserId: user.id,
                action: PAYROLL_AUDIT_ACTIONS.ITEM_TYPE_CREATED,
                entityType: 'PayrollItemType',
                entityId: type.id,
                organizationId: dto.organizationId,
                after: {
                  kind: type.kind,
                  name: type.name,
                  valueMode: 'NONE',
                  approved: true,
                  source: 'voucher_adjustment',
                },
                client,
              },
              tx,
            );
          if (type.status !== 'ACTIVE')
            throw AppException.conflict(
              'Вид «Корректировка ваучера за месяц» в справочнике отключён',
            );
          itemTypeId = type.id;
        }
        if (dto.itemTypeId) {
          const t = await tx.payrollItemType.findFirst({
            where: { id: dto.itemTypeId, organizationId: dto.organizationId },
          });
          if (!t) throw AppException.notFound('Тип не найден');
          if (t.kind !== dto.kind)
            throw AppException.conflict('Вид типа не совпадает с видом начисления');
          if (t.status !== 'ACTIVE' || !t.approvedAt)
            throw AppException.conflict('Тип доплаты/удержания не утверждён');
        }
        const created = await tx.payrollOneOffItem.create({
          data: {
            organizationId: dto.organizationId,
            employeeId: dto.employeeId,
            month: asDate(dto.month),
            kind: dto.kind,
            amount,
            reason,
            authorId: user.id,
            itemTypeId,
            requestKey: dto.requestKey,
          },
          include: { itemType: { select: { name: true } } },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_RUN_AUDIT_ACTIONS.ONE_OFF_CREATED,
            entityType: 'PayrollOneOffItem',
            entityId: created.id,
            organizationId: dto.organizationId,
            data: {
              employeeId: dto.employeeId,
              month: dto.month,
              kind: dto.kind,
              amount,
              itemTypeId,
              voucherAdjustment: dto.voucherAdjustment === true,
              reason,
            },
            client,
          },
          tx,
        );
        return created;
      });
      return this.oneOffView(row, new Map([[user.id, user.fullName]]), null);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async cancelOneOff(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    reason: string,
    client: ClientInfo,
  ): Promise<PayrollOneOffView> {
    const item = await this.prisma.payrollOneOffItem.findUnique({ where: { id } });
    if (!item) throw AppException.notFound('Запись не найдена');
    assertPermission(ctx, P.PAYROLL_CORRECTIONS_MANAGE, item.organizationId);
    await assertNotSelf(this.prisma, user.id, item.employeeId);
    if (!reason.trim())
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину отмены'] }]);
    if (item.cancelledAt) throw AppException.conflict('Запись уже отменена');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const u = await tx.payrollOneOffItem.update({
          where: { id },
          data: { cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason.trim() },
          include: { itemType: { select: { name: true } } },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_RUN_AUDIT_ACTIONS.ONE_OFF_CANCELLED,
            entityType: 'PayrollOneOffItem',
            entityId: id,
            organizationId: item.organizationId,
            data: {
              employeeId: item.employeeId,
              month: dateOnly(item.month),
              reason: reason.trim(),
            },
            client,
          },
          tx,
        );
        return u;
      });
      return this.oneOffView(row, new Map([[row.authorId, '']]), null);
    } catch (e) {
      return mapDbError(e);
    }
  }

  // ------------------------------------------------------------------ корректировки

  /**
   * Ручная корректировка строки (ТЗ 2.3.13): исходная строка и ведомость не меняются; создаётся запись
   * «было → стало» с основанием и автором, применяется расчётом месяца применения как строка CORRECTION.
   * Если период ведомости уже не черновик — корректировка уходит в следующий открытый период.
   */
  async createCorrection(
    ctx: AccessContext,
    user: RequestUser,
    statementId: string,
    dto: { lineKey: string; newAmount: string; reason: string; requestKey: string },
    client: ClientInfo,
  ): Promise<PayrollCorrectionView> {
    const st = await this.prisma.payrollStatement.findUnique({
      where: { id: statementId },
      include: { run: { include: { period: true } } },
    });
    if (!st) throw AppException.notFound('Ведомость не найдена');
    assertPermission(ctx, P.PAYROLL_CORRECTIONS_MANAGE, st.organizationId);
    await assertNotSelf(this.prisma, user.id, st.employeeId);
    const reason = dto.reason.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите основание'] }]);
    const raw = dto.newAmount.trim().replace(',', '.');
    if (!ZERO_MONEY.test(raw))
      throw AppException.validation([
        { field: 'newAmount', messages: ['Сумма с точностью до 2 знаков'] },
      ]);
    const newValue = new Decimal(raw);

    const existing = await this.prisma.payrollAdjustment.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (existing) {
      if (
        existing.statementId !== statementId ||
        existing.lineKey !== dto.lineKey ||
        !existing.newValue.eq(newValue)
      )
        throw AppException.conflictCode(
          'IDEMPOTENCY_KEY_REUSED',
          'Ключ запроса уже использован с другими данными',
        );
      return this.correctionView(existing, new Map([[existing.authorId, user.fullName]]));
    }
    const period = st.run.period;
    if (period.currentRunId !== st.runId)
      throw AppException.conflict(
        'Ведомость заменена перезапуском расчёта: корректируйте актуальную ведомость',
      );
    const line = await this.prisma.payrollLine.findFirst({
      where: { statementId, lineKey: dto.lineKey },
    });
    if (!line) throw AppException.notFound('Строка ведомости не найдена');
    if (line.block === 'CORRECTION')
      throw AppException.conflict(
        'Корректировку корректируют встречной корректировкой исходной строки',
      );

    const sourceMonth = dateOnly(st.month);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        let target = sourceMonth;
        if (period.status !== 'DRAFT') {
          target = nextMonth(sourceMonth);
          for (let i = 0; i < 36; i++) {
            const p = await tx.payrollPeriod.findUnique({
              where: {
                organizationId_month: { organizationId: st.organizationId, month: asDate(target) },
              },
              select: { status: true },
            });
            if (!p || p.status === 'DRAFT') break;
            target = nextMonth(target);
          }
        }
        const prev = await tx.payrollAdjustment.aggregate({
          where: { employeeId: st.employeeId, sourceMonth: st.month, lineKey: dto.lineKey },
          _sum: { delta: true },
        });
        const oldValue = D(line.amount).add(D(prev._sum.delta));
        const delta = newValue.sub(oldValue);
        if (delta.isZero())
          throw AppException.validation([
            { field: 'newAmount', messages: ['Значение не изменилось'] },
          ]);
        const created = await tx.payrollAdjustment.create({
          data: {
            organizationId: st.organizationId,
            employeeId: st.employeeId,
            statementId,
            lineId: line.id,
            lineKey: dto.lineKey,
            sourceMonth: st.month,
            targetMonth: asDate(target),
            field: 'amount',
            oldValue,
            newValue,
            delta,
            reason,
            authorId: user.id,
            requestKey: dto.requestKey,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_RUN_AUDIT_ACTIONS.CORRECTION_CREATED,
            entityType: 'PayrollAdjustment',
            entityId: created.id,
            organizationId: st.organizationId,
            data: {
              statementId,
              employeeId: st.employeeId,
              lineKey: dto.lineKey,
              sourceMonth,
              targetMonth: target,
              oldValue: oldValue.toFixed(2),
              newValue: newValue.toFixed(2),
              reason,
            },
            client,
          },
          tx,
        );
        return created;
      });
      return this.correctionView(row, new Map([[user.id, user.fullName]]));
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }
}
