import { Injectable } from '@nestjs/common';
import {
  KPI_CODES,
  PAYROLL_AUDIT_ACTIONS,
  PERMISSIONS,
  type KpiCode,
  type KpiOverrideView,
  type Paginated,
  type PayTermListItem,
  type PayTermView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { Decimal } from '../../finance/domain/money.js';
import { validateKpiWeights } from '../domain/kpi.js';
import type { CreatePayTermDto, PayTermListQueryDto } from './payroll-settings.dto.js';
import { PayrollPeriodGuard } from './period-guard.service.js';
import {
  asDate,
  assertAppendOnly,
  assertCanManage,
  assertCanRead,
  currentMonthStart,
  dayBefore,
  issue,
  lockKey,
  mapDbError,
  optionalDecimal,
  parseDecimal,
  parseMonth,
} from './settings-common.js';
import { payTermView } from './settings-views.js';

/** Нормализованные индивидуальные переопределения KPI (строки с фиксированной точностью). */
export function normalizeKpiOverrides(raw: unknown): Partial<Record<KpiCode, KpiOverrideView>> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) issue('kpiOverrides', 'Ожидается объект KPI');
  const result: Partial<Record<KpiCode, KpiOverrideView>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(KPI_CODES as readonly string[]).includes(key))
      issue(`kpiOverrides.${key}`, 'Неизвестный KPI');
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      issue(`kpiOverrides.${key}`, 'Ожидается объект');
    const v = value as Record<string, unknown>;
    const out: KpiOverrideView = {};
    if (v.enabled !== undefined) {
      if (typeof v.enabled !== 'boolean')
        issue(`kpiOverrides.${key}.enabled`, 'Ожидается true/false');
      out.enabled = v.enabled;
    }
    if (v.plan !== undefined && v.plan !== null)
      out.plan = parseDecimal(v.plan, 'plan', `kpiOverrides.${key}.plan`).toFixed(4);
    if (v.weightPercent !== undefined && v.weightPercent !== null)
      out.weightPercent = parseDecimal(
        v.weightPercent,
        'weight',
        `kpiOverrides.${key}.weightPercent`,
      ).toFixed(2);
    if (v.fund !== undefined && v.fund !== null)
      out.fund = parseDecimal(v.fund, 'money', `kpiOverrides.${key}.fund`).toFixed(2);
    if (Object.keys(out).length > 0) result[key as KpiCode] = out;
  }
  return result;
}

/** Проверка Σ весов включённых KPI на эффективном наборе «версия шаблона + переопределения» (ТЗ 2.3.13). */
export function assertEffectiveWeights(
  templateKpi: { kpi: KpiCode; enabled: boolean; weightPercent: Decimal }[],
  overrides: Partial<Record<KpiCode, KpiOverrideView>>,
  field = 'kpiOverrides',
): void {
  const merged = templateKpi.map((t) => {
    const o = overrides[t.kpi];
    return {
      enabled: o?.enabled ?? t.enabled,
      weightPercent:
        o?.weightPercent !== undefined ? new Decimal(o.weightPercent) : t.weightPercent,
    };
  });
  const message = validateKpiWeights(merged);
  if (message) issue(field, message);
}

