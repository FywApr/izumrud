import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  RECOMMENDATION_STATUS_LABELS,
  type Paginated,
  type RecommendationEventView,
  type RecommendationStatus,
  type RecommendationView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type FranchiseRecommendation } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { assertNetworkScope } from '../franchise-scope.js';
import { usersWithPermissionIn } from '../reporting/reporting-support.js';
import { FranchiseAttachmentsService } from './franchise-attachments.service.js';
import type {
  RecommendationCreateDto,
  RecommendationListQueryDto,
  RecommendationRespondDto,
} from './recommendations.dto.js';

const P = PERMISSIONS;

/** Грант именно на свою организацию (область «Сеть» отвечать за франчайзи не может — ТЗ 2.5.12). */
export function hasOwnOrganizationGrant(
  ctx: AccessContext,
  permission: (typeof P)[keyof typeof P],
  organizationId: string,
): boolean {
  const f = ctx.scopeFilter(permission);
  return f.kind === 'scoped' && f.organizationIds.includes(organizationId);
}

/**
 * Рекомендации ГО франчайзи и ответы (ТЗ 2.5.12; ADR-076). ГО создаёт и отзывает (область «Сеть»); франчайзи
 * отвечает «Принято / Отклонено / Принято с корректировками» с комментарием (изменить ответ можно — каждая
 * версия остаётся в неизменяемой истории). Чужая организация — 404.
 */
