import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ExpenseCreateResult,
  type ExpenseDuplicateWarning,
  type ExpenseListResult,
  type ExpenseView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import type { UploadedFileLike } from '../../children-parents/shared/file-validation.js';
import { D, money, parseMoney, MoneyError } from '../../finance/domain/money.js';
import { today } from '../../finance/finance-core.js';
import { ExpenseCategoriesService } from './expense-categories.service.js';
import { ExpenseFiles, type PreparedExpenseFile } from './expense-files.js';

const P = PERMISSIONS;

const INCLUDE = {
  branch: { select: { name: true } },
  category: { select: { id: true, name: true, isPayroll: true } },
  file: { select: { id: true, originalName: true } },
  createdBy: { select: { id: true, fullName: true } },
  reversal: { select: { id: true } },
} satisfies Prisma.ExpenseInclude;
type Row = Prisma.ExpenseGetPayload<{ include: typeof INCLUDE }>;

const toView = (r: Row): ExpenseView => ({
  id: r.id,
  organizationId: r.organizationId,
  branchId: r.branchId,
  branchName: r.branch?.name ?? null,
  category: r.category,
  period: r.period.toISOString().slice(0, 10),
  expenseDate: r.expenseDate.toISOString().slice(0, 10),
  amount: money(r.amount),
  basis: r.basis,
  hasFile: !!r.file,
  fileName: r.file?.originalName ?? null,
  reversesId: r.reversesId,
  reversedById: r.reversal?.id ?? null,
  isPayroll: r.isPayroll,
  author: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

const dateOnly = (d: string) => new Date(`${d}T00:00:00.000Z`);

/**
 * Реестр расходов ОПиУ (ТЗ 2.5.16, ADR-067). Записи неизменяемы (триггер БД): исправление — сторно
 * (отрицательная копия с причиной) и новая запись. Ручной ввод зарплаты — только по отдельному праву, с
 * контролем дублей. Право и область проверяются на сервере на каждой операции.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: ExpenseFiles,
    private readonly categories: ExpenseCategoriesService,
    private readonly audit: AuditService,
  ) {}

  /** Право на ресурс расхода: org-level (branchId=null) требует область организации. */
  private assertAccess(
    ctx: AccessContext,
    permission: typeof P.EXPENSES_READ | typeof P.EXPENSES_MANAGE,
    r: { organizationId: string; branchId: string | null },
  ) {
    if (!ctx.has(permission)) throw AppException.forbidden();
    const ok = r.branchId
      ? ctx.canAccess(permission, { organizationId: r.organizationId, branchId: r.branchId })
      : ctx.canAccess(permission, { organizationId: r.organizationId });
    if (!ok) throw AppException.notFound('Расход не найден');
  }

  async list(
    ctx: AccessContext,
    q: {
      organizationId?: string;
      branchId?: string;
      scope?: 'ALL' | 'NETWORK_WIDE';
      categoryId?: string;
      period?: string;
      from?: string;
      to?: string;
      page?: number;
      pageSize?: number;
    },
  ): Promise<ExpenseListResult> {
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.EXPENSES_READ,
      q.organizationId,
    );
    if (!ctx.has(P.EXPENSES_READ)) throw AppException.forbidden();
    const f = ctx.scopeFilter(P.EXPENSES_READ);
    if (!ctx.canAccessAny(P.EXPENSES_READ, orgId, f.kind === 'scoped' ? f.branchIds : []))
      throw AppException.notFound('Организация не найдена');
    const orgLevel = ctx.canAccess(P.EXPENSES_READ, { organizationId: orgId });
    const allowedBranches = orgLevel ? null : f.kind === 'scoped' ? f.branchIds : [];
    if (q.branchId) {
      if (allowedBranches && !allowedBranches.includes(q.branchId))
        throw AppException.notFound('Филиал не найден');
      const b = await this.prisma.branch.findFirst({
        where: { id: q.branchId, organizationId: orgId },
        select: { id: true },
      });
      if (!b) throw AppException.notFound('Филиал не найден');
    }
    const where: Prisma.ExpenseWhereInput = {
      organizationId: orgId,
      ...(q.branchId
        ? { branchId: q.branchId }
        : q.scope === 'NETWORK_WIDE'
          ? { branchId: null }
          : allowedBranches
            ? { branchId: { in: allowedBranches } }
            : {}),
      ...(q.scope === 'NETWORK_WIDE' && allowedBranches ? { id: { in: [] } } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.period ? { period: dateOnly(`${q.period.slice(0, 7)}-01`) } : {}),
      ...(q.from || q.to
        ? {
            expenseDate: {
              ...(q.from ? { gte: dateOnly(q.from) } : {}),
              ...(q.to ? { lte: dateOnly(q.to) } : {}),
            },
          }
        : {}),
    };
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 20));
    const [rows, total, sum] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    return {
      items: rows.map(toView),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      total: money(sum._sum.amount ?? 0),
    };
  }

  async get(ctx: AccessContext, id: string): Promise<ExpenseView> {
    const r = await this.prisma.expense.findUnique({ where: { id }, include: INCLUDE });
    if (!r) throw AppException.notFound('Расход не найден');
    this.assertAccess(ctx, P.EXPENSES_READ, r);
    return toView(r);
  }

  async file(ctx: AccessContext, id: string) {
    const r = await this.prisma.expense.findUnique({ where: { id }, include: { file: true } });
    if (!r || !r.file) throw AppException.notFound('Файл не найден');
    this.assertAccess(ctx, P.EXPENSES_READ, r);
    const object = await this.files.stream(r.file.storageKey);
    return {
      stream: object.stream,
      contentType: r.file.contentType,
      fileName: r.file.originalName,
    };
  }

  /** Зарплата месяца, уже учтённая: проведённый расчёт (ФОТ) и/или ручные записи по тому же филиалу. */
  private async payrollAccounted(
    organizationId: string,
    branchId: string | null,
    period: string,
  ): Promise<{ warnings: ExpenseDuplicateWarning[]; conflicts: { id: string; label: string }[] }> {
    const warnings: ExpenseDuplicateWarning[] = [];
    const conflicts: { id: string; label: string }[] = [];
    const pp = await this.prisma.payrollPeriod.findUnique({
      where: { organizationId_month: { organizationId, month: dateOnly(period) } },
      select: { id: true, status: true, currentRunId: true },
    });
    if (pp && (pp.status === 'APPROVED' || pp.status === 'PAID') && pp.currentRunId) {
      const agg = await this.prisma.payrollStatement.aggregate({
        where: { runId: pp.currentRunId, organizationId },
        _sum: { accrued: true },
      });
      warnings.push({
        code: 'PAYROLL_ALREADY_ACCOUNTED',
        message:
          'Зарплата за этот месяц уже учтена проведённым расчётом (ФОТ): возможен двойной учёт',
        accountedAmount: money(agg._sum.accrued ?? 0),
      });
      conflicts.push({ id: pp.id, label: 'Проведённый расчёт зарплаты за месяц' });
    }
    const manual = await this.prisma.expense.findMany({
      where: {
        organizationId,
        branchId,
        period: dateOnly(period),
        isPayroll: true,
        reverses: null,
        reversal: null,
      },
      select: { id: true, amount: true, basis: true },
    });
    if (manual.length) {
      warnings.push({
        code: 'PAYROLL_MANUAL_EXISTS',
        message: 'За этот месяц и филиал уже есть ручной ввод зарплаты',
        accountedAmount: money(manual.reduce((s, m) => s.add(D(m.amount)), D(0))),
      });
      for (const m of manual)
        conflicts.push({
          id: m.id,
          label: `Ручной ввод ${money(m.amount)}: ${m.basis.slice(0, 80)}`,
        });
    }
    return { warnings, conflicts };
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: {
      organizationId?: string;
      branchId?: string | null;
      categoryId: string;
      period: string;
      expenseDate: string;
      amount: string;
      basis: string;
      requestKey: string;
      acknowledgeDuplicate?: boolean;
    },
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ): Promise<ExpenseCreateResult> {
    const repeat = await this.prisma.expense.findUnique({
      where: { requestKey: dto.requestKey },
      include: INCLUDE,
    });
    if (repeat) {
      this.assertAccess(ctx, P.EXPENSES_MANAGE, repeat);
      return { expense: toView(repeat), warnings: [] };
    }
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.EXPENSES_MANAGE,
      dto.organizationId,
    );
    const branchId = dto.branchId || null;
    this.assertAccess(ctx, P.EXPENSES_MANAGE, { organizationId: orgId, branchId });
    if (
      !(await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } }))
    )
      throw AppException.notFound('Организация не найдена');
    if (branchId) {
      const b = await this.prisma.branch.findFirst({
        where: { id: branchId, organizationId: orgId },
        select: { id: true },
      });
      if (!b) throw AppException.notFound('Филиал не найден');
    }
    let amount: Prisma.Decimal;
    try {
      amount = parseMoney(dto.amount);
    } catch (e) {
      throw AppException.validation([
        { field: 'amount', messages: [e instanceof MoneyError ? e.message : 'Неверная сумма'] },
      ]);
    }
    const basis = dto.basis?.trim();
    if (!basis)
      throw AppException.validation([{ field: 'basis', messages: ['Укажите основание'] }]);
    const period = `${dto.period.slice(0, 7)}-01`;
    await this.categories.ensureBase(orgId);
    const category = await this.prisma.expenseCategory.findFirst({
      where: { id: dto.categoryId, organizationId: orgId },
    });
    if (!category)
      throw AppException.validation([{ field: 'categoryId', messages: ['Статья не найдена'] }]);
    if (category.status !== 'ACTIVE')
      throw AppException.validation([{ field: 'categoryId', messages: ['Статья в архиве'] }]);
    if (!file)
      throw AppException.validation([{ field: 'file', messages: ['Приложите файл-основание'] }]);

    let warnings: ExpenseDuplicateWarning[] = [];
    if (category.isPayroll) {
      // Повторный ввод уже учтённой зарплаты — только по определённой роли (ТЗ 2.5.16).
      if (
        !ctx.has(P.EXPENSES_PAYROLL_MANUAL) ||
        !(branchId
          ? ctx.canAccess(P.EXPENSES_PAYROLL_MANUAL, { organizationId: orgId, branchId })
          : ctx.canAccess(P.EXPENSES_PAYROLL_MANUAL, { organizationId: orgId }))
      )
        throw AppException.forbidden('Ручной ввод зарплаты требует отдельного права');
      const found = await this.payrollAccounted(orgId, branchId, period);
      warnings = found.warnings;
      if (found.warnings.length && !dto.acknowledgeDuplicate)
        throw AppException.possibleDuplicate(
          'Зарплата за этот месяц уже учтена. Подтвердите повторный ручной ввод',
          found.conflicts,
        );
    }

    const upload: PreparedExpenseFile = await this.files.prepare(file, {
      organizationId: orgId,
      branchId,
    });
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const fileId = await this.files.record(tx, upload, orgId, user.id);
        const created = await tx.expense.create({
          data: {
            organizationId: orgId,
            branchId,
            categoryId: category.id,
            period: dateOnly(period),
            expenseDate: dateOnly(dto.expenseDate),
            amount,
            basis,
            fileId,
            isPayroll: category.isPayroll,
            requestKey: dto.requestKey,
            createdById: user.id,
          },
          include: INCLUDE,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'expense.create',
            entityType: 'Expense',
            entityId: created.id,
            organizationId: orgId,
            branchId,
            after: {
              category: category.name,
              period,
              amount: money(amount),
              isPayroll: category.isPayroll,
              duplicateAcknowledged: warnings.length > 0,
            },
            client,
          },
          tx,
        );
        return created;
      });
      return { expense: toView(row), warnings };
    } catch (e) {
      await this.files.discard(upload);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.prisma.expense.findUnique({
          where: { requestKey: dto.requestKey },
          include: INCLUDE,
        });
        if (existing) return { expense: toView(existing), warnings: [] };
      }
      throw e;
    }
  }

  /** Сторно: отрицательная зеркальная запись с причиной; исходная не изменяется. */
  async reverse(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: { reason: string; requestKey?: string },
    client: ClientInfo,
  ): Promise<ExpenseView> {
    const orig = await this.prisma.expense.findUnique({ where: { id }, include: INCLUDE });
    if (!orig) throw AppException.notFound('Расход не найден');
    this.assertAccess(ctx, P.EXPENSES_MANAGE, orig);
    if (orig.isPayroll) {
      const ok = orig.branchId
        ? ctx.canAccess(P.EXPENSES_PAYROLL_MANUAL, {
            organizationId: orig.organizationId,
            branchId: orig.branchId,
          })
        : ctx.canAccess(P.EXPENSES_PAYROLL_MANUAL, { organizationId: orig.organizationId });
      if (!ok)
        throw AppException.forbidden('Сторно ручного ввода зарплаты требует отдельного права');
    }
    if (orig.reversesId) throw AppException.conflict('Сторно-запись нельзя сторнировать повторно');
    // Идемпотентность по ключу (как у платежей и фиксаций): повтор того же запроса возвращает исходный результат.
    const repeated = await this.findReversalByKey(orig.id, dto.requestKey);
    if (repeated) return repeated;
    if (orig.reversal) throw AppException.conflict('Расход уже сторнирован');
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину'] }]);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.expense.create({
          data: {
            organizationId: orig.organizationId,
            branchId: orig.branchId,
            categoryId: orig.categoryId,
            period: orig.period,
            expenseDate: dateOnly(today()),
            amount: orig.amount.neg(),
            basis: reason,
            reversesId: orig.id,
            isPayroll: orig.isPayroll,
            requestKey: dto.requestKey ?? null,
            createdById: user.id,
          },
          include: INCLUDE,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'expense.reverse',
            entityType: 'Expense',
            entityId: created.id,
            organizationId: orig.organizationId,
            branchId: orig.branchId,
            after: { reverses: orig.id, amount: money(orig.amount.neg()), reason },
            client,
          },
          tx,
        );
        return created;
      });
      return toView(row);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const raced = await this.findReversalByKey(orig.id, dto.requestKey);
        if (raced) return raced;
        throw AppException.conflict('Расход уже сторнирован');
      }
      throw e;
    }
  }

  private async findReversalByKey(
    origId: string,
    requestKey: string | undefined,
  ): Promise<ExpenseView | null> {
    if (!requestKey) return null;
    const row = await this.prisma.expense.findUnique({ where: { requestKey }, include: INCLUDE });
    return row?.reversesId === origId ? toView(row) : null;
  }
}
