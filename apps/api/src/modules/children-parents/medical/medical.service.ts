import { Injectable, Logger } from '@nestjs/common';
import {
  MEDICAL_REMINDER_DAYS,
  PERMISSIONS,
  type ChildMedicalSummary,
  type ParentNotificationEventView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { ChildrenAccessPolicy } from '../shared/access.policy.js';
import { computeMedicalStatus, validClearanceWhere } from '../shared/medical.js';
import { dateOnly, fullName, parseDateOnly, todayIso } from '../shared/normalize.js';
import { isRealDate } from '../shared/validation.js';
import type { LiftSuspensionDto, SuspendDto } from './medical.dto.js';

export interface SuspensionView {
  id: string;
  startsOn: string;
  endsOn: string | null;
  /** Причина — только при праве на медицинские сведения. */
  reason: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: { id: string; fullName: string } | null;
}

export interface MedicalStatusView {
  summary: ChildMedicalSummary;
  suspensions: SuspensionView[];
  parentNotifications: ParentNotificationEventView[];
  /** Посещение и начисления не блокируются (пометка заказчика к ТЗ 2.1.28). */
  blocking: false;
  abilities: { manage: boolean; readDetails: boolean };
}

function addDays(date: string, days: number) {
  const d = parseDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return dateOnly(d);
}

/**
 * Медицинский допуск (ТЗ 2.1.28): статус, временное отстранение, уведомления о сроках.
 * Статус — предупреждение для ответственных сотрудников: ребёнок остаётся в расписании,
 * посещение и начисления не блокируются, прошлые посещения не меняются.
 */
@Injectable()
export class MedicalService {
  private readonly logger = new Logger(MedicalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Статус и срок доступны с children.read (в т.ч. тренеру) — без файлов и диагнозов. */
  async status(ctx: AccessContext, childId: string): Promise<MedicalStatusView> {
    const scope = await this.policy.assertChild(ctx, childId);
    const readDetails =
      this.policy.canAccessChild(ctx, PERMISSIONS.DOCUMENTS_MEDICAL_READ, scope) ||
      this.policy.canAccessChild(ctx, PERMISSIONS.MEDICAL_MANAGE, scope);
    const [docs, suspensions] = await Promise.all([
      this.prisma.childDocument.findMany({
        where: { childId, documentType: 'MEDICAL_CERTIFICATE', status: 'ACTIVE' },
        select: { validFrom: true, expiresAt: true, verificationStatus: true },
      }),
      this.prisma.childMedicalSuspension.findMany({
        where: { childId },
        orderBy: { startsOn: 'desc' },
        include: {
          createdBy: { select: { id: true, fullName: true } },
          liftedBy: { select: { id: true, fullName: true } },
        },
      }),
    ]);
    return {
      summary: computeMedicalStatus(docs, suspensions, todayIso()),
      suspensions: suspensions.map((s) => ({
        id: s.id,
        startsOn: dateOnly(s.startsOn),
        endsOn: s.endsOn ? dateOnly(s.endsOn) : null,
        reason: readDetails ? s.reason : null,
        createdBy: s.createdBy,
        createdAt: s.createdAt.toISOString(),
        liftedAt: s.liftedAt?.toISOString() ?? null,
        liftedBy: s.liftedBy,
      })),
      parentNotifications: readDetails
        ? await this.notifications.parentEventsForChild(childId)
        : [],
      blocking: false,
      abilities: {
        manage: this.policy.canAccessChild(ctx, PERMISSIONS.MEDICAL_MANAGE, scope),
        readDetails,
      },
    };
  }

  async suspend(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: SuspendDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.MEDICAL_MANAGE);
    if (!isRealDate(dto.startsOn) || (dto.endsOn && !isRealDate(dto.endsOn)))
      throw AppException.badRequest('Некорректная дата');
    if (dto.endsOn && dto.endsOn < dto.startsOn)
      throw AppException.badRequest('Окончание отстранения раньше начала');
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.childMedicalSuspension.create({
        data: {
          childId,
          startsOn: parseDateOnly(dto.startsOn),
          endsOn: dto.endsOn ? parseDateOnly(dto.endsOn) : null,
          reason: dto.reason.trim(),
          createdById: user.id,
        },
      });
      // Причина может содержать медицинские сведения — в аудит не пишется.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.medical_suspended',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: { suspensionId: row.id, startsOn: dto.startsOn, endsOn: dto.endsOn ?? null },
          client,
        },
        tx,
      );
    });
    return this.status(ctx, childId);
  }

  async lift(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    suspensionId: string,
    dto: LiftSuspensionDto,
    client: ClientInfo,
  ) {
    const scope = await this.policy.assertChild(ctx, childId, PERMISSIONS.MEDICAL_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.childMedicalSuspension.updateMany({
        where: { id: suspensionId, childId, liftedAt: null },
        data: { liftedAt: new Date(), liftedById: user.id, liftReason: dto.reason.trim() },
      });
      if (updated.count !== 1) throw AppException.notFound('Действующее отстранение не найдено');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.medical_suspension_lifted',
          entityType: 'Child',
          entityId: childId,
          organizationId: scope.organizationId,
          branchId: scope.branchIds[0] ?? null,
          data: { suspensionId },
          client,
        },
        tx,
      );
    });
    return this.status(ctx, childId);
  }

  /**
   * Получатели-сотрудники: ответственные администраторы ребёнка (п. 2.4.2); если не назначены —
   * сотрудники с medical.manage, назначенные на филиал ребёнка.
   */
  async staffRecipients(childId: string, branchIds: string[]): Promise<string[]> {
    const responsible = await this.prisma.childResponsibleAdmin.findMany({
      where: { childId, validTo: null },
      select: { userId: true },
    });
    if (responsible.length) return responsible.map((r) => r.userId);
    const now = new Date();
    const assignments = await this.prisma.accessAssignment.findMany({
      where: {
        scopeType: 'BRANCH',
        branchId: { in: branchIds },
        validFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
        user: { status: 'ACTIVE' },
        role: { permissions: { some: { permission: { code: PERMISSIONS.MEDICAL_MANAGE } } } },
      },
      select: { userId: true },
    });
    return assignments.map((a) => a.userId);
  }

  /**
   * Ежедневная проверка (ТЗ 2.1.28): уведомления за 14 и за 3 календарных дня до окончания
   * действующего допуска — администратору (в системе) и родителю (событие для внешнего канала).
   * Идемпотентна: ключ «документ + порог + получатель». Пропущенный день не теряется: порог
   * определяется по оставшимся дням (≤ 14 → первое, ≤ 3 → второе уведомление).
   */
  async runReminders(today = todayIso()) {
    const horizon = addDays(today, Math.max(...MEDICAL_REMINDER_DAYS));
    const docs = await this.prisma.childDocument.findMany({
      where: {
        ...validClearanceWhere(today),
        expiresAt: { gte: parseDateOnly(today), lte: parseDateOnly(horizon) },
        child: { status: { not: 'ARCHIVED' } },
      },
      select: {
        id: true,
        expiresAt: true,
        child: {
          select: {
            id: true,
            organizationId: true,
            lastName: true,
            firstName: true,
            middleName: true,
            branches: { select: { branchId: true } },
            parents: { select: { parentId: true } },
            documents: {
              where: validClearanceWhere(today),
              select: { id: true, expiresAt: true },
            },
          },
        },
      },
    });
    let created = 0;
    for (const doc of docs) {
      const expires = dateOnly(doc.expiresAt as Date);
      // Уведомляем только о допуске, который действительно заканчивается: если есть новый
      // документ, действующий дольше, напоминание не нужно.
      const extended = doc.child.documents.some(
        (other) =>
          other.id !== doc.id && (other.expiresAt === null || dateOnly(other.expiresAt) > expires),
      );
      if (extended) continue;
      const daysLeft = Math.round(
        (parseDateOnly(expires).getTime() - parseDateOnly(today).getTime()) / 86_400_000,
      );
      const threshold = [...MEDICAL_REMINDER_DAYS].sort((a, b) => a - b).find((t) => daysLeft <= t);
      if (threshold === undefined) continue;
      const childName = fullName(doc.child);
      const input = {
        organizationId: doc.child.organizationId,
        kind: `medical.expiring.${threshold}`,
        title: `Медицинский допуск истекает ${expires.split('-').reverse().join('.')}`,
        body: `${childName}: до окончания допуска ${daysLeft} дн. Ребёнок может посещать занятия; требуется новый документ.`,
        entityType: 'ChildDocument',
        entityId: doc.id,
        childId: doc.child.id,
        link: `/children/${doc.child.id}?tab=documents`,
        dedupeKey: `medical:${doc.id}:${threshold}`,
      };
      const staff = await this.staffRecipients(
        doc.child.id,
        doc.child.branches.map((b) => b.branchId),
      );
      created += await this.notifications.notifyUsers(staff, input);
      created += await this.notifications.notifyParents(
        doc.child.parents.map((p) => p.parentId),
        {
          ...input,
          body: `${childName}: медицинский допуск заканчивается ${expires.split('-').reverse().join('.')}. Пожалуйста, предоставьте новую справку.`,
        },
      );
    }
    if (created) this.logger.log(`Медицинские напоминания: создано ${created}`);
    return { checked: docs.length, created };
  }
}
