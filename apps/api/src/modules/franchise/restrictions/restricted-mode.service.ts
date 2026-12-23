import { HttpStatus, Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FranchiseRestrictionOverrideView,
  type FranchiseRestrictionView,
  type RestrictedAction,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { assertNetworkScope, isoDate } from '../franchise-scope.js';

type Db = Prisma.TransactionClient | PrismaService;
const P = PERMISSIONS;

const ACTION_LABELS: Record<RestrictedAction, string> = {
  BRANCH_CREATE: 'создание нового филиала',
  PACKAGE_PROCESS_START: 'запуск нового процесса по пакету франшизы',
};

export interface RestrictionState {
  restricted: boolean;
  overdue: Array<{ id: string; typeName: string; periodStart: Date; dueAt: Date }>;
  activeOverride: Prisma.FranchiseRestrictionOverrideGetPayload<object> | null;
}

/**
 * Ограниченный режим франчайзи (ТЗ 2.5.18; ADR-066) — ВЫЧИСЛЯЕМОЕ состояние: у организации есть просроченный
 * обязательный отчёт (DRAFT/NEEDS_REVISION и срок истёк) и нет действующего ручного снятия. Рассинхронизация
 * флага невозможна: отправка комплектного отчёта снимает ограничение сама собой. Журнал включений/снятий
 * (`franchise_restriction_events`) нужен для истории; пишется сразу при действиях и фоновым заданием.
 *
 * Блокирует ТОЛЬКО явно перечисленные действия через `assertNotRestricted` (создание филиала, старт процессов
 * пакета); вход, просмотр, отчёты, роялти, обращения, учёт детей, посещаемость и оплаты не затрагиваются.
 */
@Injectable()
export class RestrictedModeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async state(
    organizationId: string,
    now = new Date(),
    db: Db = this.prisma,
  ): Promise<RestrictionState> {
    const [overdue, activeOverride] = await Promise.all([
      db.franchiseReport.findMany({
        where: {
          organizationId,
          mandatory: true,
          status: { in: ['DRAFT', 'NEEDS_REVISION'] },
          dueAt: { lte: now },
        },
        orderBy: { dueAt: 'asc' },
        select: { id: true, periodStart: true, dueAt: true, type: { select: { name: true } } },
      }),
      db.franchiseRestrictionOverride.findFirst({
        where: { organizationId, revokedAt: null, validUntil: { gt: now } },
        orderBy: { validUntil: 'desc' },
      }),
    ]);
    return {
      restricted: overdue.length > 0 && !activeOverride,
      overdue: overdue.map((r) => ({
        id: r.id,
        typeName: r.type.name,
        periodStart: r.periodStart,
        dueAt: r.dueAt,
      })),
      activeOverride,
    };
  }

  /** Точка контроля: бросает 409 FRANCHISE_RESTRICTED. Вызывается только перед блокируемыми действиями. */
  async assertNotRestricted(
    organizationId: string,
    action: RestrictedAction,
    db: Db = this.prisma,
  ): Promise<void> {
    const state = await this.state(organizationId, new Date(), db);
    if (!state.restricted) return;
    const first = state.overdue[0];
    throw new AppException(
      'FRANCHISE_RESTRICTED',
      `Ограниченный режим: просрочен обязательный отчёт «${first?.typeName ?? ''}» за ${first ? isoDate(first.periodStart) : ''}. ` +
        `Заблокировано: ${ACTION_LABELS[action]}. Сдайте отчёт или обратитесь в головной офис.`,
      HttpStatus.CONFLICT,
    );
  }

  /**
   * Приводит журнал в соответствие с вычисленным состоянием: пишет ENABLED/DISABLED только при смене.
   * Сериализуется advisory-блокировкой организации — повторная/параллельная обработка не дублирует записи.
   * Вызывается внутри транзакции действия или фоновым заданием.
   */
  async syncJournal(
    tx: Prisma.TransactionClient,
    organizationId: string,
    now = new Date(),
    cause: { reportId?: string | null; actorUserId?: string | null; reason?: string | null } = {},
  ): Promise<'ENABLED' | 'DISABLED' | null> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fr-restriction:${organizationId}`}, 0))`;
    const [state, last] = await Promise.all([
      this.state(organizationId, now, tx),
      tx.franchiseRestrictionEvent.findFirst({
        where: { organizationId, kind: { in: ['ENABLED', 'DISABLED'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { kind: true },
      }),
    ]);
    const wasRestricted = last?.kind === 'ENABLED';
    if (state.restricted === wasRestricted) return null;
    const kind = state.restricted ? 'ENABLED' : 'DISABLED';
    const event = await tx.franchiseRestrictionEvent.create({
      data: {
        organizationId,
        kind,
        reportId: cause.reportId ?? state.overdue[0]?.id ?? null,
        reason: cause.reason ?? null,
        actorUserId: cause.actorUserId ?? null,
      },
    });
    if (kind === 'ENABLED') await this.notifyEnabled(tx, organizationId, event.id, state);
    return kind;
  }

  private async notifyEnabled(
    tx: Prisma.TransactionClient,
    organizationId: string,
    eventId: string,
    state: RestrictionState,
  ) {
    const profile = await tx.franchiseProfile.findUnique({
      where: { organizationId },
      select: { responsibleAdminUserId: true },
    });
    if (!profile?.responsibleAdminUserId) return;
    const first = state.overdue[0];
    await this.notifications.notifyUsers(
      [profile.responsibleAdminUserId],
      {
        organizationId,
        kind: 'franchise_restricted',
        title: 'Включён ограниченный режим',
        body: `Просрочен обязательный отчёт «${first?.typeName ?? ''}». Создание филиалов и запуск процессов по пакету заблокированы до сдачи отчёта.`,
        entityType: 'FranchiseReport',
        ...(first ? { entityId: first.id } : {}),
        link: '/franchise/reports',
        dedupeKey: `fr-restricted:${eventId}`,
      },
      tx,
    );
  }

  // ---- чтение и ручное снятие -------------------------------------------------------------------

  private overrideView(
    o: Prisma.FranchiseRestrictionOverrideGetPayload<{
      include: { createdBy: { select: { fullName: true } } };
    }>,
    now: Date,
  ): FranchiseRestrictionOverrideView {
    return {
      id: o.id,
      reason: o.reason,
      validUntil: o.validUntil.toISOString(),
      active: o.revokedAt === null && o.validUntil > now,
      createdById: o.createdById,
      createdByName: o.createdBy?.fullName ?? null,
      createdAt: o.createdAt.toISOString(),
      revokedAt: o.revokedAt?.toISOString() ?? null,
      revokeReason: o.revokeReason,
    };
  }

  /** Состояние организации и история — читающему отчётность в области организации/сети; чужая — 404. */
  async view(ctx: AccessContext, organizationId: string): Promise<FranchiseRestrictionView> {
    if (!ctx.canAccess(P.FRANCHISE_REPORTS_READ, { organizationId }))
      throw AppException.notFound('Франчайзи не найден');
    const exists = await this.prisma.franchiseProfile.findUnique({
      where: { organizationId },
      select: { organizationId: true },
    });
    if (!exists) throw AppException.notFound('Франчайзи не найден');
    const now = new Date();
    const [state, events, overrides] = await Promise.all([
      this.state(organizationId, now),
      this.prisma.franchiseRestrictionEvent.findMany({
        where: { organizationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
        include: { actor: { select: { fullName: true } } },
      }),
      this.prisma.franchiseRestrictionOverride.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { createdBy: { select: { fullName: true } } },
      }),
    ]);
    return {
      organizationId,
      restricted: state.restricted,
      overdueReports: state.overdue.map((r) => ({
        id: r.id,
        typeName: r.typeName,
        periodStart: isoDate(r.periodStart) as string,
        dueAt: r.dueAt.toISOString(),
      })),
      activeOverride: (() => {
        const active = overrides.find((o) => o.id === state.activeOverride?.id);
        return active ? this.overrideView(active, now) : null;
      })(),
      blocked: ['BRANCH_CREATE', 'PACKAGE_PROCESS_START'],
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind as FranchiseRestrictionView['events'][number]['kind'],
        reportId: e.reportId,
        reason: e.reason,
        actorName: e.actor?.fullName ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  /** Ручное снятие: только «Сеть», причина и срок обязательны; только пока ограничение действует. */
  async grantOverride(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: { reason: string; validUntil: Date },
    client: ClientInfo,
  ): Promise<FranchiseRestrictionOverrideView> {
    assertNetworkScope(ctx, P.FRANCHISE_RESTRICTIONS_MANAGE);
    const profile = await this.prisma.franchiseProfile.findUnique({
      where: { organizationId },
      select: { organizationId: true },
    });
    if (!profile) throw AppException.notFound('Франчайзи не найден');
    const now = new Date();
    if (Number.isNaN(dto.validUntil.getTime()) || dto.validUntil <= now)
      throw AppException.validation([
        { field: 'validUntil', messages: ['Срок действия снятия должен быть в будущем'] },
      ]);
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fr-restriction:${organizationId}`}, 0))`;
      const state = await this.state(organizationId, now, tx);
      if (state.activeOverride) throw AppException.conflict('Ручное снятие уже действует');
      if (!state.restricted) throw AppException.conflict('Ограниченный режим не действует');
      const row = await tx.franchiseRestrictionOverride.create({
        data: {
          organizationId,
          reason: dto.reason,
          validUntil: dto.validUntil,
          createdById: user.id,
        },
        include: { createdBy: { select: { fullName: true } } },
      });
      await tx.franchiseRestrictionEvent.create({
        data: {
          organizationId,
          kind: 'OVERRIDE_GRANTED',
          overrideId: row.id,
          reason: dto.reason,
          actorUserId: user.id,
        },
      });
      await this.syncJournal(tx, organizationId, now, { actorUserId: user.id, reason: dto.reason });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.restriction.override_granted',
          entityType: 'FranchiseRestrictionOverride',
          entityId: row.id,
          organizationId,
          data: { reason: dto.reason, validUntil: dto.validUntil.toISOString() },
          client,
        },
        tx,
      );
      return row;
    });
    return this.overrideView(created, now);
  }

  async revokeOverride(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    overrideId: string,
    reason: string,
    client: ClientInfo,
  ): Promise<FranchiseRestrictionOverrideView> {
    assertNetworkScope(ctx, P.FRANCHISE_RESTRICTIONS_MANAGE);
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fr-restriction:${organizationId}`}, 0))`;
      const res = await tx.franchiseRestrictionOverride.updateMany({
        where: { id: overrideId, organizationId, revokedAt: null },
        data: { revokedAt: now, revokedById: user.id, revokeReason: reason },
      });
      if (res.count === 0) {
        const exists = await tx.franchiseRestrictionOverride.count({
          where: { id: overrideId, organizationId },
        });
        if (!exists) throw AppException.notFound('Снятие не найдено');
        throw AppException.conflict('Снятие уже отозвано');
      }
      await tx.franchiseRestrictionEvent.create({
        data: {
          organizationId,
          kind: 'OVERRIDE_REVOKED',
          overrideId,
          reason,
          actorUserId: user.id,
        },
      });
      await this.syncJournal(tx, organizationId, now, { actorUserId: user.id, reason });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.restriction.override_revoked',
          entityType: 'FranchiseRestrictionOverride',
          entityId: overrideId,
          organizationId,
          data: { reason },
          client,
        },
        tx,
      );
      return tx.franchiseRestrictionOverride.findUniqueOrThrow({
        where: { id: overrideId },
        include: { createdBy: { select: { fullName: true } } },
      });
    });
    return this.overrideView(row, now);
  }
}
