import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  RISK_SETTINGS_NOT_APPLIED_MESSAGE,
  SLA_RUNNING_STATUSES,
  type ChildClientWorkView,
  type ChildRiskView,
  type ContactView,
  type ResponsibleAdminView,
  type RiskReason,
  type RiskReasonView,
  type RiskSettingsView,
  type WorkStatusView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import { dateOnly, parseDateOnly, todayIso } from '../shared/normalize.js';
import type {
  AssignResponsibleDto,
  ContactDto,
  EndResponsibleDto,
  RiskSettingsDto,
  WorkStatusDto,
} from './client-work.dto.js';

/**
 * Источник причины риска (ТЗ 2.4.2; Замечания 30.11, 1.7). Отсутствие или истечение медицинского
 * допуска в зону риска НЕ входит — это отдельное предупреждение медицинского статуса.
 */
export interface RiskSource {
  reason: RiskReason;
  /** null — модуль-источник подключён (или источник собственный). */
  module: 'finance' | 'attendance' | null;
  /** Порог не задан → правило выключено (сообщается в `disabled`, а не как «нет риска»). */
  disabledWhen?: (settings: RiskSettingsView) => boolean;
  evaluate(
    childId: string,
    today: string,
    settings: RiskSettingsView,
  ): Promise<RiskReasonView | null>;
}

const DEFAULT_RISK_SETTINGS = {
  attendanceThresholdPercent: 70,
  attendanceWindowDays: 30,
  unpaidCheckDayOfMonth: 16,
  clearanceExpiringDays: 14,
  consecutiveAbsences: null,
  noAttendanceDays: null,
  paymentDueDay: null,
  debtOverdueDay: null,
  criticalDebtDay: null,
};

const DAY_MS = 24 * 60 * 60 * 1000;

const person = { select: { id: true, fullName: true } } as const;

/**
 * Подготовка рабочего места «Моя база» (ТЗ 2.4.2): ответственный администратор по филиалу
 * (с историей), рабочие статусы (не меняют статус ребёнка), история контактов и зона риска.
 * Само рабочее место «Моя база» — отдельный этап.
 */
