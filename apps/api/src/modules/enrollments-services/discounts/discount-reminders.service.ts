import { Injectable, Logger } from '@nestjs/common';
import { PERMISSIONS, type DiscountBasisType } from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { dateOnly, fullName, todayIso } from '../../children-parents/shared/normalize.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import {
  BASIS_EXPIRY_REMINDER_DAYS,
  availability,
  daysBetween,
  effectiveUntil,
  pickCertificate,
  type BasisFacts,
} from './discount-bases.rules.js';

const ru = (iso: string) => iso.split('-').reverse().join('.');

/** Разрешение, по которому определяются администраторы филиала: оформление абонемента (подстановка скидки). */
export const BASIS_REMINDER_ADMIN_PERMISSION = PERMISSIONS.SERVICES_ENROLL;

/**
 * С4 (Доработки 17.12.2026; Q-FB17-23): за 30 дней до окончания основания/удостоверения — уведомление учётнику (по
 * закреплению «учёт ↔ тренер» тренеров действующих услуг ребёнка) и администраторам филиала (ответственный
 * администратор ребёнка и сотрудники с `services.enroll` на филиале ребёнка). Идемпотентно: ключ «основание +
 * срок + получатель», повторный запуск в тот же день и в следующие дни дублей не создаёт; продление срока — новое
 * напоминание. После окончания основание не предлагается (правила availability).
 */
@Injectable()
export class DiscountRemindersService {
  private readonly logger = new Logger(DiscountRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async run(today = todayIso()): Promise<{ checked: number; notified: number }> {
    const rows = await this.prisma.childDiscountBasis.findMany({
      where: { child: { services: { some: { status: 'ACTIVE' } } } },
      orderBy: [{ rootId: 'asc' }, { version: 'desc' }],
      distinct: ['rootId'],
      include: {
        child: {
          select: {
            id: true,
            organizationId: true,
            lastName: true,
            firstName: true,
            middleName: true,
            documents: {
              where: { documentType: 'LARGE_FAMILY_CERTIFICATE', status: 'ACTIVE' },
              select: { id: true, expiresAt: true },
            },
            services: {
              where: { status: 'ACTIVE' },
              select: {
                branchId: true,
                coachId: true,
                group: { select: { coachId: true } },
              },
            },
          },
        },
      },
    });
    let checked = 0;
    let notified = 0;
    for (const basis of rows) {
      if (basis.archivedAt) continue;
      const facts: BasisFacts = {
        type: basis.discountType as DiscountBasisType,
        percent: basis.percent?.toFixed(2) ?? null,
        validFrom: dateOnly(basis.validFrom),
        validUntil: basis.validUntil ? dateOnly(basis.validUntil) : null,
        reason: basis.reason,
        archived: false,
      };
      const doc = pickCertificate(
        basis.child.documents.map((d) => ({
          id: d.id,
          expiresAt: d.expiresAt ? dateOnly(d.expiresAt) : null,
          active: true,
        })),
      );
      // Уже недействующее основание не напоминаем (после окончания скидка не предлагается).
      if (!availability(facts, doc, today).ok) continue;
      const until = effectiveUntil(facts, doc);
      if (until === null) continue;
      const left = daysBetween(today, until);
      if (left < 0 || left > BASIS_EXPIRY_REMINDER_DAYS) continue;
      checked++;
      try {
        const branchIds = [...new Set(basis.child.services.map((s) => s.branchId))];
        const coachIds = [
          ...new Set(
            basis.child.services
              .map((s) => s.coachId ?? s.group?.coachId)
              .filter((v): v is string => !!v),
          ),
        ];
        const recipients = await this.recipients(basis.child.id, branchIds, coachIds);
        notified += await this.notifications.notifyUsers(recipients, {
          organizationId: basis.child.organizationId,
          kind: 'discount.basis_expiring',
          // Нейтральный текст: категория скидки (особая категория семьи) в уведомлении не раскрывается.
          title: `Истекает срок документа-основания скидки: ${ru(until)}`,
          body: `${fullName(basis.child)}: до окончания срока ${left} дн. Скидка перестанет предлагаться при оформлении; запросите у родителя новый документ.`,
          entityType: 'ChildDiscountBasis',
          entityId: basis.rootId,
          childId: basis.child.id,
          link: `/children/${basis.child.id}?tab=documents`,
          dedupeKey: `discount-basis:${basis.rootId}:${until}`,
        });
      } catch (error) {
        this.logger.warn(
          { rootId: basis.rootId, err: error instanceof Error ? error.message : error },
          'Напоминание о сроке основания скидки не сформировано',
        );
      }
    }
    if (notified) this.logger.log(`Напоминания о сроке основания скидки: создано ${notified}`);
    return { checked, notified };
  }

  /** Учётники по закреплению за тренерами + администраторы филиала ребёнка. */
  private async recipients(childId: string, branchIds: string[], coachIds: string[]) {
    const now = new Date();
    const [accountants, responsible, branchAdmins] = await Promise.all([
      coachIds.length
        ? this.prisma.accountingCoachAssignment.findMany({
            where: { coachId: { in: coachIds }, validTo: null, user: { status: 'ACTIVE' } },
            select: { userId: true },
          })
        : [],
      this.prisma.childResponsibleAdmin.findMany({
        where: { childId, validTo: null, user: { status: 'ACTIVE' } },
        select: { userId: true },
      }),
      this.prisma.accessAssignment.findMany({
        where: {
          scopeType: 'BRANCH',
          branchId: { in: branchIds },
          validFrom: { lte: now },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
          user: { status: 'ACTIVE' },
          role: {
            permissions: { some: { permission: { code: BASIS_REMINDER_ADMIN_PERMISSION } } },
          },
        },
        select: { userId: true },
      }),
    ]);
    return [...new Set([...accountants, ...responsible, ...branchAdmins].map((r) => r.userId))];
  }
}
