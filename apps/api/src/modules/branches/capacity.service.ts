import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type BranchCapacityView,
  type CapacityLoad,
  type HallCapacity,
  type WeeklySchedule,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { dateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { addDays, addMonths } from '../enrollments-services/domain/enrollment-rules.js';
import { BranchAccess } from './branch-access.js';
import {
  MAX_CAPACITY_DAYS,
  branchLoad,
  groupFill,
  hallHours,
  loadOf,
  periodDays,
  toHours,
  type CapacitySlot,
} from './capacity.js';

export interface BranchMetrics {
  counts: { halls: number; groups: number; children: number; coaches: number };
  load: CapacityLoad;
}

/** Период по умолчанию — текущий календарный месяц (зона Asia/Almaty). */
export function resolvePeriod(from?: string, to?: string): { from: string; to: string } {
  const today = todayIso();
  const start = from ?? `${today.slice(0, 7)}-01`;
  const end = to ?? addDays(addMonths(`${start.slice(0, 7)}-01`, 1), -1);
  if (end < start) throw AppException.badRequest('Конец периода раньше начала');
  if (periodDays(start, end) > MAX_CAPACITY_DAYS)
    throw AppException.badRequest(`Период — не больше ${MAX_CAPACITY_DAYS} дней`);
  return { from: start, to: end };
}

/**
 * Производственная мощность и счётчики филиалов из реальных связей БД (ТЗ 2.1.14, 2.1.16, 2.5.5):
 * залы и их график доступности, регулярное расписание групп, лимиты групп, действующие услуги.
 * Посещаемость и финансы — модули не подключены (явное состояние, не ноль).
 */
@Injectable()
export class CapacityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: BranchAccess,
  ) {}

  private async load(branchIds: string[], from: string, to: string) {
    const [halls, slots, groups, services, coaches] = await Promise.all([
      this.prisma.hall.findMany({
        where: { branchId: { in: branchIds } },
        orderBy: { name: 'asc' },
      }),
      // Слоты групп, действующих сейчас; архивные слоты учитываются до даты архивации.
      this.prisma.scheduleSlot.findMany({
        where: {
          branchId: { in: branchIds },
          group: { status: 'ACTIVE' },
          OR: [{ archivedAt: null }, { archivedAt: { gte: new Date(`${from}T00:00:00Z`) } }],
        },
        select: {
          hallId: true,
          branchId: true,
          dayOfWeek: true,
          startMinute: true,
          endMinute: true,
          createdAt: true,
          archivedAt: true,
        },
      }),
      this.prisma.group.findMany({
        where: { branchId: { in: branchIds }, status: 'ACTIVE' },
        select: {
          id: true,
          branchId: true,
          capacity: true,
          _count: { select: { services: { where: { status: 'ACTIVE' } } } },
        },
      }),
      this.prisma.childService.findMany({
        where: { branchId: { in: branchIds }, status: 'ACTIVE' },
        select: { branchId: true, childId: true },
      }),
      this.prisma.coachBranch.findMany({
        where: { branchId: { in: branchIds }, coach: { status: 'ACTIVE' } },
        select: { branchId: true },
      }),
    ]);
    const capacitySlots: (CapacitySlot & { branchId: string })[] = slots.map((s) => ({
      hallId: s.hallId,
      branchId: s.branchId,
      dayOfWeek: s.dayOfWeek,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      createdOn: dateOnly(s.createdAt),
      archivedOn: s.archivedAt ? dateOnly(s.archivedAt) : null,
    }));
    const today = todayIso();
    const hallRows = halls.map((h) => {
      const cap = {
        id: h.id,
        usedFrom: h.usedFrom ? dateOnly(h.usedFrom) : null,
        usedTo: h.usedTo ? dateOnly(h.usedTo) : null,
        createdOn: dateOnly(h.createdAt),
        availability: (h.availability as WeeklySchedule | null) ?? null,
      };
      const hours = hallHours(cap, capacitySlots, from, to);
      const activeNow =
        h.status === 'ACTIVE' &&
        (cap.usedFrom ?? cap.createdOn) <= today &&
        (cap.usedTo === null || today <= cap.usedTo);
      return { row: h, hours, activeNow };
    });
    return { hallRows, groups, services, coaches };
  }

  /** Счётчики и загрузка для реестра (батчем по странице). */
  async metrics(
    branchIds: string[],
    from: string,
    to: string,
  ): Promise<Map<string, BranchMetrics>> {
    const result = new Map<string, BranchMetrics>();
    if (branchIds.length === 0) return result;
    const { hallRows, groups, services, coaches } = await this.load(branchIds, from, to);
    for (const id of branchIds) {
      const halls = hallRows.filter((h) => h.row.branchId === id);
      // Залы, использовавшиеся в периоде (для загрузки), и действующие сейчас (для счётчика).
      const inPeriod = halls.filter(
        (h) => h.hours.occupiedMinutes > 0 || (h.hours.availableMinutes ?? 0) > 0 || h.activeNow,
      );
      result.set(id, {
        counts: {
          halls: halls.filter((h) => h.activeNow).length,
          groups: groups.filter((g) => g.branchId === id).length,
          children: new Set(services.filter((s) => s.branchId === id).map((s) => s.childId)).size,
          coaches: coaches.filter((c) => c.branchId === id).length,
        },
        load: branchLoad(inPeriod.map((h) => h.hours)).load,
      });
    }
    return result;
  }

  async capacity(
    ctx: AccessContext,
    branchId: string,
    period: { from?: string; to?: string },
  ): Promise<BranchCapacityView> {
    await this.access.assert(ctx, branchId, PERMISSIONS.BRANCHES_ANALYTICS_READ);
    const { from, to } = resolvePeriod(period.from, period.to);
    const { hallRows, groups, services } = await this.load([branchId], from, to);
    const halls: HallCapacity[] = hallRows
      .filter(
        (h) => h.activeNow || h.hours.occupiedMinutes > 0 || (h.hours.availableMinutes ?? 0) > 0,
      )
      .map(({ row, hours }) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        areaSqm: row.areaSqm?.toFixed(2) ?? null,
        availabilityDefined: row.availability !== null,
        availableHours: hours.availableMinutes === null ? null : toHours(hours.availableMinutes),
        occupiedHours: toHours(hours.occupiedMinutes),
        freeHours:
          hours.availableMinutes === null
            ? null
            : toHours(Math.max(hours.availableMinutes - hours.occupiedMinutes, 0)),
        load: loadOf(hours.availableMinutes, hours.occupiedMinutes),
      }));
    const total = branchLoad(
      hallRows.filter((h) => halls.some((x) => x.id === h.row.id)).map((h) => h.hours),
    );
    const withoutSchedule = halls.filter((h) => !h.availabilityDefined).map((h) => h.name);
    return {
      branchId,
      period: { from, to },
      halls,
      totals: {
        activeHalls: hallRows.filter((h) => h.activeNow).length,
        availableHours: total.availableMinutes === null ? null : toHours(total.availableMinutes),
        occupiedHours: toHours(total.occupiedMinutes),
        freeHours:
          total.availableMinutes === null
            ? null
            : toHours(
                Math.max(
                  total.availableMinutes -
                    hallRows
                      .filter((h) => h.hours.availableMinutes !== null)
                      .reduce((s, h) => s + h.hours.occupiedMinutes, 0),
                  0,
                ),
              ),
        load: total.load,
      },
      groups: groupFill(groups.map((g) => ({ capacity: g.capacity, enrolled: g._count.services }))),
      uniqueChildren: new Set(services.map((s) => s.childId)).size,
      attendance: { status: 'NOT_CONNECTED', module: 'attendance' },
      sources: [
        {
          metric: 'Доступные часы',
          source: 'График доступности залов (карточка зала)',
          status:
            withoutSchedule.length === 0
              ? 'REAL'
              : halls.length > withoutSchedule.length
                ? 'PARTIAL'
                : 'NOT_CONNECTED',
          note: withoutSchedule.length
            ? `Не задан график: ${withoutSchedule.join(', ')} — эти залы не входят в загрузку`
            : null,
        },
        {
          metric: 'Занятые часы',
          source: 'Регулярное расписание групп (слоты)',
          status: 'PARTIAL',
          note: 'Праздники, переносы и разовые занятия — модуль «Группы и залы», пока не учитываются',
        },
        {
          metric: 'Вместимость и записи',
          source: 'Лимиты групп и действующие услуги',
          status: 'REAL',
          note: null,
        },
        {
          metric: 'Посещаемость',
          source: 'Модуль «Посещаемость»',
          status: 'NOT_CONNECTED',
          note: null,
        },
      ],
      computedAt: new Date().toISOString(),
    };
  }
}