@Injectable()
export class ClientWorkService {
  private sources: RiskSource[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly access: AccessControlService,
    private readonly audit: AuditService,
  ) {
    this.sources = [
      {
        reason: 'CONSECUTIVE_ABSENCES',
        module: null,
        disabledWhen: (st) => st.consecutiveAbsences === null,
        evaluate: async (childId, _today, st) => {
          const n = st.consecutiveAbsences;
          if (n === null) return null;
          // Решение: пропуском считается только отметка «Не пришёл» (ABSENT). Болезнь, отпуск и
          // «не допущен» — не пропуск и прерывают серию. Считаются только проведённые занятия
          // (SCHEDULED) из последних отмеченных занятий ребёнка.
          const marks = await this.prisma.attendanceMark.findMany({
            where: { childId, lesson: { status: 'SCHEDULED', startsAt: { lte: new Date() } } },
            orderBy: { lesson: { startsAt: 'desc' } },
            take: n,
            select: { status: true },
          });
          return marks.length === n && marks.every((m) => m.status === 'ABSENT')
            ? { reason: 'CONSECUTIVE_ABSENCES', detail: `${n} подряд` }
            : null;
        },
      },
      {
        reason: 'NO_ATTENDANCE_DAYS',
        module: null,
        disabledWhen: (st) => st.noAttendanceDays === null,
        evaluate: async (childId, today, st) => {
          const days = st.noAttendanceDays;
          if (days === null) return null;
          // Учитывается только ребёнок с действующей услугой, начавшейся не менее N дней назад.
          const startedBefore = parseDateOnly(today);
          startedBefore.setUTCDate(startedBefore.getUTCDate() - days);
          const active = await this.prisma.childService.count({
            where: { childId, status: 'ACTIVE', startDate: { lte: startedBefore } },
          });
          if (!active) return null;
          const last = await this.prisma.attendanceMark.findFirst({
            where: { childId, status: 'PRESENT' },
            orderBy: { lesson: { startsAt: 'desc' } },
            select: { lesson: { select: { startsAt: true } } },
          });
          const cutoff = new Date(Date.now() - days * DAY_MS);
          return !last || last.lesson.startsAt < cutoff
            ? {
                reason: 'NO_ATTENDANCE_DAYS',
                detail: last ? `нет посещений более ${days} дн.` : 'посещений не было',
              }
            : null;
        },
      },
      {
        reason: 'WORK_STATUS_RISK',
        module: null,
        evaluate: async (childId) => {
          const latest = await this.prisma.childWorkStatus.findFirst({
            where: { childId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { definition: { select: { name: true, countsAsRisk: true } } },
          });
          return latest?.definition.countsAsRisk
            ? { reason: 'WORK_STATUS_RISK', detail: latest.definition.name }
            : null;
        },
      },
      {
        // Решение: просроченная задача сохранена (Замечания 30.11 её не упоминают).
        reason: 'OVERDUE_TASK',
        module: null,
        evaluate: async (childId) => {
          const overdue = await this.prisma.task.findMany({
            where: {
              childId,
              status: { in: [...SLA_RUNNING_STATUSES] },
              dueAt: { lt: new Date() },
            },
            select: { number: true },
          });
          return overdue.length
            ? { reason: 'OVERDUE_TASK', detail: overdue.map((t) => t.number).join(', ') }
            : null;
        },
      },
      // Источники модуля «Финансы» подключаются через registerRiskSource (день проверки — 16-е, Q-CF-10).
      { reason: 'UNPAID_CHARGES', module: 'finance', evaluate: async () => null },
      { reason: 'OVERDUE_PROMISED_PAYMENT', module: 'finance', evaluate: async () => null },
    ];
  }

  /**
   * Подключение источника риска модулем-владельцем данных (ТЗ 2.4.2): заменяет заглушку
   * «не подключено» той же причины. Вызывается модулем «Финансы» при старте.
   */
  registerRiskSource(reason: RiskReason, evaluate: RiskSource['evaluate']) {
    // Источник, которого ещё нет в списке (LOW_ATTENDANCE, NO_MEDICAL_CLEARANCE — модуль аналитики B7),
    // добавляется; он сам возвращает null, пока правило выключено настройкой организации.
    this.sources = this.sources.some((s) => s.reason === reason)
      ? this.sources.map((s) => (s.reason === reason ? { reason, module: null, evaluate } : s))
      : [...this.sources, { reason, module: null, evaluate }];
  }

  /** Чтение порогов организации: организация должна входить в область пользователя. */
  async riskSettingsFor(ctx: AccessContext, organizationId: string) {
    const scope = ctx.scopeFilter(PERMISSIONS.CHILDREN_READ);
    let allowed = scope.kind === 'all';
    if (scope.kind === 'scoped')
      allowed =
        scope.organizationIds.includes(organizationId) ||
        (scope.branchIds.length > 0 &&
          (await this.prisma.branch.count({
            where: { organizationId, id: { in: scope.branchIds } },
          })) > 0);
    if (!allowed) throw AppException.notFound('Организация не найдена');
    return this.riskSettings(organizationId);
  }

  async riskSettings(organizationId: string): Promise<RiskSettingsView> {
    const row = await this.prisma.organizationRiskSettings.findUnique({
      where: { organizationId },
    });
    const base = row ?? DEFAULT_RISK_SETTINGS;
    return {
      attendanceThresholdPercent: base.attendanceThresholdPercent,
      attendanceWindowDays: base.attendanceWindowDays,
      unpaidCheckDayOfMonth: base.unpaidCheckDayOfMonth,
      clearanceExpiringDays: base.clearanceExpiringDays,
      consecutiveAbsences: base.consecutiveAbsences,
      noAttendanceDays: base.noAttendanceDays,
      paymentDueDay: base.paymentDueDay,
      debtOverdueDay: base.debtOverdueDay,
      criticalDebtDay: base.criticalDebtDay,
      notApplied: ['paymentDueDay', 'debtOverdueDay', 'criticalDebtDay'],
      notAppliedMessage: RISK_SETTINGS_NOT_APPLIED_MESSAGE,
    };
  }

  /** Несколько причин одновременно; каждая снимается автоматически после устранения. */
  async risk(childId: string, organizationId: string): Promise<ChildRiskView> {
    const today = todayIso();
    const settings = await this.riskSettings(organizationId);
    const reasons: RiskReasonView[] = [];
    const notConnected: ChildRiskView['notConnected'] = [];
    const disabled: ChildRiskView['disabled'] = [];
    for (const source of this.sources) {
      if (source.module) {
        notConnected.push({ reason: source.reason, module: source.module });
        continue;
      }
      if (source.disabledWhen?.(settings)) {
        disabled.push({
          reason: source.reason,
          why: 'THRESHOLD_NOT_SET',
          message: 'Порог не задан — правило выключено',
        });
        continue;
      }
      const found = await source.evaluate(childId, today, settings);
      if (found) reasons.push(found);
    }
    return { reasons, notConnected, disabled, settings };
  }

  private toResponsible(
    row: Prisma.ChildResponsibleAdminGetPayload<{
      include: {
        branch: { select: { id: true; name: true } };
        user: typeof person;
        assignedBy: typeof person;
      };
    }>,
  ): ResponsibleAdminView {
    return {
      id: row.id,
      branch: row.branch,
      user: row.user,
      validFrom: row.validFrom.toISOString(),
      validTo: row.validTo?.toISOString() ?? null,
      reason: row.reason,
      assignedBy: row.assignedBy,
    };
  }

  async view(ctx: AccessContext, childId: string): Promise<ChildClientWorkView> {
    const scope = await this.policy.assertChild(ctx, childId);
    const [responsible, statuses, contacts] = await Promise.all([
      this.prisma.childResponsibleAdmin.findMany({
        where: { childId },
        orderBy: { validFrom: 'desc' },
        include: { branch: { select: { id: true, name: true } }, user: person, assignedBy: person },
      }),
      this.prisma.childWorkStatus.findMany({
        where: { childId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          setBy: person,
          task: { select: { id: true, number: true, status: true } },
          definition: { select: { id: true, name: true, color: true } },
        },
      }),
      this.prisma.childContact.findMany({
        where: { childId },
        orderBy: { contactedAt: 'desc' },
        take: 100,
        include: { admin: person },
      }),
    ]);
    const workStatuses: WorkStatusView[] = statuses.map((s) => ({
      id: s.id,
      definition: s.definition,
      status: s.status,
      reason: s.reason,
      branchId: s.branchId,
      task: s.task,
      comment: s.comment,
      setBy: s.setBy,
      createdAt: s.createdAt.toISOString(),
    }));
    const contactViews: ContactView[] = contacts.map((c) => ({
      id: c.id,
      type: c.type,
      contactedAt: c.contactedAt.toISOString(),
      result: c.result,
      comment: c.comment,
      nextAction: c.nextAction,
      nextActionAt: c.nextActionAt ? dateOnly(c.nextActionAt) : null,
      promisedPaymentOn: c.promisedPaymentOn ? dateOnly(c.promisedPaymentOn) : null,
      admin: c.admin,
      createdAt: c.createdAt.toISOString(),
    }));
    return {
      responsible: responsible.filter((r) => r.validTo === null).map((r) => this.toResponsible(r)),
      responsibleHistory: responsible.map((r) => this.toResponsible(r)),
      workStatus: workStatuses[0] ?? null,
      workStatusHistory: workStatuses,
      contacts: contactViews,
      risk: await this.risk(childId, scope.organizationId),
      abilities: {
        assignResponsible: this.policy.canAccessChild(
          ctx,
          PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN,
          scope,
        ),
        manage: this.policy.canAccessChild(ctx, PERMISSIONS.CLIENT_WORK_MANAGE, scope),
      },
    };
  }

  /** Сотрудники, которых можно закрепить за ребёнком в филиале (доступ к детям этого филиала). */
  async eligibleAdmins(ctx: AccessContext, childId: string, branchId: string) {
    await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_READ);
    const branch = await this.policy.resolveBranch(
      ctx,
      branchId,
      PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN,
    );
    const now = new Date();
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        assignments: {
          some: {
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            role: { permissions: { some: { permission: { code: PERMISSIONS.CHILDREN_READ } } } },
            AND: [
              {
                OR: [
                  { scopeType: 'BRANCH', branchId: branch.id },
                  { scopeType: 'ORGANIZATION', organizationId: branch.organizationId },
                ],
              },
            ],
          },
        },
      },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true },
    });
    return users;
  }

  async assignResponsible(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: AssignResponsibleDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_READ);
    const branch = await this.policy.resolveBranch(
      ctx,
      dto.branchId,
      PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN,
    );
    if (!scope.branchIds.includes(branch.id))
      throw AppException.badRequest('Ребёнок не прикреплён к выбранному филиалу');
    // Ответственный должен сам иметь доступ к детям этого филиала (ТЗ 2.4.2: «Моя база»).
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { status: true },
    });
    const targetCtx =
      target?.status === 'ACTIVE' ? await this.access.loadContext(dto.userId) : null;
    if (
      !targetCtx ||
      !targetCtx.canAccess(PERMISSIONS.CHILDREN_READ, {
        organizationId: branch.organizationId,
        branchId: branch.id,
      })
    )
      throw AppException.badRequest('Сотрудник не работает с детьми этого филиала');
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const current = await tx.childResponsibleAdmin.findFirst({
        where: { childId, branchId: branch.id, validTo: null },
      });
      if (current?.userId === dto.userId)
        throw AppException.conflict('Сотрудник уже ответственный');
      if (current)
        await tx.childResponsibleAdmin.update({
          where: { id: current.id },
          data: { validTo: now },
        });
      const row = await tx.childResponsibleAdmin.create({
        data: {
          childId,
          branchId: branch.id,
          organizationId: branch.organizationId,
          userId: dto.userId,
          validFrom: now,
          reason: dto.reason?.trim() || null,
          assignedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.responsible_assigned',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: branch.id,
          data: {
            assignmentId: row.id,
            userId: dto.userId,
            previousUserId: current?.userId ?? null,
          },
          client,
        },
        tx,
      );
    });
    return this.view(ctx, childId);
  }

  async endResponsible(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    assignmentId: string,
    dto: EndResponsibleDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId);
    const row = await this.prisma.childResponsibleAdmin.findFirst({
      where: { id: assignmentId, childId, validTo: null },
    });
    if (!row) throw AppException.notFound('Назначение не найдено');
    if (
      !ctx.canAccess(PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await tx.childResponsibleAdmin.update({
        where: { id: assignmentId },
        data: { validTo: new Date(), reason: dto.reason.trim() },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.responsible_unassigned',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: row.branchId,
          data: { assignmentId, userId: row.userId },
          client,
        },
        tx,
      );
    });
    return this.view(ctx, childId);
  }

  /**
   * Рабочий статус не меняет статус обучения ребёнка (ТЗ 2.4.2). Статус берётся из справочника
   * (Замечания 30.11, 1.8): только активные; причина и комментарий — если так задано в справочнике.
   * История append-only.
   */
  async setWorkStatus(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: WorkStatusDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CLIENT_WORK_MANAGE);
    if (dto.branchId) {
      if (!scope.branchIds.includes(dto.branchId))
        throw AppException.badRequest('Ребёнок не прикреплён к филиалу');
      if (
        !ctx.canAccess(PERMISSIONS.CLIENT_WORK_MANAGE, {
          organizationId: scope.organizationId,
          branchId: dto.branchId,
        })
      )
        throw AppException.forbidden();
    }
    const definition = await this.prisma.workStatusDefinition.findUnique({
      where: { id: dto.statusId },
    });
    if (!definition) throw AppException.badRequest('Рабочий статус не найден в справочнике');
    if (!definition.active)
      throw AppException.badRequest('Рабочий статус архивирован — выберите действующий');
    const reason = dto.reason?.trim() || null;
    const comment = dto.comment?.trim() || null;
    const issues: { field: string; messages: string[] }[] = [];
    if (definition.reasonRequired && !reason)
      issues.push({ field: 'reason', messages: ['Укажите причину'] });
    if (definition.commentRequired && !comment)
      issues.push({ field: 'comment', messages: ['Укажите комментарий'] });
    if (issues.length) throw AppException.validation(issues);
    if (dto.taskId) {
      const task = await this.prisma.task.findFirst({ where: { id: dto.taskId, childId } });
      if (!task) throw AppException.badRequest('Задача не найдена у этого ребёнка');
    }
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.childWorkStatus.create({
        data: {
          childId,
          branchId: dto.branchId ?? null,
          statusId: definition.id,
          reason,
          taskId: dto.taskId ?? null,
          comment,
          setById: user.id,
        },
      });
      // Причина и комментарий в журнал не пишутся (свободный текст о ребёнке и семье).
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.work_status_set',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: dto.branchId ?? scope.branchIds[0] ?? null,
          data: {
            workStatusId: row.id,
            statusId: definition.id,
            statusName: definition.name,
            taskId: dto.taskId ?? null,
          },
          client,
        },
        tx,
      );
    });
    return this.view(ctx, childId);
  }

  async addContact(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: ContactDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CLIENT_WORK_MANAGE);
    if (dto.branchId && !scope.branchIds.includes(dto.branchId))
      throw AppException.badRequest('Ребёнок не прикреплён к филиалу');
    const contactedAt = new Date(dto.contactedAt);
    if (Number.isNaN(contactedAt.getTime()) || contactedAt.getTime() > Date.now() + 60_000)
      throw AppException.badRequest('Дата контакта не может быть в будущем');
    if (dto.promisedPaymentOn && dto.promisedPaymentOn < todayIso())
      throw AppException.badRequest('Обещанная дата оплаты не может быть в прошлом');
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.childContact.create({
        data: {
          childId,
          branchId: dto.branchId ?? null,
          adminUserId: user.id,
          contactedAt,
          type: dto.type,
          result: dto.result.trim(),
          comment: dto.comment?.trim() || null,
          nextAction: dto.nextAction?.trim() || null,
          nextActionAt: dto.nextActionAt ? parseDateOnly(dto.nextActionAt) : null,
          promisedPaymentOn: dto.promisedPaymentOn ? parseDateOnly(dto.promisedPaymentOn) : null,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.contact_logged',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: dto.branchId ?? scope.branchIds[0] ?? null,
          data: {
            contactId: row.id,
            type: dto.type,
            nextActionAt: dto.nextActionAt ?? null,
            promisedPaymentOn: dto.promisedPaymentOn ?? null,
          },
          client,
        },
        tx,
      );
    });
    return this.view(ctx, childId);
  }

  async updateRiskSettings(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: RiskSettingsDto,
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.CLIENT_WORK_CONFIGURE, { organizationId }))
      throw AppException.forbidden();
    const { consecutiveAbsences, noAttendanceDays, ...rest } = dto;
    // Порог посещаемости: undefined — не менять, null — выключить правило.
    const data = {
      ...rest,
      ...(consecutiveAbsences !== undefined ? { consecutiveAbsences } : {}),
      ...(noAttendanceDays !== undefined ? { noAttendanceDays } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationRiskSettings.upsert({
        where: { organizationId },
        create: { organizationId, ...data },
        update: data,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'risk_settings.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: { ...data },
          client,
        },
        tx,
      );
    });
    return this.riskSettings(organizationId);
  }
}
