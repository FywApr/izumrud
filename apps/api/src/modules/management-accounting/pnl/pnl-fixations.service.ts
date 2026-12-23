import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  PNL_METHODOLOGY_VERSION,
  PNL_QUESTIONS,
  type PnlFixationInfo,
  type PnlFixationView,
  type PnlWarning,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import { ExpenseAllocationService } from '../expenses/expense-allocation.service.js';
import { ADJUSTMENT_CLASS } from './pnl-domain.js';
import { PnlFactsRepository } from './pnl-facts.repository.js';
import { assertOrgLevel, resolvePnlScope } from './pnl-scope.js';
import { fixationInfo, findPnlSnapshot } from './pnl-snapshots.js';
import { normalizeMonth } from './pnl.service.js';

const P = PERMISSIONS;

/**
 * Фиксация месяца ОПиУ (ТЗ 2.5.16, 2.5.8; ADR-062). Сохраняет неизменяемый снимок фактов на момент
 * фиксации; НЕ блокирует операции и не зависит от закрытия финансового месяца и утверждения зарплаты.
 * Повторная фиксация создаёт новую версию (история сохраняется, прежние версии не изменяются).
 */
@Injectable()
export class PnlFixationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: PnlFactsRepository,
    private readonly allocation: ExpenseAllocationService,
    private readonly audit: AuditService,
  ) {}

  async fix(
    ctx: AccessContext,
    user: RequestUser,
    dto: { organizationId?: string; month: string; requestKey: string },
    client: ClientInfo,
  ): Promise<PnlFixationView> {
    const month = normalizeMonth(dto.month);
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.PNL_FIX,
      dto.organizationId,
    );
    await assertOrgLevel(ctx, P.PNL_FIX, orgId);
    // Снимок содержит данные всех разделов и филиалов: фиксирует тот, кто видит их все.
    for (const permission of [
      P.PNL_READ,
      P.FINANCE_REPORTS_READ,
      P.EXPENSES_READ,
      P.PAYROLL_READ,
      P.ANALYTICS_FOT_READ,
    ] as const) {
      if (!ctx.canAccess(permission, { organizationId: orgId }))
        throw AppException.forbidden(
          `Для фиксации нужна область организации по праву ${permission}: снимок содержит все разделы отчёта`,
        );
    }
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');

    const repeat = await this.prisma.analyticsPeriodSnapshot.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (repeat) return this.repeat(repeat, orgId, month);

    const period = await this.prisma.financePeriod.findUnique({
      where: {
        organizationId_month: { organizationId: orgId, month: new Date(`${month}T00:00:00.000Z`) },
      },
      select: { status: true },
    });
    const warnings: PnlWarning[] = [];
    if (period?.status !== 'CLOSED')
      warnings.push({
        code: 'FINANCE_MONTH_OPEN',
        questionId: PNL_QUESTIONS.FIXATION,
        message:
          'Финансовый месяц не закрыт: фиксация выполнена (она не блокирует работу), последующие изменения войдут в «Корректировки после фиксации»',
      });
    const setting = await this.allocation.get(orgId);

    try {
      const id = await this.prisma.$transaction(async (tx) => {
        // Версии одного месяца сериализуются: две одновременные фиксации не получат один номер версии.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pnl-fix:${orgId}:${month}`}, 0))`;
        // Момент фиксации — часы приложения: так же проставляются created_at записей журналов (Prisma
        // `@default(now())` вычисляется клиентом), поэтому сравнение «создано после фиксации» согласовано.
        const t = new Date();
        const payload = await this.facts.collect(orgId, month, t, tx);
        const last = await tx.analyticsPeriodSnapshot.aggregate({
          where: { kind: 'PNL', organizationId: orgId, month: new Date(`${month}T00:00:00.000Z`) },
          _max: { version: true },
        });
        const version = (last._max.version ?? 0) + 1;
        const counts = await tx.$queryRaw<
          { charges: bigint; adjustments: bigint; expenses: bigint }[]
        >`
          SELECT (SELECT COUNT(*) FROM charges WHERE organization_id = ${orgId}::uuid AND period = ${month}::date AND created_at <= ${t}) AS charges,
                 (SELECT COUNT(*) FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id
                    WHERE c.organization_id = ${orgId}::uuid AND c.period = ${month}::date AND j.created_at <= ${t}) AS adjustments,
                 (SELECT COUNT(*) FROM expenses WHERE organization_id = ${orgId}::uuid AND period = ${month}::date AND created_at <= ${t}) AS expenses`;
        const row = await tx.analyticsPeriodSnapshot.create({
          data: {
            kind: 'PNL',
            organizationId: orgId,
            month: new Date(`${month}T00:00:00.000Z`),
            version,
            methodologyVersion: PNL_METHODOLOGY_VERSION,
            params: {
              basis: 'ACCRUAL',
              classificationApproved: false,
              adjustmentClass: ADJUSTMENT_CLASS,
              allocation: { method: setting.method, enabled: setting.enabled },
              financeMonthClosed: period?.status === 'CLOSED',
            } as unknown as Prisma.InputJsonValue,
            payload: payload as unknown as Prisma.InputJsonValue,
            sourceRefs: {
              cutoff: t.toISOString(),
              chargeCount: Number(counts[0]?.charges ?? 0),
              adjustmentCount: Number(counts[0]?.adjustments ?? 0),
              expenseCount: Number(counts[0]?.expenses ?? 0),
              payroll: {
                status: payload.fot.status,
                periodStatus: payload.fot.periodStatus,
                approvedAt: payload.fot.approvedAt,
              },
            } as unknown as Prisma.InputJsonValue,
            fixedAt: t,
            fixedById: user.id,
            requestKey: dto.requestKey,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'pnl.fix',
            entityType: 'AnalyticsPeriodSnapshot',
            entityId: row.id,
            organizationId: orgId,
            data: { month, version, kind: 'PNL', methodologyVersion: PNL_METHODOLOGY_VERSION },
            client,
          },
          tx,
        );
        return row.id;
      });
      const snap = await this.prisma.analyticsPeriodSnapshot.findUniqueOrThrow({ where: { id } });
      return this.view(snap.id, orgId, month, warnings);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.analyticsPeriodSnapshot.findUnique({
          where: { requestKey: dto.requestKey },
        });
        if (again) return this.repeat(again, orgId, month);
      }
      throw e;
    }
  }

  private async repeat(
    row: { id: string; organizationId: string | null; month: Date },
    orgId: string,
    month: string,
  ): Promise<PnlFixationView> {
    if (row.organizationId !== orgId || row.month.toISOString().slice(0, 10) !== month)
      throw AppException.conflict('Ключ повтора уже использован для другой фиксации');
    return this.view(row.id, orgId, month, []);
  }

  private async view(
    id: string,
    orgId: string,
    month: string,
    warnings: PnlWarning[],
  ): Promise<PnlFixationView> {
    const row = await this.prisma.analyticsPeriodSnapshot.findUniqueOrThrow({ where: { id } });
    const snap = await findPnlSnapshot(this.prisma, orgId, month, row.version);
    const info = await fixationInfo(this.prisma, snap!);
    return { ...info, organizationId: orgId, month, warnings };
  }

  /** Версии фиксации месяца в области пользователя (данные снимка — через отчёт). */
  async list(
    ctx: AccessContext,
    q: { organizationId?: string; month: string },
  ): Promise<PnlFixationInfo[]> {
    const month = normalizeMonth(q.month);
    const scope = await resolvePnlScope(this.prisma, ctx, P.PNL_READ, q.organizationId, undefined);
    const rows = await this.prisma.analyticsPeriodSnapshot.findMany({
      where: {
        kind: 'PNL',
        organizationId: scope.organizationId,
        month: new Date(`${month}T00:00:00.000Z`),
      },
      orderBy: { version: 'asc' },
      select: { version: true },
    });
    const out: PnlFixationInfo[] = [];
    for (const r of rows) {
      const s = await findPnlSnapshot(this.prisma, scope.organizationId, month, r.version);
      out.push(await fixationInfo(this.prisma, s!));
    }
    return out;
  }
}
