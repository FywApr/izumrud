import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  SLA_RUNNING_STATUSES,
  type ChildClientWorkView,
  type ChildRiskView,
  type ContactView,
  type ResponsibleAdminView,
  type RiskReason,
  type RiskReasonView,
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
import { computeMedicalStatus } from '../shared/medical.js';
import { dateOnly, parseDateOnly, todayIso } from '../shared/normalize.js';
import type {
  AssignResponsibleDto,
  ContactDto,
  EndResponsibleDto,
  RiskSettingsDto,
  WorkStatusDto,
} from './client-work.dto.js';

/**
 * Источник причины риска (ТЗ 2.4.2). Реализуются только источники с реальными данными;
 * остальные подключаются модулями «Финансы» и «Посещаемость» через этот интерфейс.
 */
export interface RiskSource {
  reason: RiskReason;
  /** null — модуль-источник не подключён (риск не рассчитывается, а не «нет риска»). */
  module: 'finance' | 'attendance' | null;
  evaluate(childId: string, today: string): Promise<RiskReasonView | null>;
}

const DEFAULT_RISK_SETTINGS = {
  attendanceThresholdPercent: 70,
  attendanceWindowDays: 30,
  unpaidCheckDayOfMonth: 16,
  clearanceExpiringDays: 14,
};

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
        reason: 'NO_MEDICAL_CLEARANCE',
        module: null,
        evaluate: async (childId, today) => {
          const [docs, suspensions] = await Promise.all([
            this.prisma.childDocument.findMany({
              where: { childId, documentType: 'MEDICAL_CERTIFICATE', status: 'ACTIVE' },
              select: { validFrom: true, expiresAt: true, verificationStatus: true },
            }),
            this.prisma.childMedicalSuspension.findMany({
              where: { childId, liftedAt: null },
              select: { startsOn: true, endsOn: true, liftedAt: true },
            }),
          ]);
          const status = computeMedicalStatus(docs, suspensions, today);
          if (status.status === 'NONE') return { reason: 'NO_MEDICAL_CLEARANCE', detail: null };
          if (status.status === 'SUSPENDED')
            return { reason: 'NO_MEDICAL_CLEARANCE', detail: 'Временно отстранён' };
          return null;
        },
      },
      {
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
      // Источники будущих модулей — не рассчитываются и не подменяются нулём.
      { reason: 'UNPAID_CHARGES', module: 'finance', evaluate: async () => null },
      { reason: 'LOW_ATTENDANCE', module: 'attendance', evaluate: async () => null },
      { reason: 'OVERDUE_PROMISED_PAYMENT', module: 'finance', evaluate: async () => null },
    ];
  }

  /**
   * Подключение источника риска модулем-владельцем данных (ТЗ 2.4.2): заменяет заглушку
   * «не подключено» той же причины. Вызывается модулем «Финансы» при старте.
   */
  registerRiskSource(reason: RiskReason, evaluate: RiskSource['evaluate']) {
    this.sources = this.sources.map((s) =>
      s.reason === reason ? { reason, module: null, evaluate } : s,
    );
  }

  async riskSettings(organizationId: string) {
    const row = await this.prisma.organizationRiskSettings.findUnique({
      where: { organizationId },
    });
    return row
      ? {
          attendanceThresholdPercent: row.attendanceThresholdPercent,
          attendanceWindowDays: row.attendanceWindowDays,
          unpaidCheckDayOfMonth: row.unpaidCheckDayOfMonth,
          clearanceExpiringDays: row.clearanceExpiringDays,
        }
      : { ...DEFAULT_RISK_SETTINGS };
  }

  /** Несколько причин одновременно; каждая снимается автоматически после устранения. */
  async risk(childId: string, organizationId: string): Promise<ChildRiskView> {
    const today = todayIso();
    const reasons: RiskReasonView[] = [];
    const notConnected: ChildRiskView['notConnected'] = [];
    for (const source of this.sources) {
      if (source.module) {
        notConnected.push({ reason: source.reason, module: source.module });
        continue;
      }
      const found = await source.evaluate(childId, today);
      if (found) reasons.push(found);
    }
    return { reasons, notConnected, settings: await this.riskSettings(organizationId) };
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
        include: { setBy: person, task: { select: { id: true, number: true, status: true } } },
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
      status: s.status,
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

  /** Рабочий статус не меняет статус обучения ребёнка (ТЗ 2.4.2). */
  async setWorkStatus(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: WorkStatusDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.CLIENT_WORK_MANAGE);
    if (dto.branchId && !scope.branchIds.includes(dto.branchId))
      throw AppException.badRequest('Ребёнок не прикреплён к филиалу');
    if (dto.status === 'ACCOUNTING_REQUEST' && !dto.taskId)
      throw AppException.badRequest('Статус «Запрос в отдел учёта» требует ссылки на задачу');
    if (dto.taskId) {
      const task = await this.prisma.task.findFirst({ where: { id: dto.taskId, childId } });
      if (!task) throw AppException.badRequest('Задача не найдена у этого ребёнка');
    }
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.childWorkStatus.create({
        data: {
          childId,
          branchId: dto.branchId ?? null,
          status: dto.status,
          taskId: dto.taskId ?? null,
          comment: dto.comment?.trim() || null,
          setById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.work_status_set',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: dto.branchId ?? scope.branchIds[0] ?? null,
          data: { workStatusId: row.id, status: dto.status, taskId: dto.taskId ?? null },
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
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationRiskSettings.upsert({
        where: { organizationId },
        create: { organizationId, ...dto },
        update: dto,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'risk_settings.updated',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          data: { ...dto },
          client,
        },
        tx,
      );
    });
    return this.riskSettings(organizationId);
  }
}
