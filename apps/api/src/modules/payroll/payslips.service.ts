import { Injectable } from '@nestjs/common';
import {
  LESSON_KIND_LABELS,
  PAYOUT_STATUS_LABELS,
  PAYROLL_PAYOUT_AUDIT_ACTIONS,
  PAY_TYPE_LABELS,
  PERMISSIONS,
  type PayslipCoachSection,
  type PayslipDetail,
  type PayslipLine,
  type PayslipListItem,
  type PayslipListResponse,
  type TemplatePlaceholder,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { DocumentTemplatesService } from '../document-templates/document-templates.service.js';
import { Decimal, money, sum } from '../finance/domain/money.js';
import { ownPayrollEmployees, safeBasis } from './own-access.js';
import { derivePayout, paidByStatement } from './payout-status.js';
import { PayoutsService } from './payouts.service.js';
import { asDate, dateOnly } from './settings/settings-common.js';

const P = PERMISSIONS;
const fullName = (e: { lastName: string; firstName: string; middleName: string | null }) =>
  [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' ');

/** События периода, видимые в расчётном листе. Причины возврата и служебные записи — внутренние. */
const HISTORY_ACTIONS = new Set(['SUBMITTED', 'APPROVED', 'RETURNED', 'PAID']);

/** Блоки «бонусы и доплаты» расчётного листа (ТЗ 2.3.17). */
const BONUS_BLOCKS = ['KPI_BONUS', 'PERCENT_BONUS', 'VOUCHER_BONUS', 'EXTRA_PAY'] as const;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function coachText(c: PayslipCoachSection): string {
  const out = [
    `Начисление, если бы все оплатили: ${c.expectedIfAllPaid} ₸`,
    `Поступившие оплаты: ${c.actualBasis} ₸`,
    `Недополученное по долгам: ${c.debtShortfall} ₸`,
  ];
  for (const l of c.lessons)
    out.push(
      `${LESSON_KIND_LABELS[l.kind]}${l.groupName ? ` (${oneLine(l.groupName)})` : ''}: ${l.count}`,
    );
  for (const s of c.substitutions)
    out.push(
      `${s.role === 'SUBSTITUTE' ? 'Замена (замещал)' : 'Замена (заменили)'} ${s.lessonDate ?? ''}: ${
        s.amount === null ? 'не определено' : `${s.amount} ₸`
      }`,
    );
  return out.join('\n');
}

/**
 * Личный расчётный лист (ТЗ 2.3.17). Сотрудник видит только собственные ведомости утверждённых периодов
 * (связь employees.user_id); чужая — 404 (существование не раскрывается). Руководитель/бухгалтер
 * (payroll.read) получают только PDF чужого листа — детали у них в карточке ведомости.
 */
@Injectable()
export class PayslipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payouts: PayoutsService,
    private readonly templates: DocumentTemplatesService,
  ) {}

  private ownEmployees(ctx: AccessContext) {
    return ownPayrollEmployees(this.prisma, ctx);
  }

  /**
   * Мои расчётные листы. `linked` — учётная запись связана с карточкой сотрудника (employees.user_id) в
   * организации, где действует payroll.read.own; без связи список пуст и `linked = false`.
   */
  async list(ctx: AccessContext): Promise<PayslipListResponse> {
    const own = await this.ownEmployees(ctx);
    if (!own.length) return { linked: false, items: [] };
    const rows = await this.prisma.payrollStatement.findMany({
      where: {
        employeeId: { in: own.map((e) => e.id) },
        run: { period: { status: { in: ['APPROVED', 'PAID'] } } },
      },
      include: { run: { include: { period: true } } },
      orderBy: { month: 'desc' },
    });
    const current = rows.filter((r) => r.run.period.currentRunId === r.runId);
    const paid = await paidByStatement(
      this.prisma,
      current.map((r) => r.id),
    );
    return {
      linked: true,
      items: current.map((r) => this.listItem(r, r.run.period.status, paid.get(r.id))),
    };
  }

  private listItem(
    r: {
      id: string;
      month: Date;
      payType: PayslipListItem['payType'];
      accrued: Decimal;
      taxes: Decimal;
      net: Decimal;
    },
    periodStatus: PayslipListItem['periodStatus'],
    paid: Decimal | undefined,
  ): PayslipListItem {
    const po = derivePayout(r.net, paid ?? 0);
    return {
      id: r.id,
      month: dateOnly(r.month).slice(0, 7),
      payType: r.payType,
      accrued: money(r.accrued),
      taxes: money(r.taxes),
      net: money(r.net),
      paid: po.paid,
      remaining: po.remaining,
      payoutStatus: po.status,
      periodStatus,
    };
  }

  /** Ведомость для сотрудника: только своя, актуального расчёта, утверждённого периода; иначе 404. */
  private async loadOwn(ctx: AccessContext, id: string) {
    const own = await this.ownEmployees(ctx);
    const st = await this.prisma.payrollStatement.findFirst({
      where: { id, employeeId: { in: own.map((e) => e.id) } },
      include: { run: { include: { period: true } } },
    });
    const period = st?.run.period;
    if (
      !st ||
      !period ||
      period.currentRunId !== st.runId ||
      (period.status !== 'APPROVED' && period.status !== 'PAID')
    )
      throw AppException.notFound('Расчётный лист не найден');
    return st;
  }

  /** Руководитель/бухгалтер: payroll.read организации ведомости (иначе 403). */
  private async loadManaged(ctx: AccessContext, id: string) {
    const st = await this.prisma.payrollStatement.findUnique({
      where: { id },
      include: { run: { include: { period: true } } },
    });
    if (!st) throw AppException.notFound('Расчётный лист не найден');
    if (!ctx.canAccess(P.PAYROLL_READ, { organizationId: st.organizationId }))
      throw AppException.forbidden();
    const period = st.run.period;
    if (
      period.currentRunId !== st.runId ||
      (period.status !== 'APPROVED' && period.status !== 'PAID')
    )
      throw AppException.conflict('Расчётный лист формируется по утверждённому расчёту периода');
    return st;
  }

  async detail(ctx: AccessContext, id: string): Promise<PayslipDetail> {
    return this.build(await this.loadOwn(ctx, id));
  }

  private async build(st: Awaited<ReturnType<PayslipsService['loadOwn']>>): Promise<PayslipDetail> {
    const period = st.run.period;
    const [lines, comments, events, employee, items, paidMap] = await Promise.all([
      this.prisma.payrollLine.findMany({
        where: { statementId: st.id },
        orderBy: { sortOrder: 'asc' },
        include: { basisItems: true },
      }),
      this.prisma.payrollComment.findMany({
        where: { employeeId: st.employeeId, month: st.month },
        orderBy: { id: 'asc' },
      }),
      this.prisma.payrollPeriodEvent.findMany({
        where: { periodId: period.id },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.employee.findUniqueOrThrow({
        where: { id: st.employeeId },
        select: { lastName: true, firstName: true, middleName: true, personnelNumber: true },
      }),
      this.payouts.items(this.prisma, st.id),
      paidByStatement(this.prisma, [st.id]),
    ]);
    const assign = await this.prisma.employeeAssignment.findFirst({
      where: {
        employeeId: st.employeeId,
        isPrimary: true,
        validFrom: { lte: asDate(`${dateOnly(st.month).slice(0, 7)}-28`) },
        OR: [{ validTo: null }, { validTo: { gte: st.month } }],
      },
      orderBy: { validFrom: 'desc' },
      include: { position: { select: { name: true } }, department: { select: { name: true } } },
    });
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          in: [...new Set([...comments.map((c) => c.authorId), ...events.map((e) => e.authorId)])],
        },
      },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map((u) => [u.id, u.fullName]));

    const coach = await this.coachSection(st, lines);
    const base = this.listItem(st, period.status, paidMap.get(st.id));
    const lineSum = (blocks: readonly string[]) =>
      sum(lines.filter((l) => blocks.includes(l.block)).map((l) => l.amount));
    return {
      ...base,
      bonuses: money(lineSum(BONUS_BLOCKS)),
      deductions: money(lineSum(['DEDUCTION']).abs()),
      employeeName: fullName(employee),
      personnelNumber: employee.personnelNumber,
      positionName: assign?.position.name ?? null,
      departmentName: assign?.department?.name ?? null,
      lines: lines.map((l) => ({
        block: l.block,
        label: l.label,
        amount: l.amount === null ? null : money(l.amount),
        quantity: l.quantity === null ? null : l.quantity.toFixed(2),
        ratePercent: l.ratePercent === null ? null : l.ratePercent.toFixed(4),
        status: l.status,
        basis: safeBasis(l.basis),
      })),
      coach,
      comments: comments.map((c) => ({
        text: c.text,
        authorName: names.get(c.authorId) ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
      history: events
        .filter((e) => HISTORY_ACTIONS.has(e.action))
        .map((e) => ({
          action: e.action,
          toStatus: e.toStatus,
          authorName: names.get(e.authorId) ?? null,
          at: e.createdAt.toISOString(),
        })),
      payouts: items.map((p) => ({
        kind: p.kind,
        amount: p.amount,
        paidOn: p.paidOn,
        method: p.method,
        reversed: p.reversed,
      })),
    };
  }

  /**
   * Блок тренера (ТЗ 2.3.17): виды занятий (строки расчёта), проведённые занятия по группам, замены,
   * «недополученное по долгам» (= «Разница» ведомости, ТЗ 2.3.10) и агрегат по детям. Только если с
   * сотрудником связана карточка тренера или тип оплаты — % от оплат.
   */
  private async coachSection(
    st: {
      employeeId: string;
      organizationId: string;
      month: Date;
      payType: PayslipDetail['payType'];
      expectedIfAllPaid: Decimal;
      actualBasis: Decimal;
      difference: Decimal;
      run: { cutoffAt: Date };
    },
    lines: {
      block: string;
      amount: Decimal | null;
      status: PayslipLine['status'];
      basis: unknown;
      basisItems: { childId: string | null; attributedAmount: Decimal; earnedAmount: Decimal }[];
    }[],
  ): Promise<PayslipCoachSection | null> {
    const coaches = await this.prisma.coach.findMany({
      where: { employeeId: st.employeeId, organizationId: st.organizationId },
      select: { id: true },
    });
    if (!coaches.length && st.payType !== 'PERCENT_OF_PAYMENTS') return null;

    const m01 = st.month;
    const next = new Date(Date.UTC(m01.getUTCFullYear(), m01.getUTCMonth() + 1, 1));
    // Проведённые занятия: запланированные, начавшиеся до среза расчёта (ТЗ 2.1.20 «Проведено»).
    const lessonGroups = coaches.length
      ? await this.prisma.lesson.groupBy({
          by: ['kind', 'groupId'],
          where: {
            organizationId: st.organizationId,
            coachId: { in: coaches.map((c) => c.id) },
            status: 'SCHEDULED',
            date: { gte: m01, lt: next },
            startsAt: { lte: st.run.cutoffAt },
          },
          _count: { _all: true },
        })
      : [];
    const groupIds = [...new Set(lessonGroups.map((g) => g.groupId).filter(Boolean))] as string[];
    const groups = groupIds.length
      ? await this.prisma.group.findMany({
          where: { id: { in: groupIds } },
          select: { id: true, name: true },
        })
      : [];
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const lessons = lessonGroups
      .map((g) => ({
        kind: g.kind,
        groupName: g.groupId ? (groupName.get(g.groupId) ?? null) : null,
        count: g._count._all,
      }))
      .sort(
        (x, y) =>
          x.kind.localeCompare(y.kind) ||
          (x.groupName ?? '').localeCompare(y.groupName ?? '', 'ru'),
      );

    const substitutions = lines
      .filter((l) => l.block === 'SUBSTITUTION_EARNED' || l.block === 'SUBSTITUTION_LOST')
      .map((l) => {
        const b = (l.basis ?? {}) as Record<string, unknown>;
        return {
          role: l.block === 'SUBSTITUTION_EARNED' ? ('SUBSTITUTE' as const) : ('REPLACED' as const),
          lessonDate: typeof b.lessonDate === 'string' ? b.lessonDate : null,
          amount: l.amount === null ? null : money(l.amount),
          status: l.status,
        };
      });

    const basis = lines.flatMap((l) => l.basisItems).filter((b) => b.childId);
    const kids = basis.length
      ? await this.prisma.child.findMany({
          where: {
            id: { in: [...new Set(basis.map((b) => b.childId as string))] },
            organizationId: st.organizationId,
          },
          select: { id: true, lastName: true, firstName: true, middleName: true },
        })
      : [];
    const nameOf = new Map(kids.map((c) => [c.id, fullName(c)]));
    const acc = new Map<string, { a: Decimal[]; e: Decimal[] }>();
    for (const b of basis) {
      const g = acc.get(b.childId as string) ?? { a: [], e: [] };
      g.a.push(b.attributedAmount);
      g.e.push(b.earnedAmount);
      acc.set(b.childId as string, g);
    }
    const children = [...acc.entries()]
      .map(([id, g]) => ({
        childName: nameOf.get(id) ?? '—',
        attributedAmount: money(sum(g.a)),
        earnedAmount: money(sum(g.e)),
      }))
      .sort((x, y) => x.childName.localeCompare(y.childName, 'ru'));

    return {
      expectedIfAllPaid: money(st.expectedIfAllPaid),
      actualBasis: money(st.actualBasis),
      debtShortfall: money(st.difference),
      lessons,
      substitutions,
      children,
    };
  }

  // ------------------------------------------------------------------ PDF

  pdfForOwn(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.pdf(user, () => this.loadOwn(ctx, id), client);
  }

  pdfForManager(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.pdf(user, () => this.loadManaged(ctx, id), client);
  }

  /**
   * PDF по шаблону PAYSLIP (справочник шаблонов). Встроенного макета нет (как у остальных документов,
   * Q-D1): без загруженного шаблона — 409. PDF не сохраняется, формируется при каждом запросе.
   */
  private async pdf(
    user: RequestUser,
    load: () => Promise<Awaited<ReturnType<PayslipsService['loadOwn']>>>,
    client: ClientInfo,
  ) {
    const st = await load();
    const tpl = await this.templates.requireTemplateByType(st.organizationId, 'PAYSLIP');
    const d = await this.build(st);
    const label = (n: string | null) => (n === null ? 'не определено' : `${n} ₸`);
    const lines = d.lines.map((l) => `${oneLine(l.label)}: ${label(l.amount)}`).join('\n');
    const comment = d.comments
      .map((c) => `${oneLine(c.text)} (${c.authorName ?? '—'}, ${c.createdAt.slice(0, 10)})`)
      .join('\n');
    const values: Partial<Record<TemplatePlaceholder, string | null>> = {
      'payslip.period': d.month,
      'payslip.employee': d.employeeName,
      'payslip.personnelNumber': d.personnelNumber,
      'payslip.position': d.positionName,
      'payslip.payType': d.payType ? PAY_TYPE_LABELS[d.payType] : null,
      'payslip.accrued': `${d.accrued} ₸`,
      'payslip.bonuses': `${d.bonuses} ₸`,
      'payslip.deductions': `${d.deductions} ₸`,
      'payslip.taxes': `${d.taxes} ₸`,
      'payslip.net': `${d.net} ₸`,
      'payslip.paid': `${d.paid} ₸`,
      'payslip.remaining': `${d.remaining} ₸`,
      'payslip.payoutStatus': PAYOUT_STATUS_LABELS[d.payoutStatus],
      'payslip.lines': lines,
      'payslip.comment': comment || null,
      'payslip.coach': d.coach ? coachText(d.coach) : null,
      'document.date': new Date().toISOString().slice(0, 10),
    };
    const rendered = await this.templates.renderDocument(tpl.t, tpl.version, values, d.month);
    await this.audit.record({
      actorUserId: user.id,
      action: PAYROLL_PAYOUT_AUDIT_ACTIONS.PAYSLIP_PDF,
      entityType: 'PayrollStatement',
      entityId: st.id,
      organizationId: st.organizationId,
      data: { month: d.month, templateId: tpl.t.id, templateVersion: tpl.version.version },
      client,
    });
    return { buffer: rendered.pdf, fileName: `Расчётный лист ${d.month}.pdf` };
  }
}
