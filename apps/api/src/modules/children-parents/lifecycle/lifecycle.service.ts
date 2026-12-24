import { Injectable } from '@nestjs/common';
import {
  LIFECYCLE_EVENT_TYPES,
  PERMISSIONS,
  RECALC_KIND_LABELS,
  RECALC_STATUS_LABELS,
  SALE_TYPE_LABELS,
  type RecalcKind,
  type RecalcStatus,
  type SaleType,
  type ChildLifecycleView,
  type ChildStatus,
  type LifecycleEvent,
  type LifecycleEventType,
  type LifecyclePersonRef,
  type LifecycleRef,
} from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import {
  CARD_HISTORY_ACTIONS,
  historyTitle,
  humanizeAuditChanges,
} from '../history/history-labels.js';
import { ChildIntegrationsRegistry } from '../shared/child-integrations.registry.js';
import { dateOnly, fullName } from '../shared/normalize.js';
import {
  aggregateAttendance,
  dateAt,
  LIFECYCLE_TYPE_PERMISSION,
  paginateEvents,
  type MarkStatus,
} from './lifecycle-assembly.js';
import type { LifecycleQueryDto } from './lifecycle.dto.js';

type Want = (type: LifecycleEventType) => boolean;

/**
 * Жизненный цикл ребёнка (ТЗ 2.4.1): «от пробного занятия/первого абонемента до текущего момента или
 * отчисления». Лента собирается из существующих журналов (статусы, пробные, продажи, переводы,
 * отчисления, оплаты, срезы долга, посещаемость, рабочие статусы, контакты, разряды, CRM) — новой
 * копии событий не создаётся. Каждый тип события виден только при праве своего модуля в области
 * ребёнка (LIFECYCLE_TYPE_PERMISSION); суммы — только при finance.read. ИИН, медицинские документы,
 * медицинские отстранения и перерасчёты по болезни в ленту не попадают.
 */
