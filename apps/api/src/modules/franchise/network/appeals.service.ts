import { Injectable } from '@nestjs/common';
import {
  APPEAL_STATUS_LABELS,
  PERMISSIONS,
  type AppealMessageView,
  type AppealStatus,
  type AppealView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type FranchiseAppeal } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { usersWithPermissionIn } from '../reporting/reporting-support.js';
import { FranchiseAttachmentsService } from './franchise-attachments.service.js';
import type {
  AppealCreateDto,
  AppealListQueryDto,
  AppealMessageDto,
} from './recommendations.dto.js';
import { hasOwnOrganizationGrant } from './recommendations.service.js';

const P = PERMISSIONS;

/**
 * Обращения франчайзи в головной офис (ТЗ 2.5.12–2.5.13; ADR-076): создаёт франчайзи (своя организация), отвечает
 * и меняет статус ГО (область «Сеть»), переписка и смена статусов — в неизменяемой истории. Набор статусов
 * «Новое / В работе / Дан ответ / Закрыто» ТЗ не задаёт — предложение разработки (Q-FR-32).
 */
@Injectable()
export class AppealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly attachments: FranchiseAttachmentsService,
  ) {}

  owner(a: Pick<FranchiseAppeal, 'id' | 'organizationId'>) {
    return { type: 'APPEAL' as const, id: a.id, organizationId: a.organizationId };
  }

  private view(a: FranchiseAppeal, attachments: AppealView['attachments']): AppealView {
    return {
      id: a.id,
      number: a.number,
      organizationId: a.organizationId,
      subject: a.subject,
      body: a.body,
      status: a.status,
      statusLabel: APPEAL_STATUS_LABELS[a.status],
      createdAt: a.createdAt.toISOString(),
      answeredAt: a.answeredAt?.toISOString() ?? null,
      closedAt: a.closedAt?.toISOString() ?? null,
      attachments,
    };
  }

  async load(ctx: AccessContext, id: string): Promise<FranchiseAppeal> {
    const a = await this.prisma.franchiseAppeal.findUnique({ where: { id } });
    if (!a || !ctx.canAccess(P.FRANCHISE_APPEALS_READ, { organizationId: a.organizationId }))
      throw AppException.notFound('Обращение не найдено');
    return a;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: AppealCreateDto,
    client: ClientInfo,
  ): Promise<AppealView> {
    if (!hasOwnOrganizationGrant(ctx, P.FRANCHISE_APPEALS_CREATE, dto.organizationId))
      throw ctx.has(P.FRANCHISE_APPEALS_CREATE)
        ? AppException.notFound('Организация не найдена')
        : AppException.forbidden();
    if (dto.requestKey) {
      const existing = await this.prisma.franchiseAppeal.findUnique({
        where: { requestKey: dto.requestKey },
      });
      if (existing) {
        if (existing.organizationId !== dto.organizationId)
          throw AppException.conflict('Ключ повтора уже использован');
        return this.view(existing, []);
      }
    }
    try {
      const appeal = await this.prisma.$transaction(async (tx) => {
        const created = await tx.franchiseAppeal.create({
          data: {
            organizationId: dto.organizationId,
            subject: dto.subject,
            body: dto.body,
            requestKey: dto.requestKey ?? null,
            createdById: user.id,
          },
        });
        await tx.franchiseAppealMessage.create({
          data: {
            appealId: created.id,
            side: 'FRANCHISEE',
            kind: 'MESSAGE',
            body: dto.body,
            statusTo: 'NEW',
            actorUserId: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.appeal.created',
            entityType: 'FranchiseAppeal',
            entityId: created.id,
            organizationId: dto.organizationId,
            data: { number: created.number, subject: dto.subject },
            client,
          },
          tx,
        );
        const hq = await usersWithPermissionIn(tx, P.FRANCHISE_APPEALS_ANSWER, { network: true });
        await this.notifications.notifyUsers(
          hq,
          {
            organizationId: dto.organizationId,
            kind: 'FRANCHISE_APPEAL',
            title: `Новое обращение франчайзи ${created.number}`,
            body: dto.subject,
            entityType: 'FranchiseAppeal',
            entityId: created.id,
            link: '/franchise/appeals',
            dedupeKey: `franchise-appeal:${created.id}`,
          },
          tx,
        );
        return created;
      });
      return this.view(appeal, []);
    } catch (e) {
      if (dto.requestKey && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return this.view(
          await this.prisma.franchiseAppeal.findUniqueOrThrow({
            where: { requestKey: dto.requestKey },
          }),
          [],
        );
      throw e;
    }
  }

  async list(ctx: AccessContext, q: AppealListQueryDto): Promise<Paginated<AppealView>> {
    const f = ctx.scopeFilter(P.FRANCHISE_APPEALS_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    if (f.kind === 'scoped' && q.organizationId && !f.organizationIds.includes(q.organizationId))
      return { items: [], meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 } };
    const where: Prisma.FranchiseAppealWhereInput = {
      ...(f.kind === 'scoped' ? { organizationId: { in: f.organizationIds } } : {}),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseAppeal.count({ where }),
      this.prisma.franchiseAppeal.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((a) => this.view(a, [])),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async get(ctx: AccessContext, id: string): Promise<AppealView> {
    const a = await this.load(ctx, id);
    const [messages, attachments] = await Promise.all([
      this.prisma.franchiseAppealMessage.findMany({
        where: { appealId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.attachments.list(this.owner(a)),
    ]);
    const history: AppealMessageView[] = messages.map((m) => ({
      id: m.id,
      side: m.side as AppealMessageView['side'],
      kind: m.kind as AppealMessageView['kind'],
      body: m.body,
      statusTo: m.statusTo,
      actorUserId: m.actorUserId,
      createdAt: m.createdAt.toISOString(),
    }));
    return { ...this.view(a, attachments), messages: history };
  }

  /** Сообщение: франчайзи (своя организация) либо ГО (область «Сеть»; может менять статус). */
  async addMessage(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: AppealMessageDto,
    client: ClientInfo,
  ): Promise<AppealView> {
    const a = await this.load(ctx, id);
    const isHq =
      ctx.has(P.FRANCHISE_APPEALS_ANSWER) &&
      ctx.scopeFilter(P.FRANCHISE_APPEALS_ANSWER).kind === 'all';
    const isOwner = hasOwnOrganizationGrant(ctx, P.FRANCHISE_APPEALS_CREATE, a.organizationId);
    if (!isHq && !isOwner) throw AppException.forbidden();
    if (!dto.body && !dto.status) throw AppException.badRequest('Укажите текст или новый статус');
    if (dto.status && !isHq)
      throw AppException.forbidden('Менять статус обращения может только головной офис');
    if (dto.status === 'NEW')
      throw AppException.badRequest('Статус «Новое» устанавливается при создании');
    const side = isHq ? 'HQ' : 'FRANCHISEE';

    await this.prisma.$transaction(async (tx) => {
      const [cur] = await tx.$queryRaw<{ status: AppealStatus }[]>`
        SELECT status::text AS status FROM franchise_appeals WHERE id = ${id}::uuid FOR UPDATE`;
      if (!cur) throw AppException.notFound('Обращение не найдено');
      if (cur.status === 'CLOSED') throw AppException.conflict('Обращение закрыто');
      let next: AppealStatus | undefined = dto.status;
      // Ответ франчайзи на «Дан ответ» возвращает обращение в работу (Q-FR-32).
      if (!isHq && cur.status === 'ANSWERED') next = 'IN_PROGRESS';
      // Первый ответ ГО без явного статуса переводит «Новое» в «В работе».
      if (isHq && !next && cur.status === 'NEW') next = 'IN_PROGRESS';
      const data: Prisma.FranchiseAppealUpdateInput = {};
      if (next && next !== cur.status) {
        data.status = next;
        if (next === 'ANSWERED') data.answeredAt = new Date();
        if (next === 'CLOSED') data.closedAt = new Date();
      }
      if (dto.body)
        await tx.franchiseAppealMessage.create({
          data: { appealId: id, side, kind: 'MESSAGE', body: dto.body, actorUserId: user.id },
        });
      if (next && next !== cur.status) {
        await tx.franchiseAppeal.update({ where: { id }, data });
        await tx.franchiseAppealMessage.create({
          data: { appealId: id, side, kind: 'STATUS', statusTo: next, actorUserId: user.id },
        });
      } else if (dto.body) {
        await tx.franchiseAppeal.update({ where: { id }, data: { updatedAt: new Date() } });
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.appeal.message',
          entityType: 'FranchiseAppeal',
          entityId: id,
          organizationId: a.organizationId,
          data: { number: a.number, side, statusTo: next ?? null, hasBody: !!dto.body },
          client,
        },
        tx,
      );
      const recipients = isHq
        ? await usersWithPermissionIn(tx, P.FRANCHISE_APPEALS_CREATE, {
            organizationId: a.organizationId,
          })
        : await usersWithPermissionIn(tx, P.FRANCHISE_APPEALS_ANSWER, { network: true });
      await this.notifications.notifyUsers(
        recipients,
        {
          organizationId: a.organizationId,
          kind: 'FRANCHISE_APPEAL_UPDATE',
          title: `Обращение ${a.number}: ${isHq ? 'ответ головного офиса' : 'новое сообщение франчайзи'}`,
          body: a.subject,
          entityType: 'FranchiseAppeal',
          entityId: id,
          link: '/franchise/appeals',
          dedupeKey: `franchise-appeal-update:${id}:${Date.now()}`,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  /** Сторона, которая может прикладывать файлы к обращению. */
  async assertCanAttach(ctx: AccessContext, id: string): Promise<FranchiseAppeal> {
    const a = await this.load(ctx, id);
    const isHq =
      ctx.has(P.FRANCHISE_APPEALS_ANSWER) &&
      ctx.scopeFilter(P.FRANCHISE_APPEALS_ANSWER).kind === 'all';
    if (!isHq && !hasOwnOrganizationGrant(ctx, P.FRANCHISE_APPEALS_CREATE, a.organizationId))
      throw AppException.forbidden();
    if (a.status === 'CLOSED') throw AppException.conflict('Обращение закрыто');
    return a;
  }
}
