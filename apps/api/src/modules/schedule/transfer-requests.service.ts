import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type TransferRequestView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { LESSON_LIST_INCLUDE, owned, withMarkCounts } from './lesson-view.js';
import { LessonsService, TRANSFER_INCLUDE, toTransferView } from './lessons.service.js';
import { lessonOverlapError } from './occupancy.service.js';
import { ScheduleAccess } from './schedule-access.js';
import { usersWithPermission } from './schedule-support.js';
import { clock, toMinute } from './schedule-time.js';
import type { RescheduleDto, TransferDecisionDto, TransferListQueryDto } from './schedule.dto.js';

/**
 * Заявки тренера на разовый перенос занятия (ТЗ 2.1.23, 2.3.4). Тренер не меняет календарь сам:
 * заявка → решение методиста. Одобрение применяет перенос в той же транзакции (проверка
 * конфликтов, связь с исходным занятием, история); повторная обработка невозможна — заявка
 * переводится из PENDING условным обновлением.
 */
@Injectable()
export class TransferRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly lessons: LessonsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async halls(ids: string[]) {
    const rows = await this.prisma.hall.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((h) => [h.id, h.name]));
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    lessonId: string,
    dto: RescheduleDto,
    client: ClientInfo,
  ): Promise<TransferRequestView> {
    const row = await this.lessons.loadReadable(ctx, lessonId);
    const scope = ScheduleAccess.scope(owned(row));
    if (
      !ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST, scope) ||
      !ScheduleAccess.isOwn(ctx, owned(row))
    )
      throw AppException.forbidden('Заявку на перенос подаёт тренер своего занятия');
    if (row.status !== 'SCHEDULED' || row.startsAt <= new Date())
      throw AppException.conflict('Перенос возможен только для будущего запланированного занятия');
    const start = toMinute(dto.startTime);
    const end = toMinute(dto.endTime);
    if (end <= start) throw AppException.badRequest('Время окончания должно быть позже начала');
    if (dto.hallId) {
      const hall = await this.prisma.hall.findFirst({
        where: { id: dto.hallId, branchId: row.branchId, status: 'ACTIVE' },
      });
      if (!hall) throw AppException.badRequest('Зал не относится к филиалу занятия');
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.lessonTransferRequest.findFirst({
        where: { lessonId, status: 'PENDING' },
      });
      if (pending) throw AppException.conflict('По занятию уже есть заявка на рассмотрении');
      const req = await tx.lessonTransferRequest.create({
        data: {
          organizationId: row.organizationId,
          branchId: row.branchId,
          lessonId,
          proposedDate: parseDateOnly(dto.date),
          proposedStartMinute: start,
          proposedEndMinute: end,
          proposedHallId: dto.hallId ?? null,
          reason: dto.reason,
          requestedById: user.id,
        },
      });
      await tx.lessonEvent.create({
        data: {
          lessonId,
          action: 'transfer_requested',
          reason: dto.reason,
          actorId: user.id,
          data: { requestId: req.id, date: dto.date, start: dto.startTime, end: dto.endTime },
        },
      });
      const approvers = await usersWithPermission(tx, PERMISSIONS.SCHEDULE_TRANSFER_APPROVE, {
        id: row.branchId,
        organizationId: row.organizationId,
      });
      await this.notifications.notifyUsers(
        approvers.filter((u) => u !== user.id),
        {
          organizationId: row.organizationId,
          kind: 'schedule.transfer_requested',
          title: 'Заявка на перенос занятия',
          body: `${dateOnly(row.date)} ${clock(row.startMinute)} → ${dto.date} ${dto.startTime}: ${dto.reason}`,
          entityType: 'LessonTransferRequest',
          entityId: req.id,
          link: `/schedule?lesson=${lessonId}`,
          dedupeKey: `transfer:${req.id}:requested`,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'schedule.transfer_requested',
          entityType: 'LessonTransferRequest',
          entityId: req.id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { lessonId, date: dto.date, start: dto.startTime },
          client,
        },
        tx,
      );
      return req.id;
    });
    return this.get(ctx, id);
  }

  async get(ctx: AccessContext, id: string): Promise<TransferRequestView> {
    const row = await this.prisma.lessonTransferRequest.findUnique({
      where: { id },
      include: TRANSFER_INCLUDE,
    });
    if (!row) throw AppException.notFound('Заявка не найдена');
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    const approve = ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE, scope);
    if (
      !approve &&
      row.requestedById !== ctx.userId &&
      !ctx.canAccess(PERMISSIONS.SCHEDULE_READ, scope)
    )
      throw AppException.notFound('Заявка не найдена');
    return toTransferView(
      row,
      await this.halls(row.proposedHallId ? [row.proposedHallId] : []),
      approve,
    );
  }

  async list(ctx: AccessContext, q: TransferListQueryDto): Promise<TransferRequestView[]> {
    const approveScope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.SCHEDULE_TRANSFER_APPROVE);
    const readScope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.SCHEDULE_READ);
    const or: object[] = [{ requestedById: ctx.userId }];
    if (!q.mine) {
      if (approveScope) or.push({ branch: approveScope });
      if (readScope) or.push({ branch: readScope });
    }
    const rows = await this.prisma.lessonTransferRequest.findMany({
      where: {
        AND: [
          { OR: or },
          q.status ? { status: q.status } : {},
          q.branchId ? { branchId: q.branchId } : {},
        ],
      },
      include: TRANSFER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const halls = await this.halls(rows.map((r) => r.proposedHallId).filter(Boolean) as string[]);
    return rows.map((r) =>
      toTransferView(
        r,
        halls,
        ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE, {
          organizationId: r.organizationId,
          branchId: r.branchId,
        }),
      ),
    );
  }

  private async loadForDecision(ctx: AccessContext, id: string) {
    const req = await this.prisma.lessonTransferRequest.findUnique({ where: { id } });
    if (!req) throw AppException.notFound('Заявка не найдена');
    if (
      !ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE, {
        organizationId: req.organizationId,
        branchId: req.branchId,
      })
    )
      throw AppException.forbidden('Решение по заявке принимает методист');
    if (req.status !== 'PENDING') throw AppException.conflict('Заявка уже обработана');
    return req;
  }

  async approve(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TransferDecisionDto,
    client: ClientInfo,
  ): Promise<TransferRequestView> {
    const req = await this.loadForDecision(ctx, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        // Защита от двойной обработки: заявка переводится только из PENDING.
        const claimed = await tx.lessonTransferRequest.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status: 'APPROVED',
            decidedById: user.id,
            decidedAt: new Date(),
            decisionComment: dto.comment ?? null,
          },
        });
        if (claimed.count === 0) throw AppException.conflict('Заявка уже обработана');
        const found = await tx.lesson.findUniqueOrThrow({
          where: { id: req.lessonId },
          include: LESSON_LIST_INCLUDE,
        });
        const [lessonRow] = await withMarkCounts(tx, [found]);
        const lesson = lessonRow!;
        const newLessonId = await this.lessons.applyMove(
          tx,
          lesson,
          {
            date: dateOnly(req.proposedDate),
            startTime: clock(req.proposedStartMinute),
            endTime: clock(req.proposedEndMinute),
            hallId: req.proposedHallId,
            reason: req.reason,
          },
          user.id,
          { requestId: id },
        );
        await tx.lessonTransferRequest.update({
          where: { id },
          data: { resultLessonId: newLessonId },
        });
        if (req.requestedById)
          await this.notifications.notifyUsers(
            [req.requestedById],
            {
              organizationId: req.organizationId,
              kind: 'schedule.transfer_approved',
              title: 'Перенос занятия одобрен',
              body: `${dateOnly(req.proposedDate)} ${clock(req.proposedStartMinute)}`,
              entityType: 'LessonTransferRequest',
              entityId: id,
              link: `/schedule?lesson=${newLessonId}`,
              dedupeKey: `transfer:${id}:approved`,
            },
            tx,
          );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'schedule.transfer_approved',
            entityType: 'LessonTransferRequest',
            entityId: id,
            organizationId: req.organizationId,
            branchId: req.branchId,
            data: { lessonId: req.lessonId, newLessonId },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
    return this.get(ctx, id);
  }

  async reject(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TransferDecisionDto,
    client: ClientInfo,
  ): Promise<TransferRequestView> {
    const req = await this.loadForDecision(ctx, id);
    if (!dto.comment?.trim()) throw AppException.badRequest('Укажите причину отказа');
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.lessonTransferRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          decidedById: user.id,
          decidedAt: new Date(),
          decisionComment: dto.comment ?? null,
        },
      });
      if (claimed.count === 0) throw AppException.conflict('Заявка уже обработана');
      // Исходное расписание не меняется.
      await tx.lessonEvent.create({
        data: {
          lessonId: req.lessonId,
          action: 'transfer_rejected',
          reason: dto.comment ?? null,
          actorId: user.id,
          data: { requestId: id },
        },
      });
      if (req.requestedById)
        await this.notifications.notifyUsers(
          [req.requestedById],
          {
            organizationId: req.organizationId,
            kind: 'schedule.transfer_rejected',
            title: 'Перенос занятия отклонён',
            body: dto.comment ?? '',
            entityType: 'LessonTransferRequest',
            entityId: id,
            link: `/schedule?lesson=${req.lessonId}`,
            dedupeKey: `transfer:${id}:rejected`,
          },
          tx,
        );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'schedule.transfer_rejected',
          entityType: 'LessonTransferRequest',
          entityId: id,
          organizationId: req.organizationId,
          branchId: req.branchId,
          data: { lessonId: req.lessonId, comment: dto.comment ?? null },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async cancel(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const req = await this.prisma.lessonTransferRequest.findUnique({ where: { id } });
    if (!req || req.requestedById !== user.id) throw AppException.notFound('Заявка не найдена');
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.lessonTransferRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (claimed.count === 0) throw AppException.conflict('Заявка уже обработана');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'schedule.transfer_cancelled',
          entityType: 'LessonTransferRequest',
          entityId: id,
          organizationId: req.organizationId,
          branchId: req.branchId,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }
}
