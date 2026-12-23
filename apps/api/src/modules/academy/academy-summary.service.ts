import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type AcademySummaryRow, type AcademySummaryView } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { scopeWhere } from '../checklists/checklist-scope.js';
import type { SummaryQueryDto } from './academy.dto.js';

const P = PERMISSIONS;
const ZERO = { assignments: 0, notStarted: 0, inProgress: 0, completed: 0, overdue: 0 };

/**
 * Сводка обучения для панели ГО (ТЗ 2.5.12): только факты — число назначений по статусам и просроченные
 * (срок прошёл, курс не завершён) по организациям и филиалам. Процентов и оценок нет (методика KPI не утверждена).
 * Область — по `academy.read` / `academy.assign`: «Сеть» видит всех, остальные — свою область.
 */
@Injectable()
export class AcademySummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(ctx: AccessContext, q: SummaryQueryDto): Promise<AcademySummaryView> {
    const generatedAt = new Date();
    const parts = scopeWhere(ctx, P.ACADEMY_READ, P.ACADEMY_ASSIGN);
    if (!parts) return { generatedAt: generatedAt.toISOString(), totals: { ...ZERO }, rows: [] };
    const base: Prisma.AcademyAssignmentWhereInput = {
      AND: [
        { OR: parts },
        { cancelledAt: null },
        ...(q.organizationId ? [{ organizationId: q.organizationId }] : []),
        ...(q.courseId ? [{ courseId: q.courseId }] : []),
      ],
    };
    const [byStatus, overdue] = await Promise.all([
      this.prisma.academyAssignment.groupBy({
        by: ['organizationId', 'branchId', 'status'],
        where: base,
        _count: { _all: true },
      }),
      this.prisma.academyAssignment.groupBy({
        by: ['organizationId', 'branchId'],
        where: { AND: [base, { dueAt: { lt: generatedAt }, status: { not: 'COMPLETED' } }] },
        _count: { _all: true },
      }),
    ]);
    const key = (o: string, b: string | null) => `${o}|${b ?? ''}`;
    const rows = new Map<string, AcademySummaryRow>();
    const row = (o: string, b: string | null) => {
      const k = key(o, b);
      let r = rows.get(k);
      if (!r) {
        r = { organizationId: o, organizationName: '', branchId: b, branchName: null, ...ZERO };
        rows.set(k, r);
      }
      return r;
    };
    for (const g of byStatus) {
      const r = row(g.organizationId, g.branchId);
      r.assignments += g._count._all;
      if (g.status === 'NOT_STARTED') r.notStarted += g._count._all;
      else if (g.status === 'IN_PROGRESS') r.inProgress += g._count._all;
      else r.completed += g._count._all;
    }
    for (const g of overdue) row(g.organizationId, g.branchId).overdue += g._count._all;

    const orgIds = [...new Set([...rows.values()].map((r) => r.organizationId))];
    const branchIds = [
      ...new Set([...rows.values()].map((r) => r.branchId).filter((b): b is string => b !== null)),
    ];
    const [orgs, branches] = await Promise.all([
      this.prisma.organization.findMany({
        where: { id: { in: orgIds } },
        select: { id: true, name: true },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: branchIds } },
        select: { id: true, name: true },
      }),
    ]);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const list = [...rows.values()]
      .map((r) => ({
        ...r,
        organizationName: orgName.get(r.organizationId) ?? '',
        branchName: r.branchId ? (branchName.get(r.branchId) ?? null) : null,
      }))
      .sort(
        (a, b) =>
          a.organizationName.localeCompare(b.organizationName, 'ru') ||
          (a.branchName ?? '').localeCompare(b.branchName ?? '', 'ru'),
      );
    const totals = list.reduce(
      (t, r) => ({
        assignments: t.assignments + r.assignments,
        notStarted: t.notStarted + r.notStarted,
        inProgress: t.inProgress + r.inProgress,
        completed: t.completed + r.completed,
        overdue: t.overdue + r.overdue,
      }),
      { ...ZERO },
    );
    return { generatedAt: generatedAt.toISOString(), totals, rows: list };
  }
}