@Injectable()
export class RecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly attachments: FranchiseAttachmentsService,
  ) {}

  private view(
    r: FranchiseRecommendation,
    attachments: RecommendationView['attachments'],
  ): RecommendationView {
    return {
      id: r.id,
      number: r.number,
      organizationId: r.organizationId,
      title: r.title,
      body: r.body,
      status: r.status,
      statusLabel: RECOMMENDATION_STATUS_LABELS[r.status],
      dueAt: r.dueAt?.toISOString() ?? null,
      respondedAt: r.respondedAt?.toISOString() ?? null,
      withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      attachments,
    };
  }

  /** Загрузка с проверкой чтения; чужая — 404. */
  async load(ctx: AccessContext, id: string): Promise<FranchiseRecommendation> {
    const r = await this.prisma.franchiseRecommendation.findUnique({ where: { id } });
    if (
      !r ||
      !ctx.canAccess(P.FRANCHISE_RECOMMENDATIONS_READ, { organizationId: r.organizationId })
    )
      throw AppException.notFound('Рекомендация не найдена');
    return r;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: RecommendationCreateDto,
    client: ClientInfo,
  ): Promise<RecommendationView> {
    if (!ctx.has(P.FRANCHISE_RECOMMENDATIONS_MANAGE)) throw AppException.forbidden();
    assertNetworkScope(ctx, P.FRANCHISE_RECOMMENDATIONS_MANAGE);
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
      select: { type: true },
    });
    if (!org || org.type !== 'FRANCHISE') throw AppException.notFound('Франчайзи не найден');
    if (dto.requestKey) {
      const existing = await this.prisma.franchiseRecommendation.findUnique({
        where: { requestKey: dto.requestKey },
      });
      if (existing) {
        if (existing.organizationId !== dto.organizationId)
          throw AppException.conflict('Ключ повтора уже использован для другой организации');
        return this.view(existing, await this.attachments.list(this.owner(existing)));
      }
    }
    try {
      const rec = await this.prisma.$transaction(async (tx) => {
        const created = await tx.franchiseRecommendation.create({
          data: {
            organizationId: dto.organizationId,
            title: dto.title,
            body: dto.body,
            dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
            requestKey: dto.requestKey ?? null,
            createdById: user.id,
          },
        });
        await tx.franchiseRecommendationEvent.create({
          data: { recommendationId: created.id, kind: 'CREATED', actorUserId: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.recommendation.created',
            entityType: 'FranchiseRecommendation',
            entityId: created.id,
            organizationId: dto.organizationId,
            data: { number: created.number, title: dto.title },
            client,
          },
          tx,
        );
        const recipients = await usersWithPermissionIn(tx, P.FRANCHISE_RECOMMENDATIONS_RESPOND, {
          organizationId: dto.organizationId,
        });
        await this.notifications.notifyUsers(
          recipients,
          {
            organizationId: dto.organizationId,
            kind: 'FRANCHISE_RECOMMENDATION',
            title: 'Новая рекомендация головного офиса',
            body: dto.title,
            entityType: 'FranchiseRecommendation',
            entityId: created.id,
            link: '/franchise/recommendations',
            dedupeKey: `franchise-recommendation:${created.id}`,
          },
          tx,
        );
        return created;
      });
      return this.view(rec, []);
    } catch (e) {
      // Гонка одинаковых requestKey: второй запрос получает уже созданную запись.
      if (
        dto.requestKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const existing = await this.prisma.franchiseRecommendation.findUniqueOrThrow({
          where: { requestKey: dto.requestKey },
        });
        return this.view(existing, []);
      }
      throw e;
    }
  }

  owner(r: Pick<FranchiseRecommendation, 'id' | 'organizationId'>) {
    return { type: 'RECOMMENDATION' as const, id: r.id, organizationId: r.organizationId };
  }

  async list(
    ctx: AccessContext,
    q: RecommendationListQueryDto,
  ): Promise<Paginated<RecommendationView>> {
    const f = ctx.scopeFilter(P.FRANCHISE_RECOMMENDATIONS_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    const where: Prisma.FranchiseRecommendationWhereInput = {
      ...(f.kind === 'scoped' ? { organizationId: { in: f.organizationIds } } : {}),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.status ? { status: q.status as RecommendationStatus } : {}),
    };
    if (f.kind === 'scoped' && q.organizationId && !f.organizationIds.includes(q.organizationId))
      return { items: [], meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 } };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseRecommendation.count({ where }),
      this.prisma.franchiseRecommendation.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r, [])),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async get(ctx: AccessContext, id: string): Promise<RecommendationView> {
    const r = await this.load(ctx, id);
    const [events, attachments] = await Promise.all([
      this.prisma.franchiseRecommendationEvent.findMany({
        where: { recommendationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.attachments.list(this.owner(r)),
    ]);
    const history: RecommendationEventView[] = events.map((e) => ({
      id: e.id,
      kind: e.kind as RecommendationEventView['kind'],
      status: e.status,
      comment: e.comment,
      actorUserId: e.actorUserId,
      createdAt: e.createdAt.toISOString(),
    }));
    return { ...this.view(r, attachments), history };
  }

  async respond(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RecommendationRespondDto,
    client: ClientInfo,
  ): Promise<RecommendationView> {
    const r = await this.load(ctx, id);
    if (!hasOwnOrganizationGrant(ctx, P.FRANCHISE_RECOMMENDATIONS_RESPOND, r.organizationId))
      throw ctx.has(P.FRANCHISE_RECOMMENDATIONS_RESPOND)
        ? AppException.notFound('Рекомендация не найдена')
        : AppException.forbidden();
    const updated = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ withdrawn_at: Date | null }[]>`
        SELECT withdrawn_at FROM franchise_recommendations WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked?.withdrawn_at) throw AppException.conflict('Рекомендация отозвана');
      const row = await tx.franchiseRecommendation.update({
        where: { id },
        data: { status: dto.status, respondedAt: new Date() },
      });
      await tx.franchiseRecommendationEvent.create({
        data: {
          recommendationId: id,
          kind: 'RESPONDED',
          status: dto.status,
          comment: dto.comment ?? null,
          actorUserId: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.recommendation.responded',
          entityType: 'FranchiseRecommendation',
          entityId: id,
          organizationId: r.organizationId,
          data: { number: r.number, status: dto.status, fromStatus: r.status },
          client,
        },
        tx,
      );
      const hq = await usersWithPermissionIn(tx, P.FRANCHISE_RECOMMENDATIONS_MANAGE, {
        network: true,
      });
      await this.notifications.notifyUsers(
        hq,
        {
          organizationId: r.organizationId,
          kind: 'FRANCHISE_RECOMMENDATION_RESPONSE',
          title: `Ответ на рекомендацию ${r.number}: ${RECOMMENDATION_STATUS_LABELS[dto.status]}`,
          body: r.title,
          entityType: 'FranchiseRecommendation',
          entityId: id,
          link: '/franchise/recommendations',
          dedupeKey: `franchise-recommendation-response:${id}:${Date.now()}`,
        },
        tx,
      );
      return row;
    });
    return this.view(updated, await this.attachments.list(this.owner(updated)));
  }

  async withdraw(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    comment: string | undefined,
    client: ClientInfo,
  ): Promise<RecommendationView> {
    if (!ctx.has(P.FRANCHISE_RECOMMENDATIONS_MANAGE)) throw AppException.forbidden();
    assertNetworkScope(ctx, P.FRANCHISE_RECOMMENDATIONS_MANAGE);
    const r = await this.load(ctx, id);
    if (r.withdrawnAt) return this.view(r, await this.attachments.list(this.owner(r)));
    const row = await this.prisma.$transaction(async (tx) => {
      const n = await tx.franchiseRecommendation.updateMany({
        where: { id, withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      });
      if (n.count === 1) {
        await tx.franchiseRecommendationEvent.create({
          data: {
            recommendationId: id,
            kind: 'WITHDRAWN',
            comment: comment ?? null,
            actorUserId: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.recommendation.withdrawn',
            entityType: 'FranchiseRecommendation',
            entityId: id,
            organizationId: r.organizationId,
            data: { number: r.number },
            client,
          },
          tx,
        );
      }
      return tx.franchiseRecommendation.findUniqueOrThrow({ where: { id } });
    });
    return this.view(row, await this.attachments.list(this.owner(row)));
  }
}
