import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PERMISSIONS, TARIFF_CATEGORY_LABELS } from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import {
  ChildIntegrationsRegistry,
  type ChildServicesData,
  type ChildServicesProvider,
} from '../../children-parents/shared/child-integrations.registry.js';
import { dateOnly } from '../../children-parents/shared/normalize.js';

/**
 * Данные услуг для реестра и карточки ребёнка (колонки «Группа», «Тренер», «Абонемент»).
 * Показываются только услуги в области services.read; без права — данные не раскрываются.
 */
@Injectable()
export class ChildServicesIntegration implements ChildServicesProvider, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ChildIntegrationsRegistry,
  ) {}

  onModuleInit() {
    this.registry.registerServices(this);
  }

  async forChildren(ctx: AccessContext, childIds: string[]) {
    const scope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    if (scope.kind === 'none') return null;
    const where: Prisma.ChildServiceWhereInput = { childId: { in: childIds }, status: 'ACTIVE' };
    if (scope.kind === 'scoped')
      where.OR = [
        { organizationId: { in: scope.organizationIds } },
        { branchId: { in: scope.branchIds } },
      ];
    const rows = await this.prisma.childService.findMany({
      where,
      orderBy: { startDate: 'asc' },
      include: {
        tariff: { select: { name: true } },
        branch: { select: { name: true } },
        group: { select: { id: true, name: true } },
        coach: { select: { id: true, fullName: true } },
        conditions: { where: { validTo: null }, select: { finalPrice: true }, take: 1 },
      },
    });
    const result = new Map<string, ChildServicesData>();
    for (const row of rows) {
      const entry = result.get(row.childId) ?? { services: [], groups: [], coaches: [] };
      entry.services.push({
        id: row.id,
        title: `${row.tariff.name} · ${TARIFF_CATEGORY_LABELS[row.category]}`,
        status: row.status,
        branchName: row.branch.name,
        groupName: row.group?.name ?? null,
        coachName: row.coach?.fullName ?? null,
        startedAt: dateOnly(row.startDate),
        endedAt: row.plannedEndDate ? dateOnly(row.plannedEndDate) : null,
        price: row.conditions[0]?.finalPrice.toFixed(2) ?? null,
      });
      if (row.group && !entry.groups.some((g) => g.id === row.group!.id))
        entry.groups.push(row.group);
      if (row.coach && !entry.coaches.some((c) => c.id === row.coach!.id))
        entry.coaches.push(row.coach);
      result.set(row.childId, entry);
    }
    return result;
  }
}
