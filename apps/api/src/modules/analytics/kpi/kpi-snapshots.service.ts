import { Injectable } from '@nestjs/common';
import {
  KPI_SNAPSHOT_METHODOLOGY_VERSION,
  PERMISSIONS,
  type KpiFinanceBlock,
  type KpiSnapshotInfo,
  type KpiSnapshotPayload,
  type KpiSnapshotView,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import { monthEnd } from '../../finance/domain/billing.js';
import { today } from '../../finance/finance-core.js';
import { KpiDashboardService } from './dashboard.service.js';
import { KpiFinanceBlockService } from './finance-block.service.js';
import { noAccessCell } from './kpi-core.js';
import type { KpiSnapshotCreateDto, KpiSnapshotListQueryDto } from './kpi-snapshots.dto.js';

const P = PERMISSIONS;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;

type Row = Prisma.AnalyticsPeriodSnapshotGetPayload<{
  include: { fixedBy: { select: { id: true; fullName: true } } };
}>;

function redactFot(finance: KpiFinanceBlock): KpiFinanceBlock {
  return {
    ...finance,
    fot: {
      ...finance.fot,
      status: 'NO_ACCESS',
      reason: 'Нет права на просмотр ФОТ в аналитике',
      accrued: null,
      net: null,
      paidOut: null,
      unpaid: null,
      withheld: noAccessCell(),
      fotToTurnover: noAccessCell(),
      byBranch: noAccessCell(),
      byRole: [],
      byMonth: [],
    },
  };
}

/**
 * Снимки показателей периода (ТЗ 2.5.8, ADR-062): KPI организации за месяц фиксируются в неизменяемую
 * `analytics_period_snapshots` (вид KPI). Это не закрытие финансового месяца и не зарплатный период — они
 * не блокируются и не зависят друг от друга. Повторная фиксация — новая версия; прежние версии не меняются.
 * Область: фиксирует и читает только пользователь с правом в области ОРГАНИЗАЦИЯ/СЕТЬ (снимок содержит все филиалы).
 */
@Injectable()
export class KpiSnapshotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: KpiDashboardService,
    private readonly finance: KpiFinanceBlockService,
    private readonly audit: AuditService,
  ) {}

  private info(r: Row): KpiSnapshotInfo {
    const params = r.params as { period?: { from: string; to: string } };
    return {
      id: r.id,
      kind: 'KPI',
      organizationId: r.organizationId as string,
      month: r.month.toISOString().slice(0, 10),
      version: r.version,
      methodologyVersion: r.methodologyVersion,
      period: params.period ?? {
        from: r.month.toISOString().slice(0, 10),
        to: r.month.toISOString().slice(0, 10),
      },
      fixedAt: r.fixedAt.toISOString(),
      fixedBy: r.fixedBy,
    };
  }

  private readonly include = { fixedBy: { select: { id: true, fullName: true } } } as const;

  /** Оба права — в области организации (или сети): снимок содержит все филиалы. */
  private assertOrgLevel(ctx: AccessContext, organizationId: string, manage: boolean): void {
    const need = manage
      ? [P.ANALYTICS_SNAPSHOTS_MANAGE, P.ANALYTICS_KPI_READ]
      : [P.ANALYTICS_SNAPSHOTS_READ, P.ANALYTICS_KPI_READ];
    for (const p of need)
      if (!ctx.canAccess(p, { organizationId }))
        throw AppException.notFound('Организация не найдена');
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: KpiSnapshotCreateDto,
    client: ClientInfo,
  ): Promise<KpiSnapshotView> {
    if (!MONTH.test(dto.month))
      throw AppException.validation([
        { field: 'month', messages: ['Месяц — первый день, ГГГГ-ММ-01'] },
      ]);
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.ANALYTICS_SNAPSHOTS_MANAGE,
      dto.organizationId,
      { viaBranches: false },
    );
    this.assertOrgLevel(ctx, orgId, true);
    if (
      !(await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } }))
    )
      throw AppException.notFound('Организация не найдена');
    if (dto.month > today())
      throw AppException.validation([
        { field: 'month', messages: ['Нельзя фиксировать будущий месяц'] },
      ]);

    const repeat = await this.prisma.analyticsPeriodSnapshot.findUnique({
      where: { requestKey: dto.requestKey },
      include: this.include,
    });
    if (repeat) return this.repeat(ctx, repeat, orgId, dto.month);

    const end = monthEnd(dto.month);
    const to = end > today() ? today() : end;
    const q = { organizationId: orgId, from: dto.month, to };
    const withFot = ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: orgId });
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        // Версии одного месяца сериализуются: две одновременные фиксации не получат один номер.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`kpi-snap:${orgId}:${dto.month}`}, 0))`;
        const again = await tx.analyticsPeriodSnapshot.findUnique({
          where: { requestKey: dto.requestKey },
          select: { id: true },
        });
        if (again) return again.id;
        const [dashboard, branches, finance] = await Promise.all([
          this.dashboard.dashboard(ctx, q),
          this.dashboard.branchTable(ctx, q),
          this.finance.finance(ctx, q),
        ]);
        const payload: KpiSnapshotPayload = {
          dashboard,
          branches,
          finance: withFot ? finance : redactFot(finance),
        };
        const last = await tx.analyticsPeriodSnapshot.aggregate({
          where: {
            kind: 'KPI',
            organizationId: orgId,
            month: new Date(`${dto.month}T00:00:00.000Z`),
          },
          _max: { version: true },
        });
        const version = (last._max.version ?? 0) + 1;
        const fixedAt = new Date();
        const row = await tx.analyticsPeriodSnapshot.create({
          data: {
            kind: 'KPI',
            organizationId: orgId,
            month: new Date(`${dto.month}T00:00:00.000Z`),
            version,
            methodologyVersion: KPI_SNAPSHOT_METHODOLOGY_VERSION,
            params: { period: { from: dto.month, to }, sections: { fot: withFot } },
            payload: payload as unknown as Prisma.InputJsonValue,
            sourceRefs: {
              computedAt: dashboard.computedAt,
              cards: dashboard.cards.length,
              branches: branches.rows.length,
            },
            fixedAt,
            fixedById: user.id,
            requestKey: dto.requestKey,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'analytics.snapshot.fixed',
            entityType: 'AnalyticsPeriodSnapshot',
            entityId: row.id,
            organizationId: orgId,
            data: {
              kind: 'KPI',
              month: dto.month,
              version,
              methodologyVersion: KPI_SNAPSHOT_METHODOLOGY_VERSION,
            },
            client,
          },
          tx,
        );
        return row.id;
      });
      const row = await this.prisma.analyticsPeriodSnapshot.findUniqueOrThrow({
        where: { id },
        include: this.include,
      });
      return this.view(ctx, row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.analyticsPeriodSnapshot.findUnique({
          where: { requestKey: dto.requestKey },
          include: this.include,
        });
        if (again) return this.repeat(ctx, again, orgId, dto.month);
      }
      throw e;
    }
  }

  private repeat(ctx: AccessContext, row: Row, orgId: string, month: string): KpiSnapshotView {
    if (
      row.kind !== 'KPI' ||
      row.organizationId !== orgId ||
      row.month.toISOString().slice(0, 10) !== month
    )
      throw AppException.conflictCode(
        'IDEMPOTENCY_KEY_REUSED',
        'Ключ идемпотентности уже использован для другой фиксации',
      );
    return this.view(ctx, row);
  }

  private view(ctx: AccessContext, row: Row): KpiSnapshotView {
    const payload = row.payload as unknown as KpiSnapshotPayload;
    const stored = (row.params as { sections?: { fot?: boolean } }).sections?.fot === true;
    const canFot = ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: row.organizationId });
    return {
      ...this.info(row),
      payload: stored && !canFot ? { ...payload, finance: redactFot(payload.finance) } : payload,
      sections: { fot: stored && canFot },
    };
  }

  async list(ctx: AccessContext, q: KpiSnapshotListQueryDto): Promise<Paginated<KpiSnapshotInfo>> {
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.ANALYTICS_SNAPSHOTS_READ,
      q.organizationId,
      { viaBranches: false },
    );
    this.assertOrgLevel(ctx, orgId, false);
    const where: Prisma.AnalyticsPeriodSnapshotWhereInput = {
      kind: 'KPI',
      organizationId: orgId,
      ...(q.month ? { month: new Date(`${q.month}T00:00:00.000Z`) } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.analyticsPeriodSnapshot.count({ where }),
      this.prisma.analyticsPeriodSnapshot.findMany({
        where,
        include: this.include,
        orderBy: [{ month: 'desc' }, { version: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.info(r)),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      },
    };
  }

  async get(ctx: AccessContext, id: string): Promise<KpiSnapshotView> {
    const row = await this.prisma.analyticsPeriodSnapshot.findUnique({
      where: { id },
      include: this.include,
    });
    if (!row || row.kind !== 'KPI' || !row.organizationId)
      throw AppException.notFound('Снимок не найден');
    this.assertOrgLevel(ctx, row.organizationId, false);
    return this.view(ctx, row);
  }
}