@Injectable()
export class PayTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periodGuard: PayrollPeriodGuard,
  ) {}

  /** Сотрудник в области доступа: чужой/несуществующий — 404 (без раскрытия существования). */
  async employeeInScope(ctx: AccessContext, employeeId: string, mode: 'read' | 'manage') {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, organizationId: true, status: true },
    });
    if (
      !employee ||
      (!ctx.canAccess(PERMISSIONS.PAYROLL_SETTINGS_READ, {
        organizationId: employee.organizationId,
      }) &&
        !ctx.canAccess(PERMISSIONS.PAYROLL_SETTINGS_MANAGE, {
          organizationId: employee.organizationId,
        }))
    )
      throw AppException.notFound('Сотрудник не найден');
    if (mode === 'manage') assertCanManage(ctx, employee.organizationId);
    return employee;
  }

  async list(ctx: AccessContext, q: PayTermListQueryDto): Promise<Paginated<PayTermListItem>> {
    assertCanRead(ctx, q.organizationId);
    const month = q.month ? parseMonth(q.month, 'month') : currentMonthStart();
    const monthDate = asDate(month);
    const current: Prisma.PayrollPayTermWhereInput = {
      validFrom: { lte: monthDate },
      OR: [{ validTo: null }, { validTo: { gte: monthDate } }],
    };
    const where: Prisma.EmployeeWhereInput = {
      organizationId: q.organizationId,
      ...(q.status ? { status: q.status as Prisma.EmployeeWhereInput['status'] } : {}),
      ...(q.search
        ? {
            OR: [
              { searchName: { contains: q.search.toLowerCase().replace(/ё/g, 'е') } },
              { personnelNumber: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.departmentId || q.positionId
        ? {
            assignments: {
              some: {
                validTo: null,
                isPrimary: true,
                ...(q.departmentId ? { departmentId: q.departmentId } : {}),
                ...(q.positionId ? { positionId: q.positionId } : {}),
              },
            },
          }
        : {}),
      ...(q.payType ? { payTerms: { some: { ...current, payType: q.payType } } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          payTerms: { where: current, take: 1 },
          assignments: {
            where: { validTo: null, isPrimary: true },
            take: 1,
            include: {
              position: { select: { name: true } },
              department: { select: { name: true } },
            },
          },
        },
      }),
    ]);
    return {
      items: rows.map((e) => {
        const a = e.assignments[0];
        return {
          employeeId: e.id,
          personnelNumber: e.personnelNumber,
          fullName: [e.lastName, e.firstName, e.middleName].filter(Boolean).join(' '),
          employeeStatus: e.status,
          positionId: a?.positionId ?? null,
          positionName: a?.position.name ?? null,
          departmentId: a?.departmentId ?? null,
          departmentName: a?.department?.name ?? null,
          current: e.payTerms[0] ? payTermView(e.payTerms[0]) : null,
        };
      }),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async history(ctx: AccessContext, employeeId: string): Promise<PayTermView[]> {
    await this.employeeInScope(ctx, employeeId, 'read');
    const rows = await this.prisma.payrollPayTerm.findMany({
      where: { employeeId },
      orderBy: { validFrom: 'desc' },
    });
    return rows.map(payTermView);
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreatePayTermDto,
    client: ClientInfo,
  ): Promise<PayTermView> {
    const employee = await this.employeeInScope(ctx, employeeId, 'manage');
    const orgId = employee.organizationId;
    const validFrom = parseMonth(dto.validFrom);
    await this.periodGuard.assertEditable(orgId, validFrom);

    const baseSalary = optionalDecimal(dto.baseSalary, 'money', 'baseSalary');
    const hours = optionalDecimal(dto.plannedWorkHours, 'hours', 'plannedWorkHours');
    const bonusRate = optionalDecimal(dto.percentBonusRate, 'percent', 'percentBonusRate');
    const voucher = optionalDecimal(dto.voucherChildBonus, 'money', 'voucherChildBonus');
    const overrides = normalizeKpiOverrides(dto.kpiOverrides);

    const motivationUsed =
      dto.motivationTemplateId !== undefined ||
      hours !== null ||
      bonusRate !== null ||
      voucher !== null ||
      Object.keys(overrides).length > 0;
    if (dto.payType === 'FIXED' && baseSalary === null)
      issue('baseSalary', 'Для фиксированной зарплаты укажите оклад');
    if (dto.payType === 'PIECE_KPI' && !dto.motivationTemplateId)
      issue('motivationTemplateId', 'Для сдельной (KPI) оплаты выберите шаблон мотивации');
    if (dto.payType !== 'PIECE_KPI' && motivationUsed)
      issue('payType', 'Шаблон и параметры мотивации применимы только к сдельной (KPI) оплате');

    const mode = dto.salaryForTaxMode ?? 'NONE';
    let taxAmount: Decimal | null = null;
    let taxPercent: Decimal | null = null;
    if (mode === 'NONE') {
      if (dto.salaryForTaxValue !== undefined)
        issue('salaryForTaxValue', 'Значение не нужно при режиме «Нет»');
    } else if (mode === 'FIXED') {
      taxAmount = parseDecimal(dto.salaryForTaxValue, 'money', 'salaryForTaxValue');
    } else {
      taxPercent = parseDecimal(dto.salaryForTaxValue, 'percent', 'salaryForTaxValue');
    }

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, `payroll:pay-term:${employeeId}`);
        if (dto.motivationTemplateId) {
          const template = await tx.payrollMotivationTemplate.findFirst({
            where: { id: dto.motivationTemplateId, organizationId: orgId },
            include: {
              versions: {
                where: {
                  validFrom: { lte: asDate(validFrom) },
                  OR: [{ validTo: null }, { validTo: { gte: asDate(validFrom) } }],
                },
                include: { kpi: true },
                take: 1,
              },
            },
          });
          if (!template) issue('motivationTemplateId', 'Шаблон мотивации не найден');
          if (template.status !== 'ACTIVE') issue('motivationTemplateId', 'Шаблон в архиве');
          const version = template.versions[0];
          if (version) assertEffectiveWeights(version.kpi, overrides);
        }
        const latest = await tx.payrollPayTerm.findFirst({
          where: { employeeId },
          orderBy: { validFrom: 'desc' },
        });
        assertAppendOnly(latest?.validFrom ?? null, validFrom);
        if (latest && latest.validTo === null) {
          await tx.payrollPayTerm.update({
            where: { id: latest.id },
            data: { validTo: asDate(dayBefore(validFrom)) },
          });
        }
        const created = await tx.payrollPayTerm.create({
          data: {
            organizationId: orgId,
            employeeId,
            payType: dto.payType,
            baseSalary,
            salaryForTaxMode: mode,
            salaryForTaxAmount: taxAmount,
            salaryForTaxPercent: taxPercent,
            motivationTemplateId: dto.motivationTemplateId ?? null,
            plannedWorkHours: hours,
            percentBonusRate: bonusRate,
            voucherChildBonus: voucher,
            kpiOverrides: overrides as Prisma.InputJsonValue,
            validFrom: asDate(validFrom),
            reason: dto.reason?.trim() || null,
            createdById: user.id,
          },
        });
        // Суммы в аудите — как в финансовых событиях (строки); значения не попадают в логи приложения.
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.PAY_TERM_CREATED,
            entityType: 'PayrollPayTerm',
            entityId: created.id,
            organizationId: orgId,
            before: latest
              ? {
                  payType: latest.payType,
                  baseSalary: latest.baseSalary?.toFixed(2) ?? null,
                  validFrom: latest.validFrom.toISOString().slice(0, 10),
                }
              : null,
            after: {
              employeeId,
              payType: created.payType,
              baseSalary: created.baseSalary?.toFixed(2) ?? null,
              motivationTemplateId: created.motivationTemplateId,
              validFrom: validFrom,
              reason: created.reason,
            },
            client,
          },
          tx,
        );
        return created;
      });
      return payTermView(row);
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }
}
