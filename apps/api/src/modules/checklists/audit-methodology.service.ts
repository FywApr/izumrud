import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AuditMethodologyView,
  type AuditRatingThreshold,
  type AuditRatingView,
  type WeightedPassShareParams,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  computeAuditRating,
  methodologyIssues,
  pendingRating,
  type ApprovedMethodology,
  type RatingInput,
} from './audit-rating.js';
import type { AuditMethodologyCreateDto } from './checklists.dto.js';

const P = PERMISSIONS;
type Db = Prisma.TransactionClient | PrismaService;

const INCLUDE = {
  createdBy: { select: { fullName: true } },
  approvedBy: { select: { fullName: true } },
} as const;
type Row = Prisma.AuditRatingMethodologyGetPayload<{ include: typeof INCLUDE }>;

function view(r: Row): AuditMethodologyView {
  return {
    id: r.id,
    version: r.version,
    name: r.name,
    formula: r.formula as AuditMethodologyView['formula'],
    params: r.params as unknown as WeightedPassShareParams,
    thresholds: r.thresholds as unknown as AuditRatingThreshold[],
    comment: r.comment,
    isApproved: r.isApproved,
    createdByName: r.createdBy.fullName,
    createdAt: r.createdAt.toISOString(),
    approvedByName: r.approvedBy?.fullName ?? null,
    approvedAt: r.approvedAt?.toISOString() ?? null,
  };
}

/**
 * Методики аудит-рейтинга (ТЗ 2.5.11; Q-FR-11): версии неизменяемы (append-only), по умолчанию методики нет.
 * Пока нет утверждённой версии, рейтинг — METHODOLOGY_PENDING и только факты. Создаёт/утверждает область «Сеть»
 * (`audits.manage`); действует утверждённая версия с наибольшим номером.
 */
@Injectable()
export class AuditMethodologyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertNetwork(ctx: AccessContext): void {
    if (ctx.scopeFilter(P.AUDITS_MANAGE).kind !== 'all') throw AppException.forbidden();
  }

  /** Действующая методика: утверждённая версия с наибольшим номером; null — методики нет. */
  async active(db: Db = this.prisma): Promise<ApprovedMethodology | null> {
    const r = await db.auditRatingMethodology.findFirst({
      where: { isApproved: true },
      orderBy: { version: 'desc' },
    });
    if (!r) return null;
    return {
      id: r.id,
      version: r.version,
      formula: r.formula as 'WEIGHTED_PASS_SHARE',
      params: r.params as unknown as WeightedPassShareParams,
      thresholds: r.thresholds as unknown as AuditRatingThreshold[],
    };
  }

  /**
   * Методика для рейтинга конкретного прохождения: завершённый аудит считается по методике, сохранённой при
   * завершении (null → METHODOLOGY_PENDING, без авто-пересчёта); незавершённый — по действующей (предпросмотр).
   */
  async forRuns(
    runs: { status: string; methodologyId: string | null }[],
    db: Db = this.prisma,
  ): Promise<
    (run: { status: string; methodologyId: string | null }) => ApprovedMethodology | null
  > {
    const active = await this.active(db);
    const ids = [...new Set(runs.map((r) => r.methodologyId).filter((x): x is string => !!x))];
    const stored = new Map<string, ApprovedMethodology>();
    if (ids.length) {
      const rows = await db.auditRatingMethodology.findMany({ where: { id: { in: ids } } });
      for (const r of rows)
        stored.set(r.id, {
          id: r.id,
          version: r.version,
          formula: r.formula as 'WEIGHTED_PASS_SHARE',
          params: r.params as unknown as WeightedPassShareParams,
          thresholds: r.thresholds as unknown as AuditRatingThreshold[],
        });
    }
    return (run) =>
      run.status === 'COMPLETED'
        ? run.methodologyId
          ? (stored.get(run.methodologyId) ?? null)
          : null
        : active;
  }

  rate(input: RatingInput, m: ApprovedMethodology | null): AuditRatingView {
    return m ? computeAuditRating(input, m) : pendingRating();
  }

  async list(ctx: AccessContext): Promise<AuditMethodologyView[]> {
    if (!ctx.has(P.AUDITS_READ)) throw AppException.forbidden();
    const rows = await this.prisma.auditRatingMethodology.findMany({
      orderBy: { version: 'desc' },
      include: INCLUDE,
    });
    return rows.map(view);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: AuditMethodologyCreateDto,
    client: ClientInfo,
  ): Promise<AuditMethodologyView> {
    this.assertNetwork(ctx);
    const params: WeightedPassShareParams = {
      scale: dto.params.scale,
      defaultItemWeight: dto.params.defaultItemWeight,
      decimals: dto.params.decimals,
      criticalCap: dto.params.criticalCap ?? null,
    };
    const thresholds = (dto.thresholds ?? []).map((t) => ({ min: t.min, label: t.label.trim() }));
    const issues = methodologyIssues(params, thresholds);
    if (issues.length)
      throw AppException.validation(issues.map((m) => ({ field: 'params', messages: [m] })));
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('audit:methodology', 0))`;
      const last = await tx.auditRatingMethodology.aggregate({ _max: { version: true } });
      const row = await tx.auditRatingMethodology.create({
        data: {
          version: (last._max.version ?? 0) + 1,
          name: dto.name,
          formula: dto.formula,
          params: params as unknown as Prisma.InputJsonValue,
          thresholds: thresholds as unknown as Prisma.InputJsonValue,
          comment: dto.comment ?? null,
          createdById: user.id,
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.methodology_created',
          entityType: 'AuditRatingMethodology',
          entityId: row.id,
          data: {
            version: row.version,
            formula: row.formula,
            params,
            thresholds: thresholds.length,
          },
          client,
        },
        tx,
      );
      return view(row);
    });
  }

  /** Утверждение — необратимая отметка версии; действующей становится утверждённая версия с наибольшим номером. */
  async approve(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<AuditMethodologyView> {
    this.assertNetwork(ctx);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('audit:methodology', 0))`;
      const cur = await tx.auditRatingMethodology.findUnique({ where: { id } });
      if (!cur) throw AppException.notFound('Методика не найдена');
      if (cur.isApproved) throw AppException.conflict('Методика уже утверждена');
      if (cur.createdById === user.id)
        throw AppException.conflict(
          'Нельзя утвердить собственную версию методики: её должен утвердить другой пользователь',
        );
      const previous = await this.active(tx);
      const row = await tx.auditRatingMethodology.update({
        where: { id },
        data: { isApproved: true, approvedById: user.id, approvedAt: new Date() },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'audits.methodology_approved',
          entityType: 'AuditRatingMethodology',
          entityId: id,
          before: { activeVersion: previous?.version ?? null },
          after: { activeVersion: Math.max(previous?.version ?? 0, row.version) },
          client,
        },
        tx,
      );
      return view(row);
    });
  }
}