@Injectable()
export class LifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly integrations: ChildIntegrationsRegistry,
  ) {}

  async timeline(
    ctx: AccessContext,
    childId: string,
    query: LifecycleQueryDto,
  ): Promise<ChildLifecycleView> {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_LIFECYCLE_READ);
    const can = (p: Parameters<typeof this.policy.canAccessChild>[1]) =>
      this.policy.canAccessChild(ctx, p, scope);
    const allowed = new Set(LIFECYCLE_EVENT_TYPES.filter((t) => can(LIFECYCLE_TYPE_PERMISSION[t])));
    const hiddenTypes = LIFECYCLE_EVENT_TYPES.filter((t) => !allowed.has(t));
    const requested = query.types?.length ? new Set(query.types) : null;
    const want: Want = (t) => allowed.has(t) && (!requested || requested.has(t));
    const financeAmounts = can(PERMISSIONS.FINANCE_READ);

    const child = await this.prisma.child.findUniqueOrThrow({
      where: { id: childId },
      select: {
        id: true,
        code: true,
        lastName: true,
        firstName: true,
        middleName: true,
        status: true,
        createdAt: true,
        createdById: true,
      },
    });

    const events: LifecycleEvent[] = [];
    const userIds = new Set<string>();
    const branchIds = new Set<string>();
    const actor = (id: string | null | undefined) => {
      if (id) userIds.add(id);
      return id ?? null;
    };
    const branch = (id: string | null | undefined) => {
      if (id) branchIds.add(id);
      return id ?? null;
    };
    // Ссылки на пользователей/филиалы дорешаются одним запросом после сборки.
    const pending: { event: LifecycleEvent; actorId: string | null; branchId: string | null }[] =
      [];
    const push = (
      event: Omit<LifecycleEvent, 'actor' | 'branch'>,
      actorId: string | null,
      branchId: string | null,
    ) => {
      const full = { ...event, actor: null, branch: null } as LifecycleEvent;
      events.push(full);
      pending.push({ event: full, actorId: actor(actorId), branchId: branch(branchId) });
    };

    // --- Карточка и статусы -------------------------------------------------
    const history = await this.prisma.childStatusHistory.findMany({
      where: { childId },
      orderBy: { changedAt: 'asc' },
    });
    if (want('CHILD_CREATED'))
      push(
        {
          id: `CHILD_CREATED:${child.id}`,
          type: 'CHILD_CREATED',
          at: child.createdAt.toISOString(),
          date: null,
          source: { table: 'children', id: child.id },
          data: {
            status: (history.find((h) => h.previousStatus === null)?.newStatus ??
              null) as ChildStatus | null,
          },
        },
        child.createdById,
        null,
      );
    if (want('STATUS_CHANGED'))
      for (const h of history)
        push(
          {
            id: `STATUS_CHANGED:${h.id}`,
            type: 'STATUS_CHANGED',
            at: h.changedAt.toISOString(),
            date: null,
            source: { table: 'child_status_history', id: h.id },
            data: { from: h.previousStatus, to: h.newStatus, reason: h.reason },
          },
          h.changedById,
          null,
        );

    if (want('RESPONSIBLE_ASSIGNED') || want('RESPONSIBLE_ENDED')) {
      const rows = await this.prisma.childResponsibleAdmin.findMany({
        where: { childId },
        select: {
          id: true,
          branchId: true,
          validFrom: true,
          validTo: true,
          assignedById: true,
          user: { select: { id: true, fullName: true } },
        },
      });
      for (const r of rows) {
        if (want('RESPONSIBLE_ASSIGNED'))
          push(
            {
              id: `RESPONSIBLE_ASSIGNED:${r.id}`,
              type: 'RESPONSIBLE_ASSIGNED',
              at: r.validFrom.toISOString(),
              date: null,
              source: { table: 'child_responsible_admins', id: r.id },
              data: { admin: r.user },
            },
            r.assignedById,
            r.branchId,
          );
        if (r.validTo && want('RESPONSIBLE_ENDED'))
          push(
            {
              id: `RESPONSIBLE_ENDED:${r.id}`,
              type: 'RESPONSIBLE_ENDED',
              at: r.validTo.toISOString(),
              date: null,
              source: { table: 'child_responsible_admins', id: r.id },
              data: { admin: r.user },
            },
            null,
            r.branchId,
          );
      }
    }

    // --- Пробные -------------------------------------------------------------
    const trials = await this.prisma.trialBooking.findMany({
      where: { childId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        branchId: true,
        status: true,
        attempt: true,
        createdAt: true,
        updatedAt: true,
        createdById: true,
        lesson: { select: { startsAt: true } },
        group: { select: { id: true, name: true } },
        coach: { select: { id: true, fullName: true } },
        feedback: { select: { id: true, version: true, createdAt: true, authorId: true } },
      },
    });
    for (const t of trials) {
      if (want('TRIAL_BOOKED'))
        push(
          {
            id: `TRIAL_BOOKED:${t.id}`,
            type: 'TRIAL_BOOKED',
            at: t.createdAt.toISOString(),
            date: null,
            source: { table: 'trial_bookings', id: t.id },
            data: {
              attempt: t.attempt,
              lessonAt: t.lesson.startsAt.toISOString(),
              group: t.group,
              coach: t.coach ? { id: t.coach.id, name: t.coach.fullName } : null,
            },
          },
          t.createdById,
          t.branchId,
        );
      if (t.status !== 'BOOKED' && want('TRIAL_RESULT'))
        push(
          {
            id: `TRIAL_RESULT:${t.id}`,
            type: 'TRIAL_RESULT',
            at: (t.status === 'CANCELLED' ? t.updatedAt : t.lesson.startsAt).toISOString(),
            date: null,
            source: { table: 'trial_bookings', id: t.id },
            data: { attempt: t.attempt, status: t.status },
          },
          null,
          t.branchId,
        );
      if (t.feedback && want('TRIAL_FEEDBACK'))
        push(
          {
            id: `TRIAL_FEEDBACK:${t.feedback.id}`,
            type: 'TRIAL_FEEDBACK',
            at: t.feedback.createdAt.toISOString(),
            date: null,
            source: { table: 'trial_feedback', id: t.feedback.id },
            data: { attempt: t.attempt, version: t.feedback.version },
          },
          t.feedback.authorId,
          t.branchId,
        );
    }

    // --- Услуги, продажи, переводы ------------------------------------------
    const services = await this.prisma.childService.findMany({
      where: { childId },
      orderBy: { startDate: 'asc' },
      select: {
        id: true,
        branchId: true,
        category: true,
        startDate: true,
        endedOn: true,
        endReason: true,
        createdAt: true,
        createdById: true,
        endedById: true,
        tariff: { select: { id: true, name: true } },
        group: { select: { id: true, name: true } },
        // Снимки версий условий: исторические события не должны брать текущие группу и тариф
        // услуги — перевод их перезаписывает (Доработки 17.12.2026, ПР1).
        conditions: {
          orderBy: { version: 'asc' },
          select: {
            id: true,
            version: true,
            validFrom: true,
            validTo: true,
            tariffId: true,
            tariffSnapshot: true,
            finalPrice: true,
            group: { select: { id: true, name: true } },
            coach: { select: { id: true, fullName: true } },
          },
        },
        sale: {
          select: { id: true, saleType: true, soldAt: true, soldById: true, finalPrice: true },
        },
        transfers: {
          select: {
            id: true,
            transferDate: true,
            fromBranchId: true,
            toBranchId: true,
            fromGroupId: true,
            toGroupId: true,
            fromConditionId: true,
            toConditionId: true,
            reason: true,
            createdById: true,
          },
        },
      },
    });
    const groupIds = new Set<string>();
    for (const s of services)
      for (const tr of s.transfers) {
        if (tr.fromGroupId) groupIds.add(tr.fromGroupId);
        if (tr.toGroupId) groupIds.add(tr.toGroupId);
        branch(tr.fromBranchId);
        branch(tr.toBranchId);
      }
    const groups = groupIds.size
      ? new Map(
          (
            await this.prisma.group.findMany({
              where: { id: { in: [...groupIds] } },
              select: { id: true, name: true },
            })
          ).map((g) => [g.id, g]),
        )
      : new Map<string, LifecycleRef>();
    // Филиалы «откуда/куда» перевода дорешаются вместе с остальными ссылками.
    const transferBranches = new Map<LifecycleEvent, [string, string]>();

    const tariffRef = (c: { tariffId: string; tariffSnapshot: unknown }): LifecycleRef => ({
      id: c.tariffId,
      name: (c.tariffSnapshot as { name?: string } | null)?.name ?? '—',
    });
    for (const s of services) {
      const v1 = s.conditions[0];
      const last = s.conditions[s.conditions.length - 1];
      const conditionById = new Map(s.conditions.map((c) => [c.id, c]));
      if (want('SERVICE_SOLD'))
        push(
          {
            id: `SERVICE_SOLD:${s.id}`,
            type: 'SERVICE_SOLD',
            at: (s.sale?.soldAt ?? s.createdAt).toISOString(),
            date: dateOnly(s.startDate),
            source: s.sale
              ? { table: 'service_sales', id: s.sale.id }
              : { table: 'child_services', id: s.id },
            data: {
              serviceId: s.id,
              saleType: s.sale?.saleType ?? null,
              saleTypeLabel: s.sale?.saleType
                ? SALE_TYPE_LABELS[s.sale.saleType as SaleType]
                : null,
              // Снимок первой версии условий; только для услуг без условий — текущие значения.
              tariff: v1 ? tariffRef(v1) : s.tariff,
              category: s.category,
              group: v1 ? v1.group : s.group,
              coach: v1?.coach ? { id: v1.coach.id, name: v1.coach.fullName } : null,
              startDate: dateOnly(v1?.validFrom ?? s.startDate),
              finalPrice:
                financeAmounts && s.sale
                  ? s.sale.finalPrice.toFixed(2)
                  : financeAmounts && v1
                    ? v1.finalPrice.toFixed(2)
                    : null,
            },
          },
          s.sale?.soldById ?? s.createdById,
          s.branchId,
        );
      // Закрытие при отчислении показывается событием EXPULSION (одна запись на отчисление).
      if (s.endedOn && s.endReason !== 'EXPELLED' && want('SERVICE_ENDED'))
        push(
          {
            id: `SERVICE_ENDED:${s.id}`,
            type: 'SERVICE_ENDED',
            at: dateAt(dateOnly(s.endedOn)),
            date: dateOnly(s.endedOn),
            source: { table: 'child_services', id: s.id },
            data: {
              serviceId: s.id,
              tariff: last ? tariffRef(last) : s.tariff,
              endReason: s.endReason,
            },
          },
          s.endedById,
          s.branchId,
        );
      if (want('SERVICE_TRANSFER'))
        for (const tr of s.transfers) {
          const from = conditionById.get(tr.fromConditionId);
          const to = conditionById.get(tr.toConditionId);
          const ev = {
            id: `SERVICE_TRANSFER:${tr.id}`,
            type: 'SERVICE_TRANSFER' as const,
            at: dateAt(dateOnly(tr.transferDate)),
            date: dateOnly(tr.transferDate),
            source: { table: 'service_transfers', id: tr.id },
            data: {
              serviceId: s.id,
              fromBranch: null as LifecycleRef | null,
              toBranch: null as LifecycleRef | null,
              fromGroup: tr.fromGroupId ? (groups.get(tr.fromGroupId) ?? null) : null,
              toGroup: tr.toGroupId ? (groups.get(tr.toGroupId) ?? null) : null,
              fromTariff: from ? tariffRef(from) : null,
              toTariff: to ? tariffRef(to) : null,
              fromCoach: from?.coach ? { id: from.coach.id, name: from.coach.fullName } : null,
              toCoach: to?.coach ? { id: to.coach.id, name: to.coach.fullName } : null,
              fromPeriod: from
                ? {
                    from: dateOnly(from.validFrom),
                    to: from.validTo ? dateOnly(from.validTo) : null,
                  }
                : null,
              fromPrice: financeAmounts && from ? from.finalPrice.toFixed(2) : null,
              toPrice: financeAmounts && to ? to.finalPrice.toFixed(2) : null,
              reason: tr.reason,
            },
          };
          push(ev, tr.createdById, tr.toBranchId);
          transferBranches.set(events[events.length - 1]!, [tr.fromBranchId, tr.toBranchId]);
        }
    }

    // --- Отчисления и причины ухода ------------------------------------------
    const expulsions = await this.prisma.childExpulsion.findMany({
      where: { childId },
      orderBy: { expelledOn: 'asc' },
      select: {
        id: true,
        branchId: true,
        expelledOn: true,
        reason: true,
        createdById: true,
      },
    });
    if (want('EXPULSION'))
      for (const e of expulsions)
        push(
          {
            id: `EXPULSION:${e.id}`,
            type: 'EXPULSION',
            at: dateAt(dateOnly(e.expelledOn)),
            date: dateOnly(e.expelledOn),
            source: { table: 'child_expulsions', id: e.id },
            data: { expulsionId: e.id, reason: e.reason },
          },
          e.createdById,
          e.branchId,
        );
    if (want('LEAVE_REASON')) {
      const reasons = await this.prisma.childLeaveReason.findMany({
        where: { childId },
        select: {
          id: true,
          expulsionId: true,
          source: true,
          channel: true,
          recordedAt: true,
          recordedById: true,
          supersededAt: true,
          reason: { select: { id: true, name: true } },
          expulsion: { select: { branchId: true } },
        },
      });
      for (const r of reasons)
        push(
          {
            id: `LEAVE_REASON:${r.id}`,
            type: 'LEAVE_REASON',
            at: r.recordedAt.toISOString(),
            date: null,
            source: { table: 'child_leave_reasons', id: r.id },
            data: {
              expulsionId: r.expulsionId,
              source: r.source,
              channel: r.channel,
              reason: r.reason,
              superseded: r.supersededAt !== null,
            },
          },
          r.recordedById,
          r.expulsion.branchId,
        );
    }

    // --- Финансы -------------------------------------------------------------
    if (want('PAYMENT')) {
      const payments = await this.prisma.payment.findMany({
        where: { childId },
        select: {
          id: true,
          number: true,
          paidOn: true,
          amount: true,
          branchId: true,
          createdById: true,
        },
      });
      for (const p of payments)
        push(
          {
            id: `PAYMENT:${p.id}`,
            type: 'PAYMENT',
            at: dateAt(dateOnly(p.paidOn)),
            date: dateOnly(p.paidOn),
            source: { table: 'payments', id: p.id },
            data: { number: p.number, amount: financeAmounts ? p.amount.toFixed(2) : null },
          },
          p.createdById,
          p.branchId,
        );
    }
    if (want('DEBT_MONTH_END')) {
      const snaps = await this.prisma.debtSnapshot.findMany({
        where: { childId, debt: { gt: 0 } },
        select: { month: true, debt: true, branchId: true },
      });
      for (const d of snaps) {
        const month = dateOnly(d.month);
        push(
          {
            id: `DEBT_MONTH_END:${childId}:${month}`,
            type: 'DEBT_MONTH_END',
            at: dateAt(month),
            date: month,
            source: { table: 'debt_snapshots', id: `${childId}:${month}` },
            data: { month, amount: financeAmounts ? d.debt.toFixed(2) : null },
          },
          null,
          d.branchId,
        );
      }
    }
    if (want('VACATION_RECALC')) {
      // Только отпуск: перерасчёты по болезни основаны на медицинских справках — не показываются.
      const recalcs = await this.prisma.recalculationRequest.findMany({
        where: { childId, kind: 'VACATION' },
        select: {
          id: true,
          branchId: true,
          periodFrom: true,
          periodTo: true,
          status: true,
          createdAt: true,
          createdById: true,
        },
      });
      for (const r of recalcs)
        push(
          {
            id: `VACATION_RECALC:${r.id}`,
            type: 'VACATION_RECALC',
            at: r.createdAt.toISOString(),
            date: null,
            source: { table: 'recalculation_requests', id: r.id },
            data: {
              periodFrom: dateOnly(r.periodFrom),
              periodTo: dateOnly(r.periodTo),
              status: r.status,
            },
          },
          r.createdById,
          r.branchId,
        );
    }

    if (want('RECALCULATION')) {
      // Перерасчёты по справке о болезни основаны на медицинских документах — не показываются;
      // отпуск показывается отдельным типом VACATION_RECALC.
      const recalcs = await this.prisma.recalculationRequest.findMany({
        where: { childId, kind: { in: ['INDIVIDUAL', 'TRANSFER'] } },
        select: {
          id: true,
          branchId: true,
          kind: true,
          periodFrom: true,
          periodTo: true,
          status: true,
          approvedAmount: true,
          createdAt: true,
          createdById: true,
        },
      });
      for (const r of recalcs)
        push(
          {
            id: `RECALCULATION:${r.id}`,
            type: 'RECALCULATION',
            at: r.createdAt.toISOString(),
            date: null,
            source: { table: 'recalculation_requests', id: r.id },
            data: {
              kind: r.kind,
              kindLabel: RECALC_KIND_LABELS[r.kind as RecalcKind],
              periodFrom: dateOnly(r.periodFrom),
              periodTo: dateOnly(r.periodTo),
              status: r.status,
              statusLabel: RECALC_STATUS_LABELS[r.status as RecalcStatus],
              amount: financeAmounts && r.approvedAmount ? r.approvedAmount.toFixed(2) : null,
            },
          },
          r.createdById,
          r.branchId,
        );
    }
    if (want('CARD_CHANGED')) {
      // Изменения полей карточки и связей с родителями — из журнала аудита; создание и смена
      // статуса уже показаны событиями CHILD_CREATED / STATUS_CHANGED. ИИН — только «изменён».
      const logs = await this.prisma.auditLog.findMany({
        where: {
          entityType: 'Child',
          entityId: childId,
          action: { in: [...CARD_HISTORY_ACTIONS] },
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          action: true,
          diff: true,
          createdAt: true,
          actorUserId: true,
          branchId: true,
        },
        take: 500,
      });
      for (const l of logs) {
        const fields = humanizeAuditChanges(l.diff);
        // Запись без читаемых изменений (только служебные ключи) в ленту не выводится.
        if (fields.length === 0 && l.action === 'child.updated') continue;
        push(
          {
            id: `CARD_CHANGED:${l.id}`,
            type: 'CARD_CHANGED',
            at: l.createdAt.toISOString(),
            date: null,
            source: { table: 'audit_logs', id: l.id },
            data: { action: l.action, title: historyTitle(l.action), fields },
          },
          l.actorUserId,
          l.branchId,
        );
      }
    }

    // --- Посещаемость (агрегат по месяцам) -----------------------------------
    if (want('ATTENDANCE_MONTH')) {
      const marks = await this.prisma.attendanceMark.findMany({
        where: { childId, lesson: { status: 'SCHEDULED', startsAt: { lte: new Date() } } },
        select: { status: true, lesson: { select: { date: true, startsAt: true } } },
      });
      for (const m of aggregateAttendance(
        marks.map((x) => ({
          date: dateOnly(x.lesson.date),
          startsAt: x.lesson.startsAt,
          status: x.status as MarkStatus,
        })),
      ))
        push(
          {
            id: `ATTENDANCE_MONTH:${childId}:${m.month}`,
            type: 'ATTENDANCE_MONTH',
            at: dateAt(m.month),
            date: m.month,
            source: { table: 'attendance_marks', id: `${childId}:${m.month}` },
            data: m,
          },
          null,
          null,
        );
    }

    // --- Клиентская работа -----------------------------------------------------
    if (want('WORK_STATUS')) {
      const rows = await this.prisma.childWorkStatus.findMany({
        where: { childId },
        select: {
          id: true,
          branchId: true,
          createdAt: true,
          setById: true,
          definition: { select: { id: true, name: true, color: true } },
        },
      });
      for (const w of rows)
        push(
          {
            id: `WORK_STATUS:${w.id}`,
            type: 'WORK_STATUS',
            at: w.createdAt.toISOString(),
            date: null,
            source: { table: 'child_work_statuses', id: w.id },
            data: {
              status: { id: w.definition.id, name: w.definition.name },
              color: w.definition.color.toLowerCase(),
            },
          },
          w.setById,
          w.branchId,
        );
    }
    if (want('CONTACT')) {
      const rows = await this.prisma.childContact.findMany({
        where: { childId },
        select: {
          id: true,
          branchId: true,
          contactedAt: true,
          adminUserId: true,
          type: true,
          result: true,
        },
      });
      for (const c of rows)
        push(
          {
            id: `CONTACT:${c.id}`,
            type: 'CONTACT',
            at: c.contactedAt.toISOString(),
            date: null,
            source: { table: 'child_contacts', id: c.id },
            data: { type: c.type, result: c.result },
          },
          c.adminUserId,
          c.branchId,
        );
    }
    if (want('RANK_ASSIGNED')) {
      const rows = await this.prisma.childRankRecord.findMany({
        where: { childId },
        select: { id: true, rank: true, assignedOn: true, recordedById: true },
      });
      for (const r of rows)
        push(
          {
            id: `RANK_ASSIGNED:${r.id}`,
            type: 'RANK_ASSIGNED',
            at: dateAt(dateOnly(r.assignedOn)),
            date: dateOnly(r.assignedOn),
            source: { table: 'child_rank_records', id: r.id },
            data: { rank: r.rank },
          },
          r.recordedById,
          null,
        );
    }
    if (want('CRM_ACTION')) {
      const rows = await this.prisma.integrationOutboxEvent.findMany({
        where: { childId },
        select: {
          id: true,
          kind: true,
          status: true,
          branchId: true,
          createdAt: true,
          requestedById: true,
        },
      });
      for (const e of rows)
        push(
          {
            id: `CRM_ACTION:${e.id}`,
            type: 'CRM_ACTION',
            at: e.createdAt.toISOString(),
            date: null,
            source: { table: 'integration_outbox_events', id: e.id },
            data: { kind: e.kind, status: e.status },
          },
          e.requestedById,
          e.branchId,
        );
    }

    // --- Дорешение ссылок ---------------------------------------------------
    const [users, branches] = await Promise.all([
      userIds.size
        ? this.prisma.user.findMany({
            where: { id: { in: [...userIds] } },
            select: { id: true, fullName: true },
          })
        : [],
      branchIds.size
        ? this.prisma.branch.findMany({
            where: { id: { in: [...branchIds] } },
            select: { id: true, name: true },
          })
        : [],
    ]);
    const userMap = new Map<string, LifecyclePersonRef>(users.map((u) => [u.id, u]));
    const branchMap = new Map<string, LifecycleRef>(branches.map((b) => [b.id, b]));
    for (const p of pending) {
      p.event.actor = p.actorId ? (userMap.get(p.actorId) ?? null) : null;
      p.event.branch = p.branchId ? (branchMap.get(p.branchId) ?? null) : null;
      const tb = transferBranches.get(p.event);
      if (tb && p.event.type === 'SERVICE_TRANSFER') {
        p.event.data.fromBranch = branchMap.get(tb[0]) ?? null;
        p.event.data.toBranch = branchMap.get(tb[1]) ?? null;
      }
    }

    // --- Сводка ----------------------------------------------------------------
    const firstTrial = trials[0];
    const firstService = services[0];
    const lastExpulsion = expulsions[expulsions.length - 1];
    let currentDebt: string | null = null;
    if (financeAmounts && this.integrations.finance) {
      const fin = await this.integrations.finance.forChildren(ctx, [childId]);
      currentDebt = fin?.get(childId)?.debt ?? null;
    }
    const page = paginateEvents(events, query.order ?? 'asc', query.page, query.pageSize);
    return {
      child: {
        id: child.id,
        code: child.code,
        fullName: fullName(child),
        status: child.status,
      },
      summary: {
        status: child.status,
        firstTrialAt:
          allowed.has('TRIAL_BOOKED') && firstTrial
            ? firstTrial.lesson.startsAt.toISOString()
            : null,
        firstServiceOn:
          allowed.has('SERVICE_SOLD') && firstService ? dateOnly(firstService.startDate) : null,
        lastExpelledOn:
          allowed.has('EXPULSION') && lastExpulsion ? dateOnly(lastExpulsion.expelledOn) : null,
        returnsCount: allowed.has('SERVICE_SOLD')
          ? services.filter((s) => s.sale?.saleType === 'RETURNING_CLIENT').length
          : 0,
        currentDebt,
      },
      items: page.items,
      meta: page.meta,
      hiddenTypes,
    };
  }
}
