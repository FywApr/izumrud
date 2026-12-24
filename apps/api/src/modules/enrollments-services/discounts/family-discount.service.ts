import { Injectable, Logger } from '@nestjs/common';
import type { ChangeConditionsInput } from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { AuditService } from '../../audit/audit.service.js';
import { dateOnly, parseDateOnly, todayIso } from '../../children-parents/shared/normalize.js';
import { SystemTasksService } from '../../tasks/system-tasks.service.js';
import { TasksService } from '../../tasks/tasks.service.js';
import { ServiceSupport } from '../services/service-support.js';
import { firstOfNextMonth, monthLabel } from './discount-bases.rules.js';

type Tx = Prisma.TransactionClient;

const ru = (iso: string) => iso.split('-').reverse().join('.');

/**
 * С2 (Доработки 17.12.2026; Q-FB17-22): основание «Семейной» скидки — брат/сестра с действующей услугой. Когда у
 * последнего такого ребёнка не остаётся действующих услуг (отчисление), у второго:
 *  - создаётся ЗАЯВКА на изменение условий (существующий механизм ТЗ 2.1.12) с датой вступления — 1-е число
 *    следующего месяца, скидка «Без скидки». Согласование НЕ обходится: заявка ждёт проверки и согласования;
 *  - создаётся одна задача учётнику (по закреплению «учёт ↔ тренер», иначе — без исполнителя в филиале).
 * Прошлые начисления, закрытые периоды и действующие условия не меняются. Идемпотентно: ключ задачи —
 * `family-discount-lost:<условие>`, под блокировкой ребёнка; повторная обработка события ничего не создаёт.
 */
@Injectable()
export class FamilyDiscountService {
  private readonly logger = new Logger(FamilyDiscountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly support: ServiceSupport,
    private readonly systemTasks: SystemTasksService,
    private readonly tasks: TasksService,
  ) {}

  /**
   * Находит действующие условия с «Семейной» скидкой, у которых родственник больше не имеет действующих услуг.
   * `relativeChildId` сужает выборку (хук после отчисления); без него — полный проход (фоновое задание).
   */
  async process(
    opts: { relativeChildId?: string; today?: string } = {},
  ): Promise<{ checked: number; created: number }> {
    const today = opts.today ?? todayIso();
    const candidates = await this.prisma.childServiceCondition.findMany({
      where: {
        validTo: null,
        discountType: 'FAMILY',
        discountRelativeChildId: opts.relativeChildId ?? { not: null },
        service: { status: 'ACTIVE' },
        relativeChild: { services: { none: { status: 'ACTIVE' } } },
      },
      select: { id: true },
    });
    let created = 0;
    for (const c of candidates) {
      try {
        if (await this.processCondition(c.id, today)) created++;
      } catch (error) {
        this.logger.warn(
          { conditionId: c.id, err: error instanceof Error ? error.message : error },
          'Снятие семейной скидки не обработано',
        );
      }
    }
    return { checked: candidates.length, created };
  }

  private async processCondition(conditionId: string, today: string): Promise<boolean> {
    const pre = await this.prisma.childServiceCondition.findUnique({
      where: { id: conditionId },
      select: {
        service: { select: { id: true, childId: true, branchId: true, organizationId: true } },
      },
    });
    if (!pre) return false;
    const { service } = pre;
    const sourceKey = `family-discount-lost:${conditionId}`;
    // Исполнитель определяется до транзакции (только чтение): учётник по закреплению за тренером ребёнка.
    const assignee = await this.tasks.resolveAssignee(
      service.childId,
      { id: service.branchId, organizationId: service.organizationId },
      service.id,
    );

    return this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, service.childId);
      if (await tx.task.findUnique({ where: { sourceKey }, select: { id: true } })) return false;
      const cond = await tx.childServiceCondition.findUnique({
        where: { id: conditionId },
        include: { slots: true, service: { select: { status: true } } },
      });
      if (
        !cond ||
        cond.validTo !== null ||
        cond.discountType !== 'FAMILY' ||
        !cond.discountRelativeChildId ||
        cond.service.status !== 'ACTIVE'
      )
        return false;
      const stillActive = await tx.childService.count({
        where: { childId: cond.discountRelativeChildId, status: 'ACTIVE' },
      });
      if (stillActive > 0) return false;

