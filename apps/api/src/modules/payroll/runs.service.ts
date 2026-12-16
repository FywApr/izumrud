import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  PAYROLL_RUN_AUDIT_ACTIONS,
  type PayrollRunView,
  type PayrollWarning,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { money } from '../finance/domain/money.js';
import {
  ALGORITHM_VERSION,
  CalculatorService,
  type CalculationPlan,
} from './calculator.service.js';
import {
  PeriodsService,
  assertPermission,
  canSeeAmounts,
  presentWarnings,
} from './periods.service.js';
import { asDate, mapDbError } from './settings/settings-common.js';

const P = PERMISSIONS;

export interface PayrollPreviewView {
  month: string;
  cutoffAt: string;
  statementsCount: number;
  unresolvedCount: number;
  warnings: PayrollWarning[];
  /** Совпадает ли результат с текущим запуском периода (повторный запуск не создаст новый). */
  unchanged: boolean;
  totals: { accrued: string; taxes: string; net: string } | null;
}

const asJson = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class RunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periods: PeriodsService,
    private readonly calculator: CalculatorService,
  ) {}

  private parseCutoff(raw?: string): Date {
    const c = raw ? new Date(raw) : new Date();
    if (Number.isNaN(c.getTime()))
      throw AppException.validation([{ field: 'cutoff', messages: ['Неверная дата'] }]);
    if (c.getTime() > Date.now() + 60_000)
      throw AppException.validation([
        { field: 'cutoff', messages: ['Срез не может быть в будущем'] },
      ]);
    return c;
  }

  private assertMonthNotFuture(month: string) {
    const current = `${new Date().toISOString().slice(0, 7)}-01`;
    if (month > current)
      throw AppException.validation([
        { field: 'month', messages: ['Расчёт будущего месяца невозможен'] },
      ]);
  }

  private totalsOf(plan: CalculationPlan) {
    const sumOf = (pick: (s: CalculationPlan['statements'][number]) => Prisma.Decimal) =>
      plan.statements.reduce((a, s) => a.add(pick(s)), new Prisma.Decimal(0));
    return {
      accrued: money(sumOf((s) => s.result.accrued)),
      taxes: money(sumOf((s) => s.result.taxes)),
      net: money(sumOf((s) => s.result.net)),
    };
  }

  /** Предпросмотр: расчёт без записи. */
  async preview(
    ctx: AccessContext,
    organizationId: string,
    month: string,
    cutoffRaw?: string,
  ): Promise<PayrollPreviewView> {
    assertPermission(ctx, P.PAYROLL_CALCULATE, organizationId);
    await this.periods.orgExists(organizationId);
    this.assertMonthNotFuture(month);
    const cutoff = this.parseCutoff(cutoffRaw);
    const plan = await this.calculator.calculate(this.prisma, organizationId, month, cutoff);
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(month) } },
      select: { currentRunId: true },
    });
    const run = period?.currentRunId
      ? await this.prisma.payrollRun.findUnique({ where: { id: period.currentRunId } })
      : null;
    return {
      month: month.slice(0, 7),
      cutoffAt: cutoff.toISOString(),
      statementsCount: plan.statements.length,
      unresolvedCount: plan.unresolvedCount,
      warnings: presentWarnings(plan.warnings, canSeeAmounts(ctx, organizationId)),
      unchanged: run?.inputDigest === plan.digest,
      totals: canSeeAmounts(ctx, organizationId) ? this.totalsOf(plan) : null,
    };
  }

  /**
   * Запуск расчёта. Идемпотентность: тот же `requestKey` возвращает ранее созданный запуск; результат,
   * совпадающий с текущим запуском (digest), новый запуск не создаёт. Конкурентный запуск того же периода — 409
   * (try-lock advisory на организацию+месяц). Вся запись — в одной транзакции вместе с аудитом.
   */
  async run(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    month: string,
    dto: { requestKey: string; cutoff?: string },
    client: ClientInfo,
  ): Promise<PayrollRunView> {
    assertPermission(ctx, P.PAYROLL_CALCULATE, organizationId);
    await this.periods.orgExists(organizationId);
    this.assertMonthNotFuture(month);
    const cutoff = this.parseCutoff(dto.cutoff);

    const amounts = canSeeAmounts(ctx, organizationId);
    const replay = await this.findReplay(dto.requestKey, organizationId, month);
    if (replay) return this.periods.runView(replay, amounts, true);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (!(await this.periods.tryMonthLock(tx, organizationId, month)))
            throw AppException.conflictCode(
              'PAYROLL_RUN_IN_PROGRESS',
              'Расчёт этого периода уже выполняется, повторите позже',
            );
          const again = await this.findReplay(dto.requestKey, organizationId, month, tx);
          if (again) return this.periods.runView(again, amounts, true, tx);

          const ensured = await this.periods.ensure(tx, organizationId, month, user, client);
          const period = await this.periods.lockRow(tx, ensured.id);
          if (period.status !== 'DRAFT')
            throw AppException.conflictCode(
              'PAYROLL_PERIOD_LOCKED',
              'Период не в статусе черновика: новые запуски запрещены (поздние факты попадут в следующий период)',
            );
          const plan = await this.calculator.calculate(tx, organizationId, month, cutoff);
          if (period.currentRunId) {
            const cur = await tx.payrollRun.findUnique({ where: { id: period.currentRunId } });
            if (cur?.status === 'DONE' && cur.inputDigest === plan.digest)
              return this.periods.runView(cur.id, amounts, true, tx);
          }

          const run = await tx.payrollRun.create({
            data: {
              organizationId,
              periodId: period.id,
              month: asDate(month),
              status: 'RUNNING',
              cutoffAt: cutoff,
              requestKey: dto.requestKey,
              startedById: user.id,
              summary: asJson({ algorithm: ALGORITHM_VERSION }),
            },
          });
          await this.persist(tx, organizationId, month, run.id, plan);

          if (period.currentRunId)
            await tx.payrollRun.update({
              where: { id: period.currentRunId },
              data: { status: 'SUPERSEDED' },
            });
          await tx.payrollRun.update({
            where: { id: run.id },
            data: {
              status: 'DONE',
              finishedAt: new Date(),
              inputDigest: plan.digest,
              priorStamp: plan.priorStamp,
              summary: asJson({
                algorithm: ALGORITHM_VERSION,
                warnings: plan.warnings,
                totals: this.totalsOf(plan),
              }),
            },
          });
          await tx.payrollPeriod.update({
            where: { id: period.id },
            data: { currentRunId: run.id },
          });
          await tx.payrollPeriodEvent.create({
            data: {
              organizationId,
              periodId: period.id,
              action: 'RUN_CREATED',
              runId: run.id,
              authorId: user.id,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: PAYROLL_RUN_AUDIT_ACTIONS.RUN_CREATED,
              entityType: 'PayrollRun',
              entityId: run.id,
              organizationId,
              data: {
                month,
                cutoff: cutoff.toISOString(),
                statements: plan.statements.length,
                unresolved: plan.unresolvedCount,
                digest: plan.digest,
                totals: this.totalsOf(plan),
                supersededRunId: period.currentRunId,
              },
              client,
            },
            tx,
          );
          return this.periods.runView(run.id, amounts, false, tx);
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (e) {
      if (e instanceof AppException) throw e;
      await this.recordFailure(organizationId, month, dto.requestKey, user.id, cutoff, e);
      return mapDbError(e);
    }
  }

  private async findReplay(
    requestKey: string,
    organizationId: string,
    month: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string | null> {
    const existing = await db.payrollRun.findUnique({
      where: { requestKey },
      select: { id: true, organizationId: true, month: true, status: true },
    });
    if (!existing) return null;
    if (
      existing.organizationId !== organizationId ||
      existing.month.getTime() !== asDate(month).getTime()
    )
      throw AppException.conflictCode(
        'IDEMPOTENCY_KEY_REUSED',
        'Ключ запроса уже использован для другого расчёта',
      );
    return existing.id;
  }

  /** Неудачный запуск (откат транзакции) фиксируется отдельной записью FAILED — без ведомостей. */
  private async recordFailure(
    organizationId: string,
    month: string,
    requestKey: string,
    userId: string,
    cutoff: Date,
    error: unknown,
  ) {
    try {
      const period = await this.prisma.payrollPeriod.findUnique({
        where: { organizationId_month: { organizationId, month: asDate(month) } },
        select: { id: true },
      });
      if (!period) return;
      await this.prisma.payrollRun.create({
        data: {
          organizationId,
          periodId: period.id,
          month: asDate(month),
          status: 'FAILED',
          cutoffAt: cutoff,
          requestKey: `${requestKey.slice(0, 60)}!f${Date.now().toString(36)}`.slice(0, 80),
          startedById: userId,
          finishedAt: new Date(),
          error: (error as Error)?.message?.slice(0, 1000) ?? 'unknown',
        },
      });
    } catch {
      /* журнал сбоя — best effort */
    }
  }

  private async persist(
    tx: Prisma.TransactionClient,
    organizationId: string,
    month: string,
    runId: string,
    plan: CalculationPlan,
  ) {
    const m01 = asDate(month);
    const statements: Prisma.PayrollStatementCreateManyInput[] = [];
    const lines: Prisma.PayrollLineCreateManyInput[] = [];
    const basis: Prisma.PayrollBasisItemCreateManyInput[] = [];
    for (const s of plan.statements) {
      const statementId = randomUUID();
      statements.push({
        id: statementId,
        organizationId,
        runId,
        employeeId: s.employeeId,
        month: m01,
        payType: s.payType,
        accrued: s.result.accrued,
        taxes: s.result.taxes,
        net: s.result.net,
        expectedIfAllPaid: s.expectedIfAllPaid,
        actualBasis: s.actualBasis,
        difference: s.difference,
        unresolvedCount: s.result.unresolvedCount,
        snapshot: asJson(s.snapshot),
      });
      for (const l of s.result.lines) {
        const lineId = randomUUID();
        lines.push({
          id: lineId,
          organizationId,
          statementId,
          lineKey: l.key,
          block: l.block,
          label: l.label.slice(0, 255),
          amount: l.amount,
          quantity: l.quantity ?? null,
          ratePercent: l.ratePercent ?? null,
          status: l.status,
          note: l.note ?? null,
          basis: asJson(l.basis ?? {}),
          sourceType: l.sourceType ?? null,
          sourceId: l.sourceId ?? null,
          sortOrder: l.sortOrder ?? 0,
        });
        for (const i of l.items ?? [])
          basis.push({
            organizationId,
            statementId,
            lineId,
            employeeId: s.employeeId,
            coachId: i.coachId,
            allocationId: i.allocationId,
            substitutionId: i.substitutionId,
            chargeId: i.chargeId,
            childId: i.childId || null,
            chargePeriod: i.chargePeriod ? asDate(i.chargePeriod) : null,
            attributedAmount: i.attributedAmount,
            ratePercent: i.ratePercent,
            earnedTotal: i.earnedTotal,
            priorIncluded: i.priorIncluded,
            earnedAmount: i.earnedAmount,
            deferredAmount: i.deferredAmount,
          });
      }
    }
    if (statements.length) await tx.payrollStatement.createMany({ data: statements });
    if (lines.length) await tx.payrollLine.createMany({ data: lines });
    if (basis.length) await tx.payrollBasisItem.createMany({ data: basis });
  }
}
