import { Injectable } from '@nestjs/common';
import {
  PAYROLL_AUDIT_ACTIONS,
  type PayrollItemTypeView,
  type TaxRuleView,
  type TaxRuleVersionView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { Decimal } from '../../finance/domain/money.js';
import type {
  CreateItemTypeDto,
  CreateTaxRuleDto,
  ItemTypeListQueryDto,
  TaxRuleVersionInputDto,
  UpdateItemTypeDto,
  UpdateTaxRuleDto,
} from './payroll-settings.dto.js';
import { PayrollPeriodGuard } from './period-guard.service.js';
import {
  asDate,
  assertAppendOnly,
  assertCanApprove,
  assertCanManage,
  assertCanRead,
  dayBefore,
  issue,
  lockKey,
  mapDbError,
  parseDecimal,
  parseMonth,
} from './settings-common.js';
import { itemTypeView, taxVersionView } from './settings-views.js';

type ValueMode = 'NONE' | 'FIXED' | 'PERCENT';

function splitValue(
  mode: ValueMode,
  raw: string | undefined,
): { amount: Decimal | null; percent: Decimal | null } {
  if (mode === 'NONE') {
    if (raw !== undefined) issue('value', 'Значение не нужно при режиме «Нет»');
    return { amount: null, percent: null };
  }
  if (mode === 'FIXED') return { amount: parseDecimal(raw, 'money', 'value'), percent: null };
  return { amount: null, percent: parseDecimal(raw, 'percent', 'value') };
}

/**
 * Общие справочники бонусов/удержаний и налогов (ТЗ 2.3.11, 2.3.15). Значения хранятся, но все
 * записи создаются «не утверждёнными»: расчёт (B8) не применяет их автоматически, пока пользователь
 * с правом `payroll.taxes.approve` не утвердит (Q-PAY-06). Любое изменение значения сбрасывает утверждение.
 * Формулы налогов не реализованы (Q-PAY-05/06).
 */
@Injectable()
export class DictionariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly periodGuard: PayrollPeriodGuard,
  ) {}

  // ------------------------------------------------------------ item types

  async listItemTypes(ctx: AccessContext, q: ItemTypeListQueryDto): Promise<PayrollItemTypeView[]> {
    assertCanRead(ctx, q.organizationId);
    const rows = await this.prisma.payrollItemType.findMany({
      where: {
        organizationId: q.organizationId,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.includeArchived ? {} : { status: 'ACTIVE' }),
      },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
    return rows.map(itemTypeView);
  }

  async createItemType(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateItemTypeDto,
    client: ClientInfo,
  ): Promise<PayrollItemTypeView> {
    assertCanManage(ctx, dto.organizationId);
    const mode = dto.valueMode ?? 'NONE';
    const { amount, percent } = splitValue(mode, dto.value);
    try {
      return itemTypeView(
        await this.prisma.$transaction(async (tx) => {
          const created = await tx.payrollItemType.create({
            data: {
              organizationId: dto.organizationId,
              kind: dto.kind,
              name: dto.name,
              valueMode: mode,
              amountValue: amount,
              percentValue: percent,
              baseRef: dto.baseRef ?? null,
              createdById: user.id,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: PAYROLL_AUDIT_ACTIONS.ITEM_TYPE_CREATED,
              entityType: 'PayrollItemType',
              entityId: created.id,
              organizationId: dto.organizationId,
              after: {
                kind: created.kind,
                name: created.name,
                valueMode: mode,
                amountValue: amount?.toFixed(2) ?? null,
                percentValue: percent?.toFixed(4) ?? null,
                baseRef: created.baseRef,
                approved: false,
              },
              client,
            },
            tx,
          );
          return created;
        }),
      );
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  private async loadItemType(ctx: AccessContext, id: string) {
    const row = await this.prisma.payrollItemType.findUnique({ where: { id } });
    if (!row) throw AppException.notFound('Статья не найдена');
    try {
      assertCanRead(ctx, row.organizationId);
    } catch {
      throw AppException.notFound('Статья не найдена');
    }
    return row;
  }

  async updateItemType(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateItemTypeDto,
    client: ClientInfo,
  ): Promise<PayrollItemTypeView> {
    const current = await this.loadItemType(ctx, id);
    assertCanManage(ctx, current.organizationId);
    const valueTouched =
      dto.valueMode !== undefined || dto.value !== undefined || dto.baseRef !== undefined;
    let valueData: Prisma.PayrollItemTypeUpdateInput = {};
    if (valueTouched) {
      const mode = (dto.valueMode ?? current.valueMode) as ValueMode;
      const raw =
        dto.value ??
        (dto.valueMode === undefined || dto.valueMode === current.valueMode
          ? (current.amountValue?.toFixed(2) ?? current.percentValue?.toFixed(4))
          : undefined);
      const { amount, percent } = splitValue(mode, mode === 'NONE' ? undefined : raw);
      valueData = {
        valueMode: mode,
        amountValue: amount,
        percentValue: percent,
        ...(dto.baseRef !== undefined ? { baseRef: dto.baseRef } : {}),
        // изменённое значение требует повторного утверждения
        approvedAt: null,
        approvedById: null,
      };
    }
    try {
      return itemTypeView(
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.payrollItemType.update({
            where: { id },
            data: {
              ...(dto.name !== undefined ? { name: dto.name } : {}),
              ...(dto.status !== undefined ? { status: dto.status } : {}),
              ...valueData,
            },
          });
          await this.audit.record(
            {
              actorUserId: user.id,
              action: PAYROLL_AUDIT_ACTIONS.ITEM_TYPE_UPDATED,
              entityType: 'PayrollItemType',
              entityId: id,
              organizationId: current.organizationId,
              before: this.itemAuditShape(current),
              after: this.itemAuditShape(updated),
              client,
            },
            tx,
          );
          return updated;
        }),
      );
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  private itemAuditShape(r: Prisma.PayrollItemTypeGetPayload<object>) {
    return {
      name: r.name,
      status: r.status,
      valueMode: r.valueMode,
      amountValue: r.amountValue?.toFixed(2) ?? null,
      percentValue: r.percentValue?.toFixed(4) ?? null,
      baseRef: r.baseRef,
      approved: r.approvedAt !== null,
    };
  }

  async setItemTypeApproval(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    approved: boolean,
    client: ClientInfo,
  ): Promise<PayrollItemTypeView> {
    const current = await this.loadItemType(ctx, id);
    assertCanApprove(ctx, current.organizationId);
    if (approved && current.valueMode === 'NONE')
      throw AppException.conflict('Нечего утверждать: значение не задано');
    if (approved === (current.approvedAt !== null)) return itemTypeView(current);
    return itemTypeView(
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payrollItemType.update({
          where: { id },
          data: approved
            ? { approvedAt: new Date(), approvedById: user.id }
            : { approvedAt: null, approvedById: null },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.ITEM_TYPE_APPROVAL,
            entityType: 'PayrollItemType',
            entityId: id,
            organizationId: current.organizationId,
            before: { approved: !approved },
            after: { approved },
            client,
          },
          tx,
        );
        return updated;
      }),
    );
  }

  // -------------------------------------------------------------- tax rules

  private async ruleView(id: string): Promise<TaxRuleView> {
    const rule = await this.prisma.payrollTaxRule.findUniqueOrThrow({
      where: { id },
      include: { versions: { orderBy: { validFrom: 'desc' } } },
    });
    return {
      id: rule.id,
      organizationId: rule.organizationId,
      name: rule.name,
      status: rule.status,
      versions: rule.versions.map(taxVersionView),
    };
  }

  async listTaxRules(
    ctx: AccessContext,
    q: { organizationId: string; includeArchived?: boolean },
  ): Promise<TaxRuleView[]> {
    assertCanRead(ctx, q.organizationId);
    const rows = await this.prisma.payrollTaxRule.findMany({
      where: {
        organizationId: q.organizationId,
        ...(q.includeArchived ? {} : { status: 'ACTIVE' }),
      },
      orderBy: { name: 'asc' },
      include: { versions: { orderBy: { validFrom: 'desc' } } },
    });
    return rows.map((rule) => ({
      id: rule.id,
      organizationId: rule.organizationId,
      name: rule.name,
      status: rule.status,
      versions: rule.versions.map(taxVersionView),
    }));
  }

  private async loadRule(ctx: AccessContext, id: string) {
    const rule = await this.prisma.payrollTaxRule.findUnique({ where: { id } });
    if (!rule) throw AppException.notFound('Налог не найден');
    try {
      assertCanRead(ctx, rule.organizationId);
    } catch {
      throw AppException.notFound('Налог не найден');
    }
    return rule;
  }

  private versionAudit(v: Prisma.PayrollTaxRuleVersionGetPayload<object>) {
    return {
      baseRef: v.baseRef,
      valueMode: v.valueMode,
      amountValue: v.amountValue?.toFixed(2) ?? null,
      percentValue: v.percentValue?.toFixed(4) ?? null,
      payer: v.payer,
      validFrom: v.validFrom.toISOString().slice(0, 10),
      approved: v.approvedAt !== null,
    };
  }

  private async appendVersion(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    organizationId: string,
    ruleId: string,
    dto: TaxRuleVersionInputDto,
    client: ClientInfo,
  ) {
    const validFrom = parseMonth(dto.validFrom);
    await this.periodGuard.assertEditable(organizationId, validFrom, tx);
    const { amount, percent } = splitValue(dto.valueMode, dto.value);
    await lockKey(tx, `payroll:tax-rule:${ruleId}`);
    const latest = await tx.payrollTaxRuleVersion.findFirst({
      where: { ruleId },
      orderBy: { validFrom: 'desc' },
    });
    assertAppendOnly(latest?.validFrom ?? null, validFrom);
    if (latest && latest.validTo === null) {
      await tx.payrollTaxRuleVersion.update({
        where: { id: latest.id },
        data: { validTo: asDate(dayBefore(validFrom)) },
      });
    }
    const created = await tx.payrollTaxRuleVersion.create({
      data: {
        organizationId,
        ruleId,
        baseRef: dto.baseRef,
        valueMode: dto.valueMode,
        amountValue: amount,
        percentValue: percent,
        payer: dto.payer,
        validFrom: asDate(validFrom),
        reason: dto.reason?.trim() || null,
        createdById: user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: user.id,
        action: PAYROLL_AUDIT_ACTIONS.TAX_RULE_VERSION_CREATED,
        entityType: 'PayrollTaxRuleVersion',
        entityId: created.id,
        organizationId,
        before: latest ? this.versionAudit(latest) : null,
        after: { ruleId, ...this.versionAudit(created), reason: created.reason },
        client,
      },
      tx,
    );
    return created;
  }

  async createTaxRule(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateTaxRuleDto,
    client: ClientInfo,
  ): Promise<TaxRuleView> {
    assertCanManage(ctx, dto.organizationId);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const rule = await tx.payrollTaxRule.create({
          data: { organizationId: dto.organizationId, name: dto.name, createdById: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.TAX_RULE_CREATED,
            entityType: 'PayrollTaxRule',
            entityId: rule.id,
            organizationId: dto.organizationId,
            after: { name: rule.name },
            client,
          },
          tx,
        );
        await this.appendVersion(tx, user, dto.organizationId, rule.id, dto, client);
        return rule.id;
      });
      return await this.ruleView(id);
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
  }

  async updateTaxRule(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateTaxRuleDto,
    client: ClientInfo,
  ): Promise<TaxRuleView> {
    const rule = await this.loadRule(ctx, id);
    assertCanManage(ctx, rule.organizationId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payrollTaxRule.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.TAX_RULE_UPDATED,
            entityType: 'PayrollTaxRule',
            entityId: id,
            organizationId: rule.organizationId,
            before: { name: rule.name, status: rule.status },
            after: { name: updated.name, status: updated.status },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
    return this.ruleView(id);
  }

  async addTaxRuleVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TaxRuleVersionInputDto,
    client: ClientInfo,
  ): Promise<TaxRuleView> {
    const rule = await this.loadRule(ctx, id);
    assertCanManage(ctx, rule.organizationId);
    try {
      await this.prisma.$transaction((tx) =>
        this.appendVersion(tx, user, rule.organizationId, id, dto, client),
      );
    } catch (error) {
      if (error instanceof AppException) throw error;
      return mapDbError(error);
    }
    return this.ruleView(id);
  }

  async setTaxVersionApproval(
    ctx: AccessContext,
    user: RequestUser,
    ruleId: string,
    versionId: string,
    approved: boolean,
    client: ClientInfo,
  ): Promise<TaxRuleVersionView> {
    const rule = await this.loadRule(ctx, ruleId);
    assertCanApprove(ctx, rule.organizationId);
    const version = await this.prisma.payrollTaxRuleVersion.findFirst({
      where: { id: versionId, ruleId },
    });
    if (!version) throw AppException.notFound('Версия налога не найдена');
    if (approved === (version.approvedAt !== null)) return taxVersionView(version);
    return taxVersionView(
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payrollTaxRuleVersion.update({
          where: { id: versionId },
          data: approved
            ? { approvedAt: new Date(), approvedById: user.id }
            : { approvedAt: null, approvedById: null },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: PAYROLL_AUDIT_ACTIONS.TAX_RULE_APPROVAL,
            entityType: 'PayrollTaxRuleVersion',
            entityId: versionId,
            organizationId: rule.organizationId,
            before: { approved: !approved },
            after: { ruleId, approved },
            client,
          },
          tx,
        );
        return updated;
      }),
    );
  }
}