      // Дата вступления — 1-е число месяца, следующего за позднейшей из «сегодня» и даты окончания услуги родственника.
      const lastEnd = await tx.childService.findFirst({
        where: { childId: cond.discountRelativeChildId, endedOn: { not: null } },
        orderBy: { endedOn: 'desc' },
        select: { endedOn: true },
      });
      const endedOn = lastEnd?.endedOn ? dateOnly(lastEnd.endedOn) : today;
      const effectiveFrom = firstOfNextMonth(endedOn > today ? endedOn : today);

      const openRequests = await tx.serviceChangeRequest.count({
        where: { serviceId: service.id, status: { in: ['CREATED', 'CHECKED', 'APPROVED'] } },
      });
      let requestId: string | null = null;
      if (openRequests === 0) {
        const timed = cond.slots.filter((s) => s.childStartMinute !== null);
        const proposed: ChangeConditionsInput = {
          tariffId: cond.tariffId,
          slotIds: cond.slots.map((s) => s.slotId),
          ...(timed.length
            ? {
                childTimes: timed.map((s) => ({
                  slotId: s.slotId,
                  childStartMinute: s.childStartMinute as number,
                })),
              }
            : {}),
          durationMonths: cond.durationMonths,
          discount: { type: 'NONE' },
        };
        const reason =
          'Семейная скидка снимается: у родственника больше нет действующих услуг (автоматическая заявка)';
        const request = await tx.serviceChangeRequest.create({
          data: {
            serviceId: service.id,
            effectiveFrom: parseDateOnly(effectiveFrom),
            proposed: proposed as unknown as Prisma.InputJsonValue,
            reason,
            createdById: null,
            events: { create: { toStatus: 'CREATED', action: 'CREATED', comment: reason } },
          },
        });
        requestId = request.id;
      }

      const month = monthLabel(effectiveFrom);
      const approvalText = requestId
        ? `Создана заявка на изменение условий (согласование не обходится): скидка «Семейная» будет снята с ${ru(effectiveFrom)} после проверки и согласования заявки. Пока заявка не выполнена, условия и начисления не меняются; заявку нужно выполнить до ${ru(effectiveFrom)}.`
        : `По услуге уже есть незавершённая заявка на изменение условий — автоматическая заявка не создана. Снимите «Семейную» скидку с ${ru(effectiveFrom)} через неё или новую заявку.`;
      const task = await this.systemTasks.ensure(
        {
          sourceKey,
          organizationId: service.organizationId,
          branchId: service.branchId,
          kind: 'GENERAL',
          title: `Второй ребёнок отчислен, семейная скидка снята с ${month}`,
          basis:
            'У брата/сестры, на котором основана «Семейная» скидка, не осталось действующих услуг (С2, замечания заказчика 17.12.2026).',
          description: approvalText,
          assigneeId: assignee.user?.id ?? null,
          dueAt: new Date(`${effectiveFrom}T00:00:00+05:00`),
          childId: service.childId,
          serviceId: service.id,
        },
        tx,
      );
      await this.audit.record(
        {
          actorUserId: null,
          action: 'service.family_discount.lost',
          entityType: 'ChildService',
          entityId: service.id,
          organizationId: service.organizationId,
          branchId: service.branchId,
          data: {
            conditionId,
            relativeChildId: cond.discountRelativeChildId,
            effectiveFrom,
            changeRequestId: requestId,
            taskId: task.id,
            assigneeId: assignee.user?.id ?? null,
          },
        },
        tx,
      );
      return task.created;
    });
  }
}
