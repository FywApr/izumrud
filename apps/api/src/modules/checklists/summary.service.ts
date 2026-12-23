import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type FindingSeverity } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { AuditMethodologyService } from './audit-methodology.service.js';
import { pendingRating } from './audit-rating.js';
import { scopeWhere } from './checklist-scope.js';
import type { SummaryQueryDto } from './checklists.dto.js';

const P = PERMISSIONS;

interface LatestAudit {
  auditId: string;
  performedOn: string;
  itemsTotal: number;
  itemsPassed: number;
  itemsFailed: number;
  itemsNotApplicable: number;
  findingsTotal: number;
  criticalFindings: number;
  rating: ReturnType<typeof pendingRating>;
}

interface AuditRow {
  organizationId: string;
  branchId: string;
  auditsCompleted: number;
  auditsInProgress: number;
  auditsCancelled: number;
  lastAuditOn: string | null;
  findingsTotal: number;
  findingsBySeverity: Record<FindingSeverity, number>;
  openFindings: number;
  openCriticalFindings: number;
}

/**
 * Сводки для сетевой панели (ТЗ 2.5.11–2.5.12). ТОЛЬКО ФАКТЫ — счётчики и даты: формулы «аудит-рейтинга» и
 * «% выполнения чек-листов» ТЗ не задаёт (Q-FR-11), поэтому процентов и баллов в ответах нет.
 */
@Injectable()
export class SummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly methodology: AuditMethodologyService,
  ) {}

  private runWhere(
    base: Prisma.ChecklistRunWhereInput[],
    scope: NonNullable<ReturnType<typeof scopeWhere>>,
    q: SummaryQueryDto,
  ): Prisma.ChecklistRunWhereInput {
    const and = [...base, { OR: scope }];
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.dateFrom) and.push({ performedOn: { gte: dateOnly(q.dateFrom) as Date } });
    if (q.dateTo) and.push({ performedOn: { lte: dateOnly(q.dateTo) as Date } });
    return { AND: and };
  }

  async audits(ctx: AccessContext, q: SummaryQueryDto) {
    if (!ctx.has(P.AUDITS_READ)) throw AppException.forbidden();
    const scope = scopeWhere(ctx, P.AUDITS_READ);
    const period = { dateFrom: q.dateFrom ?? null, dateTo: q.dateTo ?? null };
    if (!scope) return this.emptyAudits(period);
    const runWhere = this.runWhere([{ purpose: 'AUDIT' }], scope, q);
    const [runGroups, findingGroups] = await Promise.all([
      this.prisma.checklistRun.groupBy({
        by: ['organizationId', 'branchId', 'status'],
        where: runWhere,
        _count: { _all: true },
        _max: { performedOn: true },
      }),
      this.prisma.checklistFinding.groupBy({
        by: ['organizationId', 'branchId', 'severity', 'status'],
        where: { AND: [{ run: { AND: [runWhere, { status: 'COMPLETED' }] } }] },
        _count: { _all: true },
      }),
    ]);
    const blank = (organizationId: string, branchId: string): AuditRow => ({
      organizationId,
      branchId,
      auditsCompleted: 0,
      auditsInProgress: 0,
      auditsCancelled: 0,
      lastAuditOn: null as string | null,
      findingsTotal: 0,
      findingsBySeverity: { MINOR: 0, MAJOR: 0, CRITICAL: 0 } as Record<FindingSeverity, number>,
      openFindings: 0,
      openCriticalFindings: 0,
    });
    const byBranch = new Map<string, AuditRow>();
    const row = (o: string, b: string) => {
      let r = byBranch.get(b);
      if (!r) byBranch.set(b, (r = blank(o, b)));
      return r;
    };
    for (const g of runGroups) {
      const r = row(g.organizationId, g.branchId);
      if (g.status === 'COMPLETED') {
        r.auditsCompleted += g._count._all;
        const d = isoDate(g._max.performedOn);
        if (d && (!r.lastAuditOn || d > r.lastAuditOn)) r.lastAuditOn = d;
      }
      if (g.status === 'IN_PROGRESS') r.auditsInProgress += g._count._all;
      if (g.status === 'CANCELLED') r.auditsCancelled += g._count._all;
    }
    for (const g of findingGroups) {
      const r = row(g.organizationId, g.branchId);
      r.findingsTotal += g._count._all;
      r.findingsBySeverity[g.severity] += g._count._all;
      if (g.status === 'OPEN') {
        r.openFindings += g._count._all;
        if (g.severity === 'CRITICAL') r.openCriticalFindings += g._count._all;
      }
    }
    const latest = await this.latestAudits(runWhere, [...byBranch.keys()]);
    return this.assemble([...byBranch.values()], period, latest);
  }

  /**
   * Последний завершённый аудит каждого филиала: факты по пунктам (всегда) и рейтинг — только по утверждённой
   * методике; без неё METHODOLOGY_PENDING и одни счётчики пунктов/нарушений.
   */
  private async latestAudits(runWhere: Prisma.ChecklistRunWhereInput, branchIds: string[]) {
    const out = new Map<string, LatestAudit>();
    if (branchIds.length === 0) return out;
    const runs = await this.prisma.checklistRun.findMany({
      where: { AND: [runWhere, { status: 'COMPLETED' }, { branchId: { in: branchIds } }] },
      distinct: ['branchId'],
      orderBy: [{ branchId: 'asc' }, { performedOn: 'desc' }, { completedAt: 'desc' }],
      select: {
        id: true,
        branchId: true,
        status: true,
        methodologyId: true,
        performedOn: true,
        version: { select: { items: { select: { id: true, weight: true } } } },
        answers: { select: { itemId: true, verdict: true } },
        findings: { select: { severity: true } },
      },
    });
    const methodologyFor = await this.methodology.forRuns(runs);
    for (const r of runs) {
      const verdicts = new Map(r.answers.map((a) => [a.itemId, a.verdict]));
      const count = (v: string) => r.answers.filter((a) => a.verdict === v).length;
      out.set(r.branchId, {
        auditId: r.id,
        performedOn: isoDate(r.performedOn) as string,
        itemsTotal: r.version.items.length,
        itemsPassed: count('PASS'),
        itemsFailed: count('FAIL'),
        itemsNotApplicable: count('NOT_APPLICABLE'),
        findingsTotal: r.findings.length,
        criticalFindings: r.findings.filter((f) => f.severity === 'CRITICAL').length,
        rating: this.methodology.rate(
          {
            items: r.version.items.map((i) => ({ id: i.id, weight: i.weight })),
            verdicts,
            criticalFindings: r.findings.filter((f) => f.severity === 'CRITICAL').length,
          },
          methodologyFor(r),
        ),
      });
    }
    return out;
  }

  private emptyAudits(period: object) {
    return this.assemble([], period, new Map());
  }

  private async assemble(rows: AuditRow[], period: object, latest: Map<string, LatestAudit>) {
    const methodology = await this.methodology.active();
    const [orgs, branches] = await Promise.all([
      this.prisma.organization.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.organizationId))] } },
        select: { id: true, name: true, type: true },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: rows.map((r) => r.branchId) } },
        select: { id: true, name: true },
      }),
    ]);
    const orgInfo = new Map(orgs.map((o) => [o.id, o]));
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const zero = () => ({
      auditsCompleted: 0,
      auditsInProgress: 0,
      auditsCancelled: 0,
      findingsTotal: 0,
      findingsBySeverity: { MINOR: 0, MAJOR: 0, CRITICAL: 0 } as Record<FindingSeverity, number>,
      openFindings: 0,
      openCriticalFindings: 0,
    });
    const add = (t: ReturnType<typeof zero>, r: AuditRow) => {
      t.auditsCompleted += r.auditsCompleted;
      t.auditsInProgress += r.auditsInProgress;
      t.auditsCancelled += r.auditsCancelled;
      t.findingsTotal += r.findingsTotal;
      t.openFindings += r.openFindings;
      t.openCriticalFindings += r.openCriticalFindings;
      for (const s of ['MINOR', 'MAJOR', 'CRITICAL'] as const)
        t.findingsBySeverity[s] += r.findingsBySeverity[s];
    };
    const totals = zero();
    const byOrg = new Map<
      string,
      ReturnType<typeof zero> & { lastAuditOn: string | null; branchesAudited: number }
    >();
    for (const r of rows) {
      let o = byOrg.get(r.organizationId);
      if (!o)
        byOrg.set(r.organizationId, (o = { ...zero(), lastAuditOn: null, branchesAudited: 0 }));
      add(o, r);
      add(totals, r);
      if (r.auditsCompleted > 0) o.branchesAudited++;
      if (r.lastAuditOn && (!o.lastAuditOn || r.lastAuditOn > o.lastAuditOn))
        o.lastAuditOn = r.lastAuditOn;
    }
    return {
      period,
      totals,
      byOrganization: [...byOrg].map(([organizationId, v]) => ({
        organizationId,
        organizationName: orgInfo.get(organizationId)?.name ?? '',
        organizationType: orgInfo.get(organizationId)?.type ?? null,
        ...v,
      })),
      byBranch: rows.map((r) => ({
        ...r,
        branchName: branchName.get(r.branchId) ?? '',
        lastAudit: latest.get(r.branchId) ?? null,
      })),
      /** Состояние методики: без утверждённой — METHODOLOGY_PENDING; рейтинг считается по аудиту и филиалу. */
      rating: methodology
        ? {
            value: null,
            status: 'NOT_DEFINED' as const,
            reason: `Рейтинг считается по методике v${methodology.version} для каждого аудита и филиала (byBranch[].lastAudit.rating)`,
            methodologyVersion: methodology.version,
          }
        : pendingRating(),
      methodology: methodology
        ? { status: 'APPROVED' as const, version: methodology.version }
        : { status: 'PENDING' as const, version: null },
      note: methodology
        ? `Рейтинг по утверждённой методике v${methodology.version}`
        : 'Методика расчёта рейтинга не утверждена: показаны только факты (пункты и нарушения)',
    };
  }

  /** Выполнение чек-листов: счётчики прохождений по организациям и филиалам, без процентов (Q-FR-11). */
  async checklists(ctx: AccessContext, q: SummaryQueryDto) {
    if (!ctx.has(P.CHECKLISTS_READ)) throw AppException.forbidden();
    const scope = scopeWhere(ctx, P.CHECKLISTS_READ);
    const period = { dateFrom: q.dateFrom ?? null, dateTo: q.dateTo ?? null };
    const note = 'Только счётчики: формула «% выполнения чек-листов» в ТЗ не определена';
    if (!scope)
      return {
        period,
        totals: { started: 0, completed: 0, inProgress: 0, cancelled: 0 },
        byOrganization: [],
        byBranch: [],
        note,
      };
    const groups = await this.prisma.checklistRun.groupBy({
      by: ['organizationId', 'branchId', 'status'],
      where: this.runWhere([{ purpose: 'GENERAL' }], scope, q),
      _count: { _all: true },
    });
    const empty = () => ({ started: 0, completed: 0, inProgress: 0, cancelled: 0 });
    const totals = empty();
    const byOrg = new Map<string, ReturnType<typeof empty>>();
    const byBranch = new Map<string, ReturnType<typeof empty> & { organizationId: string }>();
    for (const g of groups) {
      const o = byOrg.get(g.organizationId) ?? empty();
      const b = byBranch.get(g.branchId) ?? { ...empty(), organizationId: g.organizationId };
      for (const t of [o, b, totals]) {
        t.started += g._count._all;
        if (g.status === 'COMPLETED') t.completed += g._count._all;
        if (g.status === 'IN_PROGRESS') t.inProgress += g._count._all;
        if (g.status === 'CANCELLED') t.cancelled += g._count._all;
      }
      byOrg.set(g.organizationId, o);
      byBranch.set(g.branchId, b);
    }
    const [orgs, branches] = await Promise.all([
      this.prisma.organization.findMany({
        where: { id: { in: [...byOrg.keys()] } },
        select: { id: true, name: true },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: [...byBranch.keys()] } },
        select: { id: true, name: true },
      }),
    ]);
    const on = new Map(orgs.map((o) => [o.id, o.name]));
    const bn = new Map(branches.map((b) => [b.id, b.name]));
    return {
      period,
      totals,
      byOrganization: [...byOrg].map(([organizationId, v]) => ({
        organizationId,
        organizationName: on.get(organizationId) ?? '',
        ...v,
      })),
      byBranch: [...byBranch].map(([branchId, v]) => ({
        branchId,
        branchName: bn.get(branchId) ?? '',
        ...v,
      })),
      note,
    };
  }
}
